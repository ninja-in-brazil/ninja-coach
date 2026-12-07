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

const SLASH_TOOL_RE =
  /^(?:(?:user|assistant|coach)\s+)?\/\s*(create_goal|update_goal|complete_goal|delete_goal)\s+"([^"]+)"(?:\s+(\{[\s\S]*\}))?$/i;

const SLASH_TOOL_PREFIX_RE =
  /^(?:(?:user|assistant|coach)\s+)?\/\s*(?:create_goal|update_goal|complete_goal|delete_goal)\b/i;

function tryParseSlashToolCall(
  line: string,
): { toolName: string; input: string } | undefined {
  const match = line.trim().match(SLASH_TOOL_RE);
  if (!match) return undefined;

  const toolName = match[1]!.toLowerCase();
  const arg = match[2]!;
  let extra: Record<string, unknown> = {};
  if (match[3]) {
    try {
      const parsed = JSON.parse(match[3]);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        !Array.isArray(parsed)
      ) {
        extra = normalizeParameters(parsed as Record<string, unknown>);
      }
    } catch {
      return undefined;
    }
  }

  const primaryKey = toolName === "create_goal" ? "title" : "id";
  return {
    toolName,
    input: JSON.stringify({ [primaryKey]: arg, ...extra }),
  };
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
        let lineBuffer = "";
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
                lineBuffer = "";
                depth = 0;
                inString = false;
                escape = false;
                afterToolCall = false;
                return;
              }

              if (chunk.type === "text-delta") {
                const delta = chunk.delta as string;

                const flushLine = (withNewline: boolean) => {
                  if (!lineBuffer) {
                    if (withNewline) emitText(controller, "\n");
                    return;
                  }
                  const slashParsed = tryParseSlashToolCall(lineBuffer);
                  if (slashParsed) {
                    controller.enqueue({
                      type: "tool-call",
                      toolCallId: `raw_${Date.now()}_${callIndex++}`,
                      toolName: slashParsed.toolName,
                      input: slashParsed.input,
                    });
                    afterToolCall = true;
                  } else {
                    emitText(controller, withNewline ? `${lineBuffer}\n` : lineBuffer);
                  }
                  lineBuffer = "";
                };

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
                        }
                      }
                    }
                    continue;
                  }

                  if (afterToolCall) {
                    if (ch === ";" || ch === " " || ch === "\n" || ch === "\r" || ch === "\t") {
                      continue;
                    }
                    afterToolCall = false;
                  }

                  if (ch === "\n") {
                    flushLine(true);
                    continue;
                  }

                  if (ch === "{" && !SLASH_TOOL_PREFIX_RE.test(lineBuffer.trimStart())) {
                    if (lineBuffer) {
                      emitText(controller, lineBuffer);
                      lineBuffer = "";
                    }
                    jsonBuffer = "{";
                    depth = 1;
                    inString = false;
                    escape = false;
                    continue;
                  }

                  lineBuffer += ch;
                }
                return;
              }

              if (chunk.type === "text-end") {
                if (jsonBuffer) {
                  emitText(controller, jsonBuffer);
                  jsonBuffer = "";
                  depth = 0;
                }
                if (lineBuffer) {
                  const slashParsed = tryParseSlashToolCall(lineBuffer);
                  if (slashParsed) {
                    controller.enqueue({
                      type: "tool-call",
                      toolCallId: `raw_${Date.now()}_${callIndex++}`,
                      toolName: slashParsed.toolName,
                      input: slashParsed.input,
                    });
                  } else {
                    emitText(controller, lineBuffer);
                  }
                  lineBuffer = "";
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
