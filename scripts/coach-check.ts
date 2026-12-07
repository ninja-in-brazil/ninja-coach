/*
 * Acceptance check for MAC-43.
 *
 * Verifies that:
 *   1. Sessions carry a kind ("open" default, "checkin" opt-in).
 *   2. Every composed prompt carries the coach persona (direct, supportive,
 *      asks questions, raises goals/progress unprompted).
 *   3. Only check-in sessions get the weekly structure and a
 *      "Since last session" recap grounded in the most recent prior session
 *      (its summary when compacted, else its latest messages).
 *
 * Runs against a throwaway database (DATABASE_PATH); fully offline.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

async function main() {
  const dir = mkdtempSync(path.join(tmpdir(), "ninja-coach-coach-check-"));
  const dbFile = path.join(dir, "coach-check.db");
  process.env.DATABASE_PATH = dbFile;

  try {
    // Fresh DB via the real migration folder.
    {
      const sqlite = new Database(dbFile);
      migrate(drizzle(sqlite), { migrationsFolder: path.resolve("drizzle") });
      sqlite.close();
    }

    // Import after DATABASE_PATH is set so the singleton picks up the temp DB.
    const {
      WEEKLY_CHECKIN_PROMPT,
      DAILY_CHECKIN_PROMPT,
    } = await import("../src/lib/coach/persona");
    const { buildContext } = await import("../src/lib/memory");
    const {
      addMessage,
      createSession,
      getMostRecentSession,
    } = await import("../src/lib/db/queries");

    // 1. Session kinds persist; "daily_checkin" is the default.
    const dailySession = createSession();
    assert.equal(dailySession.kind, "daily_checkin");
    const weeklySession = createSession({
      kind: "weekly_checkin",
      title: "Weekly check-in",
    });
    assert.equal(weeklySession.kind, "weekly_checkin");

    // 2. Weekly check-in prompt injected; no recap while nothing has history.
    const soloCtx = await buildContext(weeklySession.id);
    assert.ok(soloCtx.system.includes(WEEKLY_CHECKIN_PROMPT));
    assert.ok(!soloCtx.system.includes("</last_session_summary>"));
    console.log("[ok] weekly check-in prompt injected, no empty recap");

    // 3. Daily check-in prompt injected; no recap while nothing has history.
    const soloDailyCtx = await buildContext(dailySession.id);
    assert.ok(soloDailyCtx.system.includes(DAILY_CHECKIN_PROMPT));
    assert.ok(!soloDailyCtx.system.includes("</last_session_summary>"));
    console.log("[ok] daily check-in prompt injected, no empty recap");

    // getMostRecentSession excludes the current one and picks latest activity.
    addMessage({
      sessionId: weeklySession.id,
      role: "user",
      content: "kickoff",
    });
    assert.equal(getMostRecentSession(weeklySession.id)?.id, dailySession.id);
    console.log("[ok] session kinds persist, recent-session lookup works");

    // 4. Persona is always present with tool hints.
    addMessage({
      sessionId: dailySession.id,
      role: "user",
      content: "Just checking in about my day.",
    });
    const dailyCtx = await buildContext(dailySession.id);
    assert.ok(dailyCtx.system.startsWith(DAILY_CHECKIN_PROMPT));
    assert.ok(/one question per message/i.test(dailyCtx.system));
    assert.ok(/unprompted/i.test(dailyCtx.system));
    assert.ok(!dailyCtx.system.includes(WEEKLY_CHECKIN_PROMPT));
    assert.ok(
      !/create_goal|update_goal|complete_goal|delete_goal/i.test(dailyCtx.system),
      "daily prompt should not mention goal mutation tools",
    );
    assert.ok(
      !/search_memory/i.test(dailyCtx.system),
      "persona should not mention search_memory tool",
    );
    assert.ok(
      !/get_session_summary/i.test(dailyCtx.system),
      "persona should not mention get_session_summary tool",
    );
    assert.ok(
      !/list_goals/i.test(dailyCtx.system),
      "persona should not mention list_goals tool",
    );
    assert.ok(
      dailyCtx.system.includes("<active_goals>No active goals.</active_goals>"),
      "daily context should preload active goals",
    );
    assert.ok(
      !/list_todos|create_todo|update_todo|remove_todo/i.test(dailyCtx.system),
      "persona should not mention todo tools",
    );
    console.log("[ok] daily sessions get persona with tool hints and daily flow");

    // 5. Recap grounded in the most recent prior session's messages.
    const recapCheckin = createSession({ kind: "weekly_checkin", title: "This week" });
    const prior = createSession({ title: "Last week" });
    addMessage({
      sessionId: prior.id,
      role: "user",
      content: "I committed to running three times and sleeping by 11pm.",
    });
    addMessage({
      sessionId: prior.id,
      role: "assistant",
      content: "Good plan. Report back next week.",
    });

    const recapCtx = await buildContext(recapCheckin.id, {
      summarize: async () => "User committed to running three times next week.",
    });
    assert.ok(recapCtx.system.includes("<last_session_summary>\n"));
    assert.ok(recapCtx.system.includes("\n</last_session_summary>"));
    assert.ok(
      recapCtx.system.includes("running three times"),
      "recap missing prior-session content",
    );
    console.log("[ok] recap grounds progress in most recent session");

    // 6. Compacted prior sessions recap via their summary, not raw messages.
    const { db } = await import("../src/lib/db");
    const { randomUUID } = await import("node:crypto");
    const { summaries } = await import("../src/lib/db/schema");
    db.insert(summaries)
      .values({
        id: randomUUID(),
        sessionId: prior.id,
        content: "SUMMARY-RECAP: user is marathon training.",
        coveredMessages: 2,
      })
      .onConflictDoUpdate({
        target: summaries.sessionId,
        set: { content: "SUMMARY-RECAP: user is marathon training." },
      })
      .run();

    // Touch prior so it's the most recent session for summaryCheckin's recap.
    addMessage({
      sessionId: prior.id,
      role: "user",
      content: "Quick follow-up.",
    });

    const summaryCheckin = createSession({
      kind: "weekly_checkin",
      title: "Next week",
    });
    const { applyGoalOps } = await import("../src/lib/goals");
    const [createdGoal] = applyGoalOps([
      {
        op: "create",
        title: "Run 5k",
        description: "Three times a week",
      },
    ]);
    const summaryCtx = await buildContext(summaryCheckin.id);
    assert.ok(summaryCtx.system.includes("SUMMARY-RECAP"));
    assert.ok(
      !summaryCtx.system.includes("Report back next week."),
      "recap used raw transcript despite existing summary",
    );
    assert.ok(
      summaryCtx.system.includes(
        `<active_goals>\n  <goal id="${createdGoal!.id}"><title>Run 5k</title><description>Three times a week</description></goal>\n</active_goals>`,
      ),
      "active goals should be wrapped in XML <goal> elements",
    );
    console.log("[ok] recap prefers compacted summary over transcript");

    // 7. Structure covers the flows.
    for (const part of [
      "current focus",
      "active goals",
      "wins, misses",
    ] as const) {
      assert.ok(
        WEEKLY_CHECKIN_PROMPT.toLowerCase().includes(part),
        `weekly prompt missing "${part}"`,
      );
    }
    assert.match(WEEKLY_CHECKIN_PROMPT, /one question per message/i);

    for (const part of [
      "top priorities",
      "blockers or quick wins",
      "commitments for today",
    ] as const) {
      assert.ok(
        DAILY_CHECKIN_PROMPT.toLowerCase().includes(part),
        `daily prompt missing "${part}"`,
      );
    }
    assert.match(DAILY_CHECKIN_PROMPT, /one question per message/i);
    console.log("[ok] check-in prompts verified");

    // 8. Missing/unknown session kind throws.
    await assert.rejects(
      () => buildContext("nonexistent-session-id"),
      /Unsupported or missing session kind/,
    );
    console.log("[ok] missing session kind throws");

    console.log("\nCoach check passed.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
