"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { HISTORY_MAX_ITEMS, MESSAGE_MAX_LENGTH, type AssistantReply, type HistoryItem } from "@/lib/assistant/result";

type NewEntry =
  | { kind: "user"; text: string }
  | { kind: "reply"; reply: AssistantReply }
  | { kind: "error"; text: string };
type Entry = NewEntry & { id: number };

const FILTER_TITLES = { today: "Today", today_open: "Open today", open: "Open tasks", done: "Completed tasks", all: "All tasks" } as const;

function ReplyBubble({ reply }: { reply: AssistantReply }) {
  if (reply.kind === "message") return <p className="whitespace-pre-line">{reply.text}</p>;
  if (reply.kind === "created") {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs font-semibold text-accent">Task created</p>
        <p className="font-semibold wrap-anywhere">{reply.task.title}</p>
        <p className="text-muted">
          {reply.task.detail} · {reply.task.lifeArea}
        </p>
        <Link href="/tasks" className="text-xs font-semibold text-accent hover:underline">
          View tasks
        </Link>
      </div>
    );
  }
  if (reply.tasks.length === 0) return <p>{FILTER_TITLES[reply.filter]}: nothing to show.</p>;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold text-accent">
        {FILTER_TITLES[reply.filter]} ({reply.total})
      </p>
      <ul className="flex flex-col gap-1.5">
        {reply.tasks.map((task) => (
          <li key={task.id}>
            <p className={`wrap-anywhere ${task.done ? "text-muted line-through" : "font-medium"}`}>{task.title}</p>
            <p className="text-xs text-muted">
              {task.detail} · {task.lifeArea}
            </p>
          </li>
        ))}
      </ul>
      {reply.total > reply.tasks.length ? (
        <Link href="/tasks" className="text-xs font-semibold text-accent hover:underline">
          Show all {reply.total} tasks
        </Link>
      ) : null}
    </div>
  );
}

// What the server gets as context: the last few turns as plain text.
function toHistory(entries: Entry[]): HistoryItem[] {
  const items: HistoryItem[] = [];
  for (const entry of entries) {
    if (entry.kind === "user") items.push({ role: "user", content: entry.text });
    else if (entry.kind === "reply") {
      const { reply } = entry;
      const content =
        reply.kind === "message" ? reply.text : reply.kind === "created" ? `Created task: ${reply.task.title}` : "Showed the task list.";
      items.push({ role: "assistant", content });
    }
  }
  return items.slice(-HISTORY_MAX_ITEMS);
}

// Floating assistant: sends the message to /api/assistant, which asks the model
// on the server and creates or lists tasks for the signed-in user.
export function ChatWidget() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);

  const add = (entry: NewEntry) => setEntries((all) => [...all, { ...entry, id: all.length }]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = text.trim();
    if (!message || pending) return;
    const history = toHistory(entries);
    add({ kind: "user", text: message });
    setText("");
    setPending(true);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history }),
      });
      const data: { reply?: AssistantReply; message?: string } | null = await res.json().catch(() => null);
      if (res.ok && data?.reply) {
        add({ kind: "reply", reply: data.reply });
        // A created task must show up on the page behind the chat.
        if (data.reply.kind === "created") router.refresh();
      } else add({ kind: "error", text: data?.message ?? "Something went wrong. Please try again." });
    } catch {
      add({ kind: "error", text: "Could not reach the server. Please try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-50 flex flex-col items-end gap-3">
      {open && (
        <section
          aria-label="AI task assistant"
          className="flex h-[26rem] max-h-[calc(100dvh-7rem)] w-[calc(100vw-2rem)] max-w-sm flex-col rounded-2xl border border-border bg-surface shadow-xl"
        >
          <header className="border-b border-border px-4 py-3 text-sm font-semibold">Task assistant</header>
          <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-4 text-sm" aria-live="polite">
            {entries.length === 0 && (
              <p className="text-muted">Try “Go to the gym every Monday and Wednesday”, “Call the dentist tomorrow” or “Show my tasks for today”.</p>
            )}
            {entries.map((entry) =>
              entry.kind === "user" ? (
                <p key={entry.id} className="max-w-[85%] self-end rounded-xl bg-accent px-3 py-2 text-accent-foreground">
                  {entry.text}
                </p>
              ) : (
                <div
                  key={entry.id}
                  className={`max-w-[85%] self-start rounded-xl border px-3 py-2 ${
                    entry.kind === "error" ? "border-danger text-danger" : "border-border bg-background"
                  }`}
                  role={entry.kind === "error" ? "alert" : undefined}
                >
                  {entry.kind === "error" ? entry.text : <ReplyBubble reply={entry.reply} />}
                </div>
              ),
            )}
            {pending && <p className="self-start text-muted">Thinking…</p>}
          </div>
          <form onSubmit={onSubmit} className="flex gap-2 border-t border-border p-3">
            <input
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={MESSAGE_MAX_LENGTH}
              placeholder="Describe a task…"
              aria-label="Message"
              disabled={pending}
              className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={pending || !text.trim()}
              className="h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-foreground transition hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-60"
            >
              Send
            </button>
          </form>
        </section>
      )}
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={open ? "Close task assistant" : "Open task assistant"}
        aria-expanded={open}
        className="flex h-14 w-14 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-lg transition hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <svg aria-hidden width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
        </svg>
      </button>
    </div>
  );
}
