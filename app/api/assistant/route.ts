import { getCurrentUser } from "@/lib/auth/session";
import { assistantAccess } from "@/lib/assistant/access";
import { AssistantUpstreamError } from "@/lib/assistant/openai";
import { checkRateLimit } from "@/lib/assistant/rate-limit";
import { parseHistory, validateMessage } from "@/lib/assistant/result";
import { AssistantSaveError, runAssistant } from "@/lib/assistant/service";

const headers = { "Cache-Control": "no-store" };

const fail = (status: number, code: string, message: string, extra?: Record<string, string>) =>
  Response.json({ code, message }, { status, headers: { ...headers, ...extra } });

// The chat endpoint: the model (OpenAI, called from the server only) turns the
// message into a task or a task list request, which runs against the signed-in
// user's own data. Only the message and a short text history are sent to the
// model: no user id, email, session or stored tasks.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return fail(401, "unauthorized", "Please sign in again.");

  // Kill switch and allowlist come before anything else is looked at or paid for.
  const access = assistantAccess(user.email);
  if (access === "disabled") return fail(503, "assistant_disabled", "The assistant is switched off right now.");
  if (access === "not_allowed") return fail(403, "not_allowed", "The assistant is not enabled for this account.");

  const body = (await request.json().catch(() => null)) as { message?: unknown; history?: unknown } | null;
  const input = validateMessage(body?.message);
  if (!input.ok) return fail(400, "invalid_input", input.error);
  const history = parseHistory(body?.history);
  if (!history.ok) return fail(400, "invalid_input", history.error);

  if (!process.env.OPENAI_API_KEY?.trim()) {
    console.error("assistant: OPENAI_API_KEY is not set");
    return fail(503, "not_configured", "The assistant is not configured.");
  }

  const limit = await checkRateLimit(user.id);
  if (!limit.ok) {
    if (limit.reason === "unavailable") {
      return fail(503, "assistant_unavailable", "The assistant is not available right now. Please try again later.");
    }
    const message =
      limit.reason === "global"
        ? "The assistant has reached its daily limit. Please try again tomorrow."
        : "You have reached the limit of 20 assistant messages per hour. Please try again later.";
    return fail(429, "rate_limited", message, { "Retry-After": String(limit.retryAfterSeconds) });
  }

  try {
    const reply = await runAssistant(user.id, input.message, history.history);
    return Response.json({ reply }, { headers });
  } catch (error) {
    if (error instanceof AssistantSaveError) {
      return fail(500, "save_failed", "The task could not be saved. Please try again.");
    }
    if (error instanceof AssistantUpstreamError) {
      if (error.code === "not_configured") return fail(503, "not_configured", "The assistant is not configured.");
      if (error.code === "busy") return fail(503, "busy", "The assistant is busy right now. Please try again in a moment.");
      return fail(502, "assistant_unavailable", "The assistant is not reachable right now. Please try again.");
    }
    console.error("assistant: unexpected error", (error as Error).name);
    return fail(500, "assistant_error", "Something went wrong. Please try again.");
  }
}
