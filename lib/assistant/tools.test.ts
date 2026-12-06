import { describe, expect, it } from "vitest";
import { describeTask, parseToolCall, resolveDay } from "./tools";

// 2026-10-06 is a Tuesday.
const TODAY = "2026-10-06";

const base = {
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

describe("resolveDay", () => {
  it("resolves relative days from today", () => {
    expect(resolveDay("today", null, TODAY)).toBe("2026-10-06");
    expect(resolveDay("tomorrow", null, TODAY)).toBe("2026-10-07");
    expect(resolveDay("day_after_tomorrow", null, TODAY)).toBe("2026-10-08");
    expect(resolveDay("next_monday", null, TODAY)).toBe("2026-10-12");
    expect(resolveDay("next_wednesday", null, TODAY)).toBe("2026-10-07");
    // Same weekday as today means a week ahead, never today.
    expect(resolveDay("next_tuesday", null, TODAY)).toBe("2026-10-13");
    expect(resolveDay("next_sunday", null, TODAY)).toBe("2026-10-11");
  });

  it("crosses month and year ends", () => {
    expect(resolveDay("tomorrow", null, "2026-12-31")).toBe("2027-01-01");
    expect(resolveDay("next_monday", null, "2026-12-31")).toBe("2027-01-04");
  });

  it("keeps only the day of an explicit date, even if the model adds a time", () => {
    expect(resolveDay("date", "2026-12-07", TODAY)).toBe("2026-12-07");
    expect(resolveDay("date", "2026-12-07T18:00", TODAY)).toBe("2026-12-07");
    expect(resolveDay("date", "07.12.2026", TODAY)).toBeNull();
    expect(resolveDay(null, null, TODAY)).toBeNull();
  });
});

describe("parseToolCall create_task", () => {
  it("resolves \"tomorrow at 18:00\" to the next day and keeps the time in the notes", () => {
    const call = parseToolCall(
      "create_task",
      JSON.stringify({ ...base, title: "Fitnessstudio besuchen", recurrence: "none", times_per_week: null, date_kind: "scheduled", day: "tomorrow", time: "18:00" }),
      TODAY,
    );
    expect(call).toMatchObject({ input: { dateKind: "scheduled", date: "2026-10-07", notes: "Time: 18:00" } });
  });

  it("combines a time with the user's notes and rejects a bad time", () => {
    const withNotes = parseToolCall("create_task", JSON.stringify({ ...base, recurrence: "none", notes: "Bring towel", time: "9:05" }), TODAY);
    expect(withNotes).toMatchObject({ input: { notes: "Time: 09:05 - Bring towel" } });
    const bad = parseToolCall("create_task", JSON.stringify({ ...base, recurrence: "none", time: "25:99" }), TODAY);
    expect(bad).toMatchObject({ input: { notes: "" } });
  });

  it("maps a weekly task to the task form's input", () => {
    const call = parseToolCall("create_task", JSON.stringify(base), TODAY);
    expect(call).toMatchObject({
      name: "create_task",
      lifeArea: null,
      input: { title: "Go to the gym", recurrence: "times_per_week", timesPerWeek: "3", dateKind: "none", date: null, notes: "" },
    });
  });

  it("maps weekdays to strings", () => {
    const call = parseToolCall("create_task", JSON.stringify({ ...base, recurrence: "weekdays", weekdays: [1, 3], times_per_week: null }), TODAY);
    expect(call).toMatchObject({ input: { recurrence: "weekdays", weekdays: ["1", "3"], timesPerWeek: null } });
  });

  it("keeps a one-time task's date and ignores dates on recurring tasks", () => {
    const one = parseToolCall("create_task", JSON.stringify({ ...base, recurrence: "none", times_per_week: null, date_kind: "due", day: "date", date: "2026-12-12" }), TODAY);
    expect(one).toMatchObject({ input: { dateKind: "due", date: "2026-12-12" } });
    const recurring = parseToolCall("create_task", JSON.stringify({ ...base, date_kind: "scheduled", date: "2026-12-12" }), TODAY);
    expect(recurring).toMatchObject({ input: { dateKind: "none", date: null } });
  });
});

describe("parseToolCall other cases", () => {
  it("parses a known filter", () => {
    expect(parseToolCall("list_tasks", '{"filter":"today"}', TODAY)).toEqual({ name: "list_tasks", filter: "today" });
    expect(parseToolCall("list_tasks", '{"filter":"today_open"}', TODAY)).toEqual({ name: "list_tasks", filter: "today_open" });
  });
  it.each([
    ["list_tasks", '{"filter":"everything"}'],
    ["list_tasks", "not json"],
    ["create_task", "[]"],
    ["delete_everything", "{}"],
  ])("marks %s %s as invalid", (name, args) => {
    expect(parseToolCall(name, args, TODAY)).toEqual({ name: "invalid" });
  });
});

describe("describeTask", () => {
  it("describes recurrence and dates", () => {
    expect(describeTask({ type: "daily" }, { kind: "none" })).toBe("Every day");
    expect(describeTask({ type: "weekdays", weekdays: [1, 3] }, { kind: "none" })).toBe("Mon, Wed");
    expect(describeTask({ type: "none" }, { kind: "none" })).toBe("No date");
    expect(describeTask({ type: "none" }, { kind: "due", date: "2026-12-12" })).toMatch(/^Due /);
    expect(describeTask({ type: "none" }, { kind: "scheduled", date: "2026-12-12" })).toMatch(/^Scheduled /);
  });
});
