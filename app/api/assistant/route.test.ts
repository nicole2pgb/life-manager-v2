import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  createTask: vi.fn(),
  listTasks: vi.fn(),
  getDashboard: vi.fn(),
  revalidatePath: vi.fn(),
  usage: undefined as unknown as { reset(): void; failWith: Error | null; counts: Map<string, number>; countUsage: (l: never) => Promise<unknown> },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/assistant-usage", async () => {
  const { createFakeUsage } = await import("@/lib/assistant/fake-usage");
  const usage = createFakeUsage();
  mocks.usage = usage as unknown as typeof mocks.usage;
  return { countUsage: (limits: never) => usage.countUsage(limits), deleteOldUsage: async () => {} };
});
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/db/tasks", () => ({
  createTask: mocks.createTask,
  listTasks: mocks.listTasks,
  getDashboard: mocks.getDashboard,
}));
vi.mock("@/db/settings", () => ({
  getUserSettings: async () => ({ weekStart: "Monday", lifeAreas: ["Career", "Fitness", "Personal"] }),
}));
vi.mock("@/lib/dates/time-zone", () => ({
  getTodayFor: async () => "2026-10-06",
  getUserTimeZone: async () => "Europe/Berlin",
}));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/assistant", { method: "POST", body: JSON.stringify(body) }));

const toolReply = (name: string, args: unknown) =>
  Response.json({
    choices: [{ message: { content: null, tool_calls: [{ function: { name, arguments: JSON.stringify(args) } }] } }],
  });
const textReply = (content: string) => Response.json({ choices: [{ message: { content } }] });

const createArgs = {
  title: "Go to the gym",
  notes: null,
  life_area: null,
  recurrence: "times_per_week",
  weekdays: null,
  times_per_week: 3,
  date_kind: "none",
  day: null,
  date: null,
  time: null,
};

