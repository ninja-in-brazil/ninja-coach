/*
 * Acceptance check for MAC-42.
 *
 * Verifies that:
 *   1. rememberExchange stores each user/coach exchange as one document.
 *   2. buildContext returns the full message history for the current session.
 *   3. Check-in sessions lazily summarize the prior session once, cache it,
 *      and keep the system prompt static across turns.
 *
 * Runs against a throwaway database (DATABASE_PATH) and is fully
 * deterministic: embeddings are local, the LLM summarizer is stubbed.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

async function exchangeCount(dbFile: string): Promise<number> {
  const raw = new Database(dbFile, { readonly: true });
  try {
    const row = raw
      .prepare("SELECT COUNT(*) AS n FROM embeddings WHERE source_type = 'exchange'")
      .get() as { n: number };
    return row.n;
  } finally {
    raw.close();
  }
}

async function main() {
  const dir = mkdtempSync(path.join(tmpdir(), "ninja-coach-memory-check-"));
  const dbFile = path.join(dir, "memory-check.db");
  process.env.DATABASE_PATH = dbFile;

  try {
    // Fresh DB via the real migration folder.
    {
      const sqlite = new Database(dbFile);
      migrate(drizzle(sqlite), { migrationsFolder: path.resolve("drizzle") });
      sqlite.close();
    }

    // Import after DATABASE_PATH is set so the singleton picks up the temp DB.
    const { buildContext, rememberExchange } = await import("../src/lib/memory");
    const { addMessage, createSession } = await import(
      "../src/lib/db/queries"
    );

    // 1. Exchanges stored as single documents.
    const sessionA = createSession({ title: "Training talk" });
    const aExchanges = [
      [
        "I'm training for a half marathon in October, running four times a week.",
        "Great baseline. Keep the long runs progressive and log how they feel.",
      ],
      [
        "Sleep has been rough lately, I stay up past midnight most nights.",
        "Let's anchor your bedtime. Move screens out of the bedroom this week.",
      ],
      [
        "I do my meal prep on Sundays: chicken, rice, and vegetables.",
        "Solid routine. Add a post-run carb source on long run days.",
      ],
    ] as const;
    for (const [userText, assistantText] of aExchanges) {
      await rememberExchange({
        userMessageId: `a-${userText.slice(0, 12)}`,
        userText,
        assistantText,
      });
    }
    assert.equal(await exchangeCount(dbFile), aExchanges.length);
    console.log("[ok] exchanges embedded + stored");

    // Empty assistant text is skipped.
    await rememberExchange({
      userMessageId: "a-empty",
      userText: "hello?",
      assistantText: "",
    });
    assert.equal(await exchangeCount(dbFile), aExchanges.length);
    console.log("[ok] incomplete exchanges skipped");

    // 2. Full message history is returned for the current session.
    const sessionB = createSession({ title: "New chat" });
    for (let i = 0; i < 20; i++) {
      addMessage({
        sessionId: sessionB.id,
        role: i % 2 === 0 ? "user" : "assistant",
        content: `Message number ${i}.`,
        id: `b-msg-${i}`,
      });
    }
    addMessage({
      sessionId: sessionB.id,
      role: "user",
      content: "Last message.",
      id: "b-last",
    });

    const fullCtx = await buildContext(sessionB.id);
    assert.equal(fullCtx.window.length, 21);
    assert.ok(!fullCtx.system.includes("Earlier in this conversation"));
    console.log("[ok] full current-session history returned without mid-session summary");

    // 3. Prior session is lazily summarized once for check-in sessions and stays static.
    let summarizeCalls = 0;
    const stub = async (transcript: string) => {
      summarizeCalls++;
      return `SUMMARY-STUB(${summarizeCalls}) seen:\n${transcript.split("\n").length} lines`;
    };

    const checkinSession = createSession({
      title: "Daily check-in",
      kind: "daily_checkin",
    });

    const firstTurn = await buildContext(checkinSession.id, { summarize: stub });
    assert.equal(summarizeCalls, 1);
    assert.ok(firstTurn.system.includes("<last_session_summary>\nSUMMARY-STUB(1)"));

    // Subsequent turns in the same session reuse the cached summary and keep system static.
    addMessage({
      sessionId: checkinSession.id,
      role: "user",
      content: "Today I ran 5k.",
    });
    const secondTurn = await buildContext(checkinSession.id, { summarize: stub });
    assert.equal(summarizeCalls, 1);
    assert.equal(secondTurn.system, firstTurn.system);
    assert.equal(secondTurn.window.length, 1);
    console.log("[ok] prior session summarized once lazily and system prompt stays static");

    console.log("\nMemory check passed.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
