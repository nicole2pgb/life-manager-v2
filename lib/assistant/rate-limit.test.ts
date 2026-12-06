import { beforeEach, describe, expect, it, vi } from "vitest";

const usage = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof import("./fake-usage").createFakeUsage> }));

vi.mock("server-only", () => ({}));
vi.mock("@/db/assistant-usage", async () => {
  const { createFakeUsage } = await import("./fake-usage");
  usage.current = createFakeUsage();
  return { countUsage: (limits: never) => usage.current.countUsage(limits), deleteOldUsage: async () => {} };
});

import { checkRateLimit, GLOBAL_LIMIT, USER_LIMIT, usageWindows } from "./rate-limit";

const NOW = new Date("2026-12-06T14:03:20.000Z");

describe("usageWindows", () => {
  it("names UTC hour and day buckets and the seconds until they end", () => {
    const w = usageWindows(7, NOW);
    expect(w.user).toEqual({ scope: "user:7", bucket: "h2026-12-06T14", limit: 20 });
    expect(w.global).toEqual({ scope: "global", bucket: "d2026-12-06", limit: 50 });
    expect(w.secondsToNextHour).toBe(56 * 60 + 40);
    expect(w.secondsToNextDay).toBe(9 * 3600 + 56 * 60 + 40);
  });

  it("starts a new bucket every hour and every day", () => {
    expect(usageWindows(7, new Date("2026-12-06T15:00:00Z")).user.bucket).toBe("h2026-12-06T15");
    expect(usageWindows(7, new Date("2026-12-07T00:00:00Z")).global.bucket).toBe("d2026-12-07");
  });
});

describe("checkRateLimit", () => {
  beforeEach(() => {
    usage.current.reset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("allows 20 messages per hour and blocks the 21st", async () => {
    for (let i = 0; i < USER_LIMIT; i++) expect((await checkRateLimit(1, NOW)).ok).toBe(true);
    const blocked = await checkRateLimit(1, NOW);
    expect(blocked).toMatchObject({ ok: false, reason: "user" });
    if (!blocked.ok && blocked.reason === "user") expect(blocked.retryAfterSeconds).toBe(56 * 60 + 40);
  });

  it("counts every user separately and starts over in the next hour", async () => {
    for (let i = 0; i < USER_LIMIT; i++) await checkRateLimit(1, NOW);
    expect((await checkRateLimit(2, NOW)).ok).toBe(true);
    expect((await checkRateLimit(1, new Date("2026-12-06T15:00:00Z"))).ok).toBe(true);
  });

  it("stops everyone at 50 per day and resets the next day", async () => {
    for (let i = 0; i < GLOBAL_LIMIT; i++) expect((await checkRateLimit(100 + i, NOW)).ok).toBe(true);
    const blocked = await checkRateLimit(999, NOW);
    expect(blocked).toMatchObject({ ok: false, reason: "global" });
    expect((await checkRateLimit(999, new Date("2026-12-07T00:00:00Z"))).ok).toBe(true);
  });

  it("a user who hit their own limit does not use up the global budget", async () => {
    for (let i = 0; i < USER_LIMIT; i++) await checkRateLimit(1, NOW);
    const before = usage.current.counts.get("global|d2026-12-06");
    await checkRateLimit(1, NOW);
    expect(usage.current.counts.get("global|d2026-12-06")).toBe(before);
  });

  it("fails closed when the database is unavailable", async () => {
    usage.current.failWith = new Error("down");
    expect(await checkRateLimit(1, NOW)).toEqual({ ok: false, reason: "unavailable" });
  });
});
