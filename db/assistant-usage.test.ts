import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// Real MySQL (migrated schema); only runs when TEST_DATABASE_URL is set.
// Uses its own scopes and deletes them afterwards.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("assistant usage counters", () => {
  let usage: typeof import("./assistant-usage");
  let db: ReturnType<typeof import("./index")["getDb"]>;
  let schema: (typeof import("./index"))["schema"];
  const tag = `t${Date.now()}`.slice(0, 20);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const index = await import("./index");
    db = index.getDb();
    schema = index.schema;
    usage = await import("./assistant-usage");
  });

  afterAll(async () => {
    const { like } = await import("drizzle-orm");
    await db.delete(schema.assistantUsage).where(like(schema.assistantUsage.scope, `${tag}%`));
  });

  it("counts up and reports the first exceeded limit", async () => {
    const user = { scope: `${tag}-u`, bucket: "h1", limit: 2 };
    const global = { scope: `${tag}-g`, bucket: "d1", limit: 5 };
    expect((await usage.countUsage([user, global])).exceeded).toBeNull();
    expect((await usage.countUsage([user, global])).exceeded).toBeNull();
    expect((await usage.countUsage([user, global])).exceeded).toEqual(user);
    // The blocked user attempt did not touch the global counter.
    const [row] = await db.select().from(schema.assistantUsage).where((await import("drizzle-orm")).eq(schema.assistantUsage.scope, global.scope));
    expect(row.count).toBe(2);
  });

  it("does not lose counts under concurrent requests", async () => {
    const limit = { scope: `${tag}-c`, bucket: "h1", limit: 10 };
    const results = await Promise.all(Array.from({ length: 15 }, () => usage.countUsage([limit])));
    expect(results.filter((r) => r.exceeded === null)).toHaveLength(10);
    expect(results.filter((r) => r.exceeded !== null)).toHaveLength(5);
  });
});
