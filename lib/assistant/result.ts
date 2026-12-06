// Shared by the /api/assistant route and the chat widget. Pure: no I/O.

export const MESSAGE_MAX_LENGTH = 500;
export const HISTORY_MAX_ITEMS = 6;

export const TASK_FILTERS = ["today", "today_open", "open", "done", "all"] as const;
export type TaskFilter = (typeof TASK_FILTERS)[number];

// A task as the chat shows it: plain strings only.
export type AssistantTaskSummary = {
  id: number;
  title: string;
  lifeArea: string;
  // Schedule or recurrence in words, e.g. "Every day" or "Due Fri, 12 Dec".
  detail: string;
  done: boolean;
};

export type AssistantReply =
  // Plain answer: a clarification question, or something that is not a task request.
  | { kind: "message"; text: string }
  // A task was saved to the signed-in user's account.
  | { kind: "created"; task: AssistantTaskSummary }
  // The user's existing tasks. `total` may exceed `tasks.length` (the list is capped).
  | { kind: "tasks"; filter: TaskFilter; total: number; tasks: AssistantTaskSummary[] };

export type HistoryItem = { role: "user" | "assistant"; content: string };

export function validateMessage(value: unknown): { ok: true; message: string } | { ok: false; error: string } {
  if (typeof value !== "string") return { ok: false, error: "Message must be text." };
  const message = value.trim();
  if (!message) return { ok: false, error: "Message must not be empty." };
  if (message.length > MESSAGE_MAX_LENGTH) {
    return { ok: false, error: `Message must be at most ${MESSAGE_MAX_LENGTH} characters.` };
  }
  return { ok: true, message };
}

// The recent conversation, so a clarification answer ("3 times a week") can
// refer to the question before it. Untrusted input: only whitelisted roles,
// plain text, bounded in count and length. Missing history is fine.
export function parseHistory(value: unknown): { ok: true; history: HistoryItem[] } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, history: [] };
  if (!Array.isArray(value)) return { ok: false, error: "History must be a list." };
  const history: HistoryItem[] = [];
  for (const item of value.slice(-HISTORY_MAX_ITEMS)) {
    const entry = item as { role?: unknown; content?: unknown } | null;
    if (!entry || (entry.role !== "user" && entry.role !== "assistant") || typeof entry.content !== "string") {
      return { ok: false, error: "History contains an invalid entry." };
    }
    history.push({ role: entry.role, content: entry.content.trim().slice(0, MESSAGE_MAX_LENGTH) });
  }
  return { ok: true, history };
}
