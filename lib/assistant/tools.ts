import { LIFE_AREAS } from "@/db/schema";
import { addDays, formatCalendarDate, isoWeekday, type CalendarDate } from "@/lib/dates/calendar-date";
import { formatRecurrence, type RecurrenceRule } from "@/lib/tasks/recurrence";
import type { TaskInput, TaskSchedule } from "@/lib/tasks/validation";
import { TASK_FILTERS, type TaskFilter } from "./result";

// The two tools the model may call. Strict schemas: every property is
// required (optional ones are nullable) and no extra properties are allowed.
// The model only proposes values; validateTaskInput decides what is saved.

export const CREATE_TASK = "create_task";
export const LIST_TASKS = "list_tasks";

const WEEKDAY_KEYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
const DAY_REFERENCES = ["today", "tomorrow", "day_after_tomorrow", ...WEEKDAY_KEYS.map((day) => `next_${day}`), "date"] as const;

export const TOOLS = [
  {
    type: "function",
    function: {
      name: CREATE_TASK,
      description:
        "Create a task. Call it only when the user clearly asked to add a task AND every needed detail was stated. Never guess a missing detail: ask the user instead.",
      strict: true,
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["title", "notes", "life_area", "recurrence", "weekdays", "times_per_week", "date_kind", "day", "date", "time"],
        properties: {
          title: { type: "string", description: "Short task name in the user's language, without recurrence or date words." },
          notes: { type: ["string", "null"], description: "Extra details the user gave, otherwise null." },
          life_area: {
            type: ["string", "null"],
            enum: [...LIFE_AREAS, null],
            description: "Only when the user named or clearly implied one, otherwise null.",
          },
          recurrence: {
            type: "string",
            enum: ["none", "daily", "weekdays", "times_per_week"],
            description: "none = one-time task. weekdays = fixed days such as every Monday. times_per_week = a count per week.",
          },
          weekdays: {
            type: ["array", "null"],
            items: { type: "integer" },
            description: "Only for recurrence=weekdays: ISO numbers, Monday=1 ... Sunday=7. Otherwise null.",
          },
          times_per_week: {
            type: ["integer", "null"],
            description: "Only for recurrence=times_per_week: 1 to 7. Otherwise null.",
          },
          date_kind: {
            type: "string",
            enum: ["none", "scheduled", "due"],
            description: "One-time tasks only. scheduled = happens on that day, due = deadline. Recurring tasks use none.",
          },
          day: {
            type: ["string", "null"],
            enum: [...DAY_REFERENCES, null],
            description:
              "Which day the date refers to. Use the words the user said; do NOT calculate dates yourself. next_<weekday> = the next such weekday after today (\"next Monday\", \"am Montag\"). \"date\" = a calendar date the user gave explicitly. null if no date.",
          },
          date: { type: ["string", "null"], description: "Only when day=date: YYYY-MM-DD (no time of day). Otherwise null." },
          time: { type: ["string", "null"], description: "Time of day the user stated, 24h HH:MM (e.g. 18:00), otherwise null." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: LIST_TASKS,
      description: "Show the user's existing tasks. Use for questions like 'what are my tasks', 'what is on today' or 'which tasks are still open today'.",
      strict: true,
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["filter"],
        properties: {
          filter: {
            type: "string",
            enum: [...TASK_FILTERS],
            description:
              "If the user mentions today or heute in any way, use today (everything relevant today) or today_open (only today's tasks that are not done yet, e.g. \"open tasks for today\"). open = ALL not completed tasks regardless of date, only when no day is mentioned. done = completed, all = everything.",
          },
        },
      },
    },
  },
] as const;

export type ParsedToolCall =
  | { name: typeof CREATE_TASK; input: TaskInput; lifeArea: string | null }
  | { name: typeof LIST_TASKS; filter: TaskFilter }
  | { name: "invalid" };

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

// Turns the model's tool call into the same plain strings the task form posts,
// so validateTaskInput can judge it. Anything malformed becomes "invalid".
// Relative days are resolved here, from the user's own "today" (Europe/Berlin),
// because models are unreliable at date arithmetic. An explicit date may carry a
// time ("2026-12-07T18:00"); only the day part is kept.
export function resolveDay(day: string | null, date: string | null, today: CalendarDate): string | null {
  switch (day) {
    case "today":
      return today;
    case "tomorrow":
      return addDays(today, 1);
    case "day_after_tomorrow":
      return addDays(today, 2);
    case "date":
      return date?.trim().match(/^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/)?.[1] ?? null;
  }
  const index = WEEKDAY_KEYS.findIndex((weekday) => day === `next_${weekday}`);
  if (index === -1) return date?.trim().match(/^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/)?.[1] ?? null;
  const ahead = ((index + 1 - isoWeekday(today) + 6) % 7) + 1; // 1..7, never today
  return addDays(today, ahead);
}

export function parseTime(value: unknown): string | null {
  const match = typeof value === "string" ? value.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)/) : null;
  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : null;
}

export function parseToolCall(name: string, rawArguments: string, today: CalendarDate): ParsedToolCall {
  let args: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(rawArguments);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { name: "invalid" };
    args = parsed as Record<string, unknown>;
  } catch {
    return { name: "invalid" };
  }

  if (name === LIST_TASKS) {
    const filter = (TASK_FILTERS as readonly unknown[]).includes(args.filter) ? (args.filter as TaskFilter) : null;
    return filter ? { name: LIST_TASKS, filter } : { name: "invalid" };
  }

  if (name === CREATE_TASK) {
    const weekdays = Array.isArray(args.weekdays) ? args.weekdays.map((day) => String(day)) : [];
    const recurrence = text(args.recurrence);
    const timesPerWeek = typeof args.times_per_week === "number" ? String(args.times_per_week) : null;
    const dateKind = recurrence === "none" ? text(args.date_kind) ?? "none" : "none";
    // The database stores calendar days only, so a stated time of day is kept
    // at the start of the notes instead of being dropped.
    const time = parseTime(args.time);
    const notes = [time ? `Time: ${time}` : "", (text(args.notes) ?? "").trim()].filter(Boolean).join(" - ");
    return {
      name: CREATE_TASK,
      lifeArea: text(args.life_area),
      input: {
        title: text(args.title) ?? "",
        notes,
        lifeArea: text(args.life_area) ?? "",
        dateKind,
        date: dateKind === "none" ? null : resolveDay(text(args.day), text(args.date), today),
        recurrence,
        weekdays,
        timesPerWeek,
      },
    };
  }
  return { name: "invalid" };
}

// "Every day", "Mon, Wed", "Due Fri, 12 Dec" ... for the chat.
export function describeTask(rule: RecurrenceRule, schedule: TaskSchedule): string {
  const recurrence = formatRecurrence(rule);
  if (recurrence) return recurrence;
  if (schedule.kind === "scheduled") return `Scheduled ${formatCalendarDate(schedule.date)}`;
  if (schedule.kind === "due") return `Due ${formatCalendarDate(schedule.date)}`;
  return "No date";
}