describe("POST /api/assistant", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    mocks.usage.reset();
    mocks.getCurrentUser.mockReset().mockResolvedValue({ id: 7, name: "A", email: "a@example.com" });
    mocks.createTask.mockReset().mockResolvedValue({ id: 42 });
    mocks.listTasks.mockReset().mockResolvedValue([]);
    mocks.getDashboard.mockReset().mockResolvedValue({ items: [] });
    mocks.revalidatePath.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("OPENAI_API_KEY", "sk-test-key");
    vi.stubEnv("ASSISTANT_ENABLED", "");
    vi.stubEnv("ASSISTANT_ALLOWED_EMAILS", "A@Example.com, demo@example.com");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("rejects requests without a session and never calls OpenAI", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    expect((await post({ message: "hi" })).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 503 when the API key is not configured", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    expect((await post({ message: "hi" })).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([{}, { message: "" }, { message: 5 }, { message: "x".repeat(501) }, { message: "hi", history: "nope" }, { message: "hi", history: [{ role: "system", content: "x" }] }])(
    "rejects invalid input %j",
    async (body) => {
      expect((await post(body)).status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("creates a task for the signed-in user from natural language", async () => {
    fetchMock.mockResolvedValue(toolReply("create_task", createArgs));
    const res = await post({ message: "Go to the gym 3 times a week", userId: 99 });
    expect(res.status).toBe(200);
    const { reply } = await res.json();
    expect(reply).toMatchObject({ kind: "created", task: { id: 42, title: "Go to the gym", lifeArea: "Personal", detail: "3 times per week" } });
    // The user id comes from the session, never from the request.
    expect(mocks.createTask).toHaveBeenCalledWith(7, expect.objectContaining({ title: "Go to the gym", rule: { type: "times_per_week", timesPerWeek: 3 } }));
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/tasks");
  });

  it("creates a one-time task with a due date and a repeating weekday task", async () => {
    fetchMock.mockResolvedValueOnce(toolReply("create_task", { ...createArgs, title: "Report", recurrence: "none", times_per_week: null, date_kind: "due", day: "date", date: "2026-10-09", life_area: "Career" }));
    const one = await (await post({ message: "Report due Friday" })).json();
    expect(one.reply).toMatchObject({ kind: "created", task: { lifeArea: "Career" } });
    expect(mocks.createTask).toHaveBeenLastCalledWith(7, expect.objectContaining({ rule: { type: "none" }, schedule: { kind: "due", date: "2026-10-09" } }));

    fetchMock.mockResolvedValueOnce(toolReply("create_task", { ...createArgs, title: "Run", recurrence: "weekdays", weekdays: [1, 3], times_per_week: null }));
    const weekly = await (await post({ message: "Run every Monday and Wednesday" })).json();
    expect(weekly.reply).toMatchObject({ kind: "created", task: { detail: "Mon, Wed" } });
  });

  it("saves \"tomorrow at 18:00\" for the next day with the time in the notes", async () => {
    fetchMock.mockResolvedValueOnce(toolReply("create_task", { ...createArgs, title: "Fitnessstudio besuchen", recurrence: "none", times_per_week: null, date_kind: "scheduled", day: "tomorrow", time: "18:00" }));
    const res = await post({ message: "Erstelle eine Aufgabe für morgen um 18 Uhr: Fitnessstudio besuchen" });
    expect(res.status).toBe(200);
    // Mocked today is 2026-10-06.
    expect(mocks.createTask).toHaveBeenLastCalledWith(7, expect.objectContaining({ notes: "Time: 18:00", schedule: { kind: "scheduled", date: "2026-10-07" } }));
  });

  it("accepts a date the model sends with a time attached", async () => {
    fetchMock.mockResolvedValueOnce(toolReply("create_task", { ...createArgs, recurrence: "none", times_per_week: null, date_kind: "scheduled", day: "date", date: "2026-10-07T18:00" }));
    const res = await post({ message: "Gym am 7.10. um 18 Uhr" });
    expect(res.status).toBe(200);
    expect(mocks.createTask).toHaveBeenLastCalledWith(7, expect.objectContaining({ schedule: { kind: "scheduled", date: "2026-10-07" } }));
  });

  it("sends the model the date, the tools and no server secrets in the body", async () => {
    fetchMock.mockResolvedValue(textReply("ok"));
    await post({ message: "hello", history: [{ role: "user", content: "earlier" }] });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.openai.com/v1/chat/completions");
    expect(init.headers.Authorization).toBe("Bearer sk-test-key");
    const body = JSON.parse(init.body);
    expect(body.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(["create_task", "list_tasks"]);
    expect(body.messages[0].content).toContain("2026-10-06");
    expect(body.messages.at(-1)).toEqual({ role: "user", content: "hello" });
    expect(body.messages[1]).toEqual({ role: "user", content: "earlier" });
    expect(init.body).not.toContain("sk-test-key");
  });

  it("answers with the model's clarification question and saves nothing", async () => {
    fetchMock.mockResolvedValue(textReply("How many times per week?"));
    const { reply } = await (await post({ message: "gym 3 times" })).json();
    expect(reply).toEqual({ kind: "message", text: "How many times per week?" });
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("does not save a task the app's validation rejects", async () => {
    fetchMock.mockResolvedValue(toolReply("create_task", { ...createArgs, times_per_week: 12 }));
    const { reply } = await (await post({ message: "gym 12 times a week" })).json();
    expect(reply.kind).toBe("message");
    expect(reply.text).toContain("1 to 7");
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("does not save a task in a life area the user has switched off", async () => {
    fetchMock.mockResolvedValue(toolReply("create_task", { ...createArgs, life_area: "Finance" }));
    const { reply } = await (await post({ message: "budget 3 times a week" })).json();
    expect(reply.kind).toBe("message");
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("returns 500 save_failed when the database write fails", async () => {
    fetchMock.mockResolvedValue(toolReply("create_task", createArgs));
    mocks.createTask.mockRejectedValue(Object.assign(new Error("db down at 10.0.0.1"), { code: "ECONNREFUSED" }));
    const res = await post({ message: "gym 3 times a week" });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text).code).toBe("save_failed");
    expect(text).not.toContain("10.0.0.1");
  });

  it("lists tasks for the signed-in user only", async () => {
    mocks.listTasks.mockResolvedValue([
      { id: 1, title: "Open one", lifeArea: "Career", schedule: { kind: "none" }, rule: { type: "daily" }, completed: false },
      { id: 2, title: "Done one", lifeArea: "Fitness", schedule: { kind: "none" }, rule: { type: "none" }, completed: true },
    ]);
    fetchMock.mockResolvedValue(toolReply("list_tasks", { filter: "open" }));
    const { reply } = await (await post({ message: "show my open tasks" })).json();
    expect(reply).toMatchObject({ kind: "tasks", filter: "open", total: 1, tasks: [{ id: 1, title: "Open one", detail: "Every day" }] });
    expect(mocks.listTasks).toHaveBeenCalledWith(7, "2026-10-06", "Monday");
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("lists today's tasks from the dashboard and caps long lists", async () => {
    mocks.getDashboard.mockResolvedValue({
      items: Array.from({ length: 20 }, (_, i) => ({ id: i, title: `T${i}`, lifeArea: "Career", rule: { type: "none" }, scheduledDate: "2026-10-06", dueDate: null, done: false })),
    });
    fetchMock.mockResolvedValue(toolReply("list_tasks", { filter: "today" }));
    const { reply } = await (await post({ message: "what is on today" })).json();
    expect(reply.total).toBe(20);
    expect(reply.tasks).toHaveLength(15);
    expect(mocks.getDashboard).toHaveBeenCalledWith(7, "2026-10-06", "Europe/Berlin", "Monday");
  });

  it("lists only today's open tasks for today_open, never tasks planned for tomorrow", async () => {
    const item = (id: number, title: string, rule: object, scheduledDate: string | null, done = false) => ({ id, title, lifeArea: "Career", rule, scheduledDate, dueDate: null, done });
    mocks.getDashboard.mockResolvedValue({
      items: [
        item(1, "Daily", { type: "daily" }, null),
        item(2, "Today one-time", { type: "none" }, "2026-10-06"),
        item(3, "Already done", { type: "none" }, "2026-10-06", true),
        item(4, "Tomorrow", { type: "none" }, "2026-10-07"),
      ],
    });
    fetchMock.mockResolvedValue(toolReply("list_tasks", { filter: "today_open" }));
    const { reply } = await (await post({ message: "Welche offenen Aufgaben habe ich für heute?" })).json();
    expect(reply).toMatchObject({ filter: "today_open", total: 2 });
    expect(reply.tasks.map((t: { title: string }) => t.title)).toEqual(["Daily", "Today one-time"]);
    expect(mocks.listTasks).not.toHaveBeenCalled();
  });

  it("falls back to a helpful message for an unknown or malformed tool call", async () => {
    fetchMock.mockResolvedValue(toolReply("drop_database", {}));
    const { reply } = await (await post({ message: "do something" })).json();
    expect(reply.kind).toBe("message");
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("limits each user to 20 messages per hour", async () => {
    fetchMock.mockImplementation(async () => textReply("ok"));
    for (let i = 0; i < 20; i++) expect((await post({ message: "hi" })).status).toBe(200);
    const res = await post({ message: "hi" });
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe("rate_limited");
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(20);
  });

  it("limits everyone together to 50 messages per day", async () => {
    fetchMock.mockImplementation(async () => textReply("ok"));
    mocks.getCurrentUser.mockImplementation(async () => ({ id: Math.floor(Math.random() * 1e9), name: "A", email: "demo@example.com" }));
    for (let i = 0; i < 50; i++) expect((await post({ message: "hi" })).status).toBe(200);
    const res = await post({ message: "hi" });
    expect(res.status).toBe(429);
    expect((await res.json()).message).toMatch(/daily limit/);
    expect(fetchMock).toHaveBeenCalledTimes(50);
  });

  it("refuses the request and never calls OpenAI when the usage counter fails", async () => {
    mocks.usage.failWith = Object.assign(new Error("connection lost"), { code: "ECONNRESET" });
    const res = await post({ message: "hi" });
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("assistant_unavailable");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not use up quota on invalid input", async () => {
    expect((await post({ message: "" })).status).toBe(400);
    expect(mocks.usage.counts.size).toBe(0);
  });

  it("is switched off by ASSISTANT_ENABLED=false", async () => {
    vi.stubEnv("ASSISTANT_ENABLED", "false");
    const res = await post({ message: "hi" });
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("assistant_disabled");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.usage.counts.size).toBe(0);
  });

  it("refuses accounts that are not on the allowlist, and everyone when it is empty", async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: 8, name: "X", email: "stranger@example.com" });
    const res = await post({ message: "hi" });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("not_allowed");

    vi.stubEnv("ASSISTANT_ALLOWED_EMAILS", "");
    mocks.getCurrentUser.mockResolvedValue({ id: 7, name: "A", email: "a@example.com" });
    expect((await post({ message: "hi" })).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.usage.counts.size).toBe(0);
  });

  it.each([
    [401, 503, "not_configured"],
    [429, 503, "busy"],
    [500, 502, "assistant_unavailable"],
  ])("maps an OpenAI %i answer to %i %s without leaking details", async (upstream, status, code) => {
    fetchMock.mockResolvedValue(new Response("secret detail sk-test-key", { status: upstream }));
    const res = await post({ message: "hi" });
    expect(res.status).toBe(status);
    const text = await res.text();
    expect(JSON.parse(text).code).toBe(code);
    expect(text).not.toContain("secret detail");
    expect(text).not.toContain("sk-test-key");
  });

  it("maps network errors and unexpected shapes to 502", async () => {
    fetchMock.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    expect((await post({ message: "hi" })).status).toBe(502);
    fetchMock.mockResolvedValueOnce(Response.json({ hello: "world" }));
    expect((await post({ message: "hi" })).status).toBe(502);
  });
});
