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

function normalizeParameters(
  params: Record<string, unknown>,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    normalized[key] = value === "null" ? null : value;
  }
  return normalized;
}

function tryParseRawToolCallJson(
  jsonStr: string,
): { toolName: string; input: string } | undefined {
  try {
    const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
    if (parsed.type !== "function") return undefined;

    const fn =
      typeof parsed.function === "object" &&
      parsed.function !== null &&
      !Array.isArray(parsed.function)
        ? (parsed.function as Record<string, unknown>)
        : parsed;

    if (
      typeof fn.name === "string" &&
      fn.name.length > 0 &&
      typeof fn.parameters === "object" &&
      fn.parameters !== null &&
      !Array.isArray(fn.parameters)
    ) {
      return {
        toolName: fn.name.toLowerCase(),
        input: JSON.stringify(
          normalizeParameters(fn.parameters as Record<string, unknown>),
        ),
      };
    }
  } catch {
    return undefined;
  }
  return undefined;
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
        let currentTextId: string | undefined;
        let textStarted = false;
        let jsonBuffer = "";
        let depth = 0;
        let inString = false;
        let escape = false;
        let afterToolCall = false;
        let callIndex = 0;

        const emitText = (
          controller: TransformStreamDefaultController<unknown>,
          delta: string,
        ) => {
          if (!delta) return;
          if (!textStarted && currentTextId) {
            controller.enqueue({ type: "text-start", id: currentTextId });
            textStarted = true;
          }
          controller.enqueue({
            type: "text-delta",
            id: currentTextId!,
            delta,
          });
        };

        const transformed = stream.pipeThrough(
          new TransformStream({
            transform(chunk, controller) {
              if (chunk.type === "text-start") {
                currentTextId = chunk.id;
                textStarted = false;
                jsonBuffer = "";
                depth = 0;
                inString = false;
                escape = false;
                afterToolCall = false;
                return;
              }

              if (chunk.type === "text-delta") {
                const delta = chunk.delta as string;
                let plainStart = 0;

                for (let i = 0; i < delta.length; i++) {
                  const ch = delta[i];

                  if (depth > 0) {
                    jsonBuffer += ch;
                    if (escape) {
                      escape = false;
                    } else if (ch === "\\") {
                      escape = true;
                    } else if (ch === '"') {
                      inString = !inString;
                    } else if (!inString) {
                      if (ch === "{") {
                        depth++;
                      } else if (ch === "}") {
                        depth--;
                        if (depth === 0) {
                          const parsed = tryParseRawToolCallJson(jsonBuffer);
                          if (parsed) {
                            controller.enqueue({
                              type: "tool-call",
                              toolCallId: `raw_${Date.now()}_${callIndex++}`,
                              toolName: parsed.toolName,
                              input: parsed.input,
                            });
                            afterToolCall = true;
                          } else {
                            emitText(controller, jsonBuffer);
                            afterToolCall = false;
                          }
                          jsonBuffer = "";
                          plainStart = i + 1;
                        }
                      }
                    }
                    continue;
                  }

                  if (afterToolCall) {
                    if (ch === ";" || ch === " " || ch === "\n" || ch === "\r" || ch === "\t") {
                      plainStart = i + 1;
                      continue;
                    }
                    afterToolCall = false;
                  }

                  if (ch === "{") {
                    if (i > plainStart) {
                      emitText(controller, delta.slice(plainStart, i));
                    }
                    jsonBuffer = "{";
                    depth = 1;
                    inString = false;
                    escape = false;
                    plainStart = i + 1;
                  }
                }

                if (depth === 0 && plainStart < delta.length) {
                  emitText(controller, delta.slice(plainStart));
                }
                return;
              }

              if (chunk.type === "text-end") {
                if (jsonBuffer) {
                  emitText(controller, jsonBuffer);
                  jsonBuffer = "";
                  depth = 0;
                }
                if (textStarted) {
                  controller.enqueue(chunk);
                  textStarted = false;
                }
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
