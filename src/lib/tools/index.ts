import "server-only";

import { tool, zodSchema } from "ai";
import { z } from "zod/v4";

import { embed } from "../embeddings";
import {
  getMessages,
  getMostRecentSession,
  getSession,
  listGoals,
  createGoal,
  updateGoal,
  updateGoalStatus,
  getGoal,
  deleteGoal,
} from "../db/queries";
import { getSummary } from "../memory";
import { searchEmbeddings } from "../db/vector-search";

const MAX_RESULT_CHARS = 480;

function clip(text: string, max = MAX_RESULT_CHARS): string {
  return text.length <= max ? text.slice(0, max - 1) + "…" : text;
}

function formatTranscript(
  messages: Array<{ role: string; content: string }>,
): string {
  return messages
    .map((m) => `${m.role === "assistant" ? "Coach" : "User"}: ${m.content}`)
    .join("\n");
}

/**
 * Tool input schemas, exported so acceptance checks can assert that optional
 * fields tolerate `null`. Optional fields are `.nullish()` — models commonly
 * emit `null` for unset optionals, and validation must not reject that.
 */
export const coachToolInputSchemas = {
  list_goals: z.object({
    status: z
      .enum(["active", "completed"])
      .nullish()
      .describe("Filter by goal status. Omit for all goals."),
  }),

  create_goal: z.object({
    title: z.string().describe("Goal title"),
    description: z
      .string()
      .nullish()
      .describe("Optional goal description or details"),
  }),

  update_goal: z.object({
    id: z.string().describe("Goal id"),
    title: z.string().nullish().describe("New title"),
    description: z
      .string()
      .nullable()
      .optional()
      .describe("New description (null to clear)"),
    status: z
      .enum(["active", "completed"])
      .nullish()
      .describe("New status"),
  }),

  complete_goal: z.object({
    id: z.string().describe("Goal id"),
  }),

  delete_goal: z.object({
    id: z.string().describe("Goal id"),
  }),
} as const;

export const coachTools = {
  list_goals: tool({
    description:
      "Fetch the user's current goals. Returns active goals unless a status filter is specified.",
    inputSchema: zodSchema(coachToolInputSchemas.list_goals),
    execute: async (input) => {
      const goals = listGoals(input.status ?? "active");
      if (goals.length === 0) {
        return "No goals found.";
      }
      return goals
        .map(
          (g) =>
            `- [${g.status}] ${g.id}: ${g.title}${g.description ? ` — ${g.description}` : ""}`,
        )
        .join("\n");
    },
  }),

  create_goal: tool({
    description:
      "Create a new goal for the user. Use when they commit to something new.",
    inputSchema: zodSchema(coachToolInputSchemas.create_goal),
    execute: async (input) => {
      const goal = createGoal({
        title: input.title,
        description: input.description ?? undefined,
      });
      return `Created goal: ${goal.title} (id: ${goal.id})`;
    },
  }),

  update_goal: tool({
    description:
      "Update an existing goal's title, description, or status. Use when the user revises a goal.",
    inputSchema: zodSchema(coachToolInputSchemas.update_goal),
    execute: async (input) => {
      const existing = getGoal(input.id);
      if (!existing) {
        return `Goal ${input.id} not found.`;
      }
      const updated = updateGoal(input.id, {
        title: input.title ?? undefined,
        description: input.description,
        status: input.status ?? undefined,
      });
      if (!updated) {
        return `Failed to update goal ${input.id}.`;
      }
      return `Updated goal: ${updated.title} (status: ${updated.status})`;
    },
  }),

  complete_goal: tool({
    description:
      "Mark a goal as completed. Use when the user achieves a goal.",
    inputSchema: zodSchema(coachToolInputSchemas.complete_goal),
    execute: async (input) => {
      const existing = getGoal(input.id);
      if (!existing) {
        return `Goal ${input.id} not found.`;
      }
      const closed = updateGoalStatus(input.id, "completed");
      if (!closed) {
        return `Failed to complete goal ${input.id}.`;
      }
      return `Completed goal: ${closed.title} (status: ${closed.status})`;
    },
  }),

  delete_goal: tool({
    description:
      "Delete a goal completely. Use when the user drops or abandons a goal.",
    inputSchema: zodSchema(coachToolInputSchemas.delete_goal),
    execute: async (input) => {
      const existing = getGoal(input.id);
      if (!existing) {
        return `Goal ${input.id} not found.`;
      }
      const success = deleteGoal(input.id);
      if (!success) {
        return `Failed to delete goal ${input.id}.`;
      }
      return `Deleted goal: ${existing.title}`;
    },
  }),
};