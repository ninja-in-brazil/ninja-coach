import { registerOTel } from "@vercel/otel";
import { OpenTelemetry } from "@ai-sdk/otel";
import { registerTelemetry } from "ai";

export function register() {
  registerOTel({
    serviceName: process.env.LOGFIRE_SERVICE_NAME ?? "ninja-coach",
  });
  registerTelemetry(new OpenTelemetry());
}
