import "server-only";

import type { HistoryItem } from "./result";
import { TOOLS } from "./tools";

// A thin call to the OpenAI Chat Completions API. The key is read from the
// server environment only and never leaves the server.

const ENDPOINT = "https://api.openai.com/v1/chat/completions";
const DEFAULT_MODEL = "gpt-4o-mini";
const TIMEOUT_MS = 20_000;

export class AssistantUpstreamError extends Error {
  constructor(readonly code: "not_configured" | "busy" | "unavailable") {
    super(code);
  }
}

export type ModelAnswer = { content: string | null; toolCall: { name: string; arguments: string } | null };

export async function askModel(system: string, history: HistoryItem[], message: string): Promise<ModelAnswer> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new AssistantUpstreamError("not_configured");

  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL,
        temperature: 0,
        max_completion_tokens: 400,
        tools: TOOLS,
        tool_choice: "auto",
        parallel_tool_calls: false,
        messages: [{ role: "system", content: system }, ...history, { role: "user", content: message }],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    console.error("assistant: OpenAI request failed", (error as Error).name);
    throw new AssistantUpstreamError("unavailable");
  }

  if (!response.ok) {
    // Status only: the body can echo request details.
    console.error("assistant: OpenAI answered", response.status);
    if (response.status === 401 || response.status === 403) throw new AssistantUpstreamError("not_configured");
    if (response.status === 429) throw new AssistantUpstreamError("busy");
    throw new AssistantUpstreamError("unavailable");
  }

  const data = (await response.json().catch(() => null)) as {
    choices?: { message?: { content?: unknown; tool_calls?: { function?: { name?: unknown; arguments?: unknown } }[] } }[];
  } | null;
  const reply = data?.choices?.[0]?.message;
  if (!reply) {
    console.error("assistant: unexpected OpenAI response shape");
    throw new AssistantUpstreamError("unavailable");
  }
  const call = reply.tool_calls?.[0]?.function;
  return {
    content: typeof reply.content === "string" ? reply.content : null,
    toolCall:
      call && typeof call.name === "string" && typeof call.arguments === "string"
        ? { name: call.name, arguments: call.arguments }
        : null,
  };
}
