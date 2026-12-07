import "server-only";

import { createOpenAI } from "@ai-sdk/openai";
import { wrapLanguageModel, type LanguageModel } from "ai";

const OPENAI = {
  defaultModel: "llama3.2-3b-ninjutsu-fused",
  apiKeyEnv: "OPENAI_API_KEY",
  baseUrlEnv: "OPENAI_BASE_URL",
  create: (apiKey: string, modelId: string, baseUrl: string) =>
    createOpenAI({ apiKey, baseURL: baseUrl }).chat(modelId),
};

function tryParseRawToolCall(
  text: string,
): { toolName: string; input: string } | undefined {
  const trimmed = text.trim();

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (
        parsed.type === "function" &&
        typeof parsed.name === "string" &&
        parsed.name.length > 0 &&
        typeof parsed.parameters === "object" &&
        parsed.parameters !== null
      ) {
        return {
          toolName: parsed.name.toLowerCase(),
          input: JSON.stringify(parsed.parameters),
        };
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  const match = trimmed.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s+(\{[\s\S]*\})$/);
  if (match) {
    const [, rawName, jsonStr] = match;
    try {
      const parsed = JSON.parse(jsonStr) as unknown;
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        return {
          toolName: rawName.toLowerCase(),
          input: JSON.stringify(parsed),
        };
      }
    } catch {
      return undefined;
    }
  }

  return undefined;
}

function couldBeRawToolCallPrefix(trimmed: string): boolean {
  if (trimmed.length === 0) return true;
  if (trimmed.startsWith("{")) return true;
  return /^[a-zA-Z_][a-zA-Z0-9_]*(\s+(\{[\s\S]*)?)?$/.test(trimmed);
}

export function getModel(): LanguageModel {
  const apiKey = process.env[OPENAI.apiKeyEnv];
  if (!apiKey) {
    throw new Error(
      `Missing API key. Set ${OPENAI.apiKeyEnv} in your environment.`,
    );
  }

  const baseUrl = process.env[OPENAI.baseUrlEnv];
  if (!baseUrl) {
    throw new Error(
      `Missing base URL. Set ${OPENAI.baseUrlEnv} in your environment.`,
    );
  }

  const baseModel = OPENAI.create(
    apiKey,
    process.env.AI_MODEL?.trim() || OPENAI.defaultModel,
    baseUrl,
  );

  return wrapLanguageModel({
    model: baseModel as unknown as Parameters<typeof wrapLanguageModel>[0]["model"],
    middleware: {
      wrapStream: async ({ doStream }) => {
        const { stream, ...rest } = await doStream();
        let bufferedText = "";
        let buffering = false;
        let currentTextId: string | undefined;

        const transformed = stream.pipeThrough(
          new TransformStream({
            transform(chunk, controller) {
              if (chunk.type === "text-start") {
                currentTextId = chunk.id;
                bufferedText = "";
                buffering = true;
                return;
              }

              if (chunk.type === "text-delta" && buffering) {
                bufferedText += chunk.delta;
                // If it clearly isn't a raw tool call, flush immediately so normal replies stream token-by-token.
                const trimmed = bufferedText.trimStart();
                if (!couldBeRawToolCallPrefix(trimmed)) {
                  buffering = false;
                  controller.enqueue({ type: "text-start", id: currentTextId! });
                  controller.enqueue({
                    type: "text-delta",
                    id: currentTextId!,
                    delta: bufferedText,
                  });
                  bufferedText = "";
                }
                return;
              }

              if (chunk.type === "text-end" && buffering) {
                buffering = false;
                const parsed = tryParseRawToolCall(bufferedText);
                if (parsed) {
                  controller.enqueue({
                    type: "tool-call",
                    toolCallId: `raw_${Date.now()}`,
                    toolName: parsed.toolName,
                    input: parsed.input,
                  });
                } else {
                  controller.enqueue({ type: "text-start", id: currentTextId! });
                  controller.enqueue({
                    type: "text-delta",
                    id: currentTextId!,
                    delta: bufferedText,
                  });
                  controller.enqueue(chunk);
                }
                bufferedText = "";
                return;
              }

              controller.enqueue(chunk);
            },
          }),
        );

        return { stream: transformed, ...rest };
      },
    },
  }) as unknown as LanguageModel;
}
