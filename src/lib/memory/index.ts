import "server-only";

import { randomUUID } from "node:crypto";

import { generateText } from "ai";
import { eq } from "drizzle-orm";

import { getModel } from "../ai";
import {
  COACH_PERSONA,
  DAILY_CHECKING_STRUCTURE,
  WEEKLY_CHECKING_STRUCTURE,
} from "../coach/persona";
import { db } from "../db";
import {
  getMessages,
  getMostRecentSession,
  getSession,
} from "../db/queries";
import {
  summaries,
  type Message,
  type Summary,
} from "../db/schema";
import { insertEmbedding } from "../db/vector-search";
import { embed } from "../embeddings";

const SUMMARIZER_PROMPT =
  "Summarize the following coaching conversation as a compact third-person " +
  "recap. Preserve goals, commitments, progress numbers, and personal facts " +
  "the coach would need later. Reply with the summary only, no preamble.";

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

const RECAP_MESSAGE_COUNT = 6;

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

  const recent = getMessages(prior.id).slice(-RECAP_MESSAGE_COUNT);
  if (recent.length === 0) {
    return undefined;
  }
  return formatTranscript(recent);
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

  const sections = [COACH_PERSONA];

  if (session?.kind === "weekly_checkin") {
    sections.push(WEEKLY_CHECKING_STRUCTURE);
    const recap = await lastSessionRecap(sessionId, options);
    if (recap) {
      sections.push(`Since last session:\n${recap}`);
    }
  } else if (session?.kind === "daily_checkin") {
    sections.push(DAILY_CHECKING_STRUCTURE);
    const recap = await lastSessionRecap(sessionId, options);
    if (recap) {
      sections.push(`Since last session:\n${recap}`);
    }
  }

  return { system: sections.join("\n\n"), window };
}
