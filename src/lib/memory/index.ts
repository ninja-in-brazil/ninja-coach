import "server-only";

import { randomUUID } from "node:crypto";

import { generateText } from "ai";
import { eq } from "drizzle-orm";

import { getModel } from "../ai";
import {
  DAILY_CHECKIN_PROMPT,
  WEEKLY_CHECKIN_NO_GOALS_PROMPT,
  WEEKLY_CHECKIN_PROMPT,
} from "../coach/persona";
import { db } from "../db";
import {
  getMessages,
  getMostRecentSession,
  getSession,
  listGoals,
} from "../db/queries";
import {
  summaries,
  type Message,
  type Summary,
} from "../db/schema";
import { insertEmbedding } from "../db/vector-search";
import { embed } from "../embeddings";

const SUMMARIZER_PROMPT =
  "Summarize the following coaching conversation in 1-2 short sentences " +
  "as a compact third-person recap. Preserve key goals, commitments, and " +
  "progress. Reply with the summary only, no preamble.";

export type SummarizeFn = (transcript: string) => Promise<string>;

function formatTranscript(messages: Message[]): string {
  return messages
    .map((m) => `${m.role === "assistant" ? "Coach" : "User"}: ${m.content}`)
    .join("\n");
}

export interface RememberExchangeInput {
  userMessageId: string;
  userText: string;
  assistantText: string;
}

/**
 * Stores one user/coach exchange as a single retrievable document.
 * Keyed by the user message id so it can be excluded from retrieval
 * while still present verbatim in the context window.
 */
export async function rememberExchange(
  input: RememberExchangeInput,
): Promise<void> {
  const userText = input.userText.trim();
  const assistantText = input.assistantText.trim();
  if (!userText || !assistantText) {
    return;
  }

  const text = `User: ${userText}\nCoach: ${assistantText}`;
  await insertEmbedding({
    sourceType: "exchange",
    sourceId: input.userMessageId,
    text,
    vector: await embed(text),
  });
}

export function getSummary(sessionId: string): Summary | undefined {
  return db
    .select()
    .from(summaries)
    .where(eq(summaries.sessionId, sessionId))
    .get();
}

async function defaultSummarize(transcript: string): Promise<string> {
  const { text } = await generateText({
    model: getModel(),
    system: SUMMARIZER_PROMPT,
    prompt: transcript,
  });
  return text.trim();
}

/**
 * Summarizes a completed/prior session once and caches it in `summaries`.
 * Returns the cached summary if one already exists.
 */
async function ensureSessionSummary(
  sessionId: string,
  options: { summarize?: SummarizeFn } = {},
): Promise<Summary | undefined> {
  const existing = getSummary(sessionId);
  if (existing) {
    return existing;
  }

  const history = getMessages(sessionId);
  if (history.length === 0) {
    return undefined;
  }

  const summarize = options.summarize ?? defaultSummarize;
  const content = await summarize(formatTranscript(history));
  if (!content) {
    throw new Error("Session summarizer returned empty output.");
  }

  return db
    .insert(summaries)
    .values({
      id: randomUUID(),
      sessionId,
      content,
      coveredMessages: history.length,
    })
    .returning()
    .get();
}

async function lastSessionRecap(
  currentSessionId: string,
  options: { summarize?: SummarizeFn } = {},
): Promise<string | undefined> {
  const prior = getMostRecentSession(currentSessionId);
  if (!prior) {
    return undefined;
  }

  try {
    const summary = await ensureSessionSummary(prior.id, options);
    if (summary) {
      return summary.content;
    }
  } catch (error) {
    console.error("[memory] prior session summarization failed:", error);
  }

  return undefined;
}

export interface BuiltContext {
  system: string;
  /** Full message history for the current session. */
  window: Message[];
}

/**
 * Builds the context for the next turn: persona + (for check-in sessions)
 * structure and a static recap of the most recent prior session + full
 * current-session message history.
 */
export async function buildContext(
  sessionId: string,
  options: { summarize?: SummarizeFn } = {},
): Promise<BuiltContext> {
  const session = getSession(sessionId);
  const window = getMessages(sessionId);

  const activeGoals = listGoals("active");
  const sections: string[] = [];

  if (session?.kind === "weekly_checkin") {
    sections.push(
      activeGoals.length === 0
        ? WEEKLY_CHECKIN_NO_GOALS_PROMPT
        : WEEKLY_CHECKIN_PROMPT,
    );
  } else if (session?.kind === "daily_checkin") {
    sections.push(DAILY_CHECKIN_PROMPT);
  } else {
    throw new Error(`Unsupported or missing session kind: ${session?.kind}`);
  }

  const recap = await lastSessionRecap(sessionId, options);
  if (recap) {
    sections.push(`<last_session_summary>\n${recap}\n</last_session_summary>`);
  }

  const goalsSection =
    activeGoals.length === 0
      ? "<active_goals>No active goals.</active_goals>"
      : `<active_goals>\n${activeGoals
          .map((g) => {
            const desc = g.description
              ? `<description>${g.description}</description>`
              : "";
            return `  <goal id="${g.id}"><title>${g.title}</title>${desc}</goal>`;
          })
          .join("\n")}\n</active_goals>`;
  sections.push(goalsSection);

  return { system: sections.join("\n\n"), window };
}
