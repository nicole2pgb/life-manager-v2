// Who may use the assistant, decided from environment variables only:
//   ASSISTANT_ENABLED=false        switches it off for everyone (kill switch)
//   ASSISTANT_ALLOWED_EMAILS=a@x,b@y   the only accounts allowed (case-insensitive)
// Registration stays open, but without an allowlist entry nobody can spend
// OpenAI credit. An empty or missing allowlist allows nobody (fail closed).

export type AssistantAccess = "ok" | "disabled" | "not_allowed";

export function assistantAccess(email: string, env: Record<string, string | undefined> = process.env): AssistantAccess {
  if (env.ASSISTANT_ENABLED?.trim().toLowerCase() === "false") return "disabled";
  const allowed = (env.ASSISTANT_ALLOWED_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email.trim().toLowerCase()) ? "ok" : "not_allowed";
}
