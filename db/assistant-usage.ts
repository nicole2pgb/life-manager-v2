import "server-only";

import { and, eq, lt, sql } from "drizzle-orm";
import { getDb } from "./index";
import { assistantUsage } from "./schema";

export type UsageLimit = { scope: string; bucket: string; limit: number };

// Counts one assistant message against every limit, atomically, and says which
// limit (if any) is exceeded. Runs in one transaction: the upsert takes the
// row's lock, so the count read right after it is exactly this request's
// count, and concurrent requests (also from other serverless instances) are
// serialized per counter. Limits are checked in the given order and checking
// stops at the first exceeded one, so a blocked user does not use up the
// global budget. Blocked attempts still raise their own counter, which is
// harmless. Any database error propagates: the caller must then refuse the
// request (fail closed).
export async function countUsage(limits: readonly UsageLimit[]): Promise<{ exceeded: UsageLimit | null }> {
  return getDb().transaction(async (tx) => {
    for (const limit of limits) {
      await tx
        .insert(assistantUsage)
        .values({ scope: limit.scope, bucket: limit.bucket, count: 1 })
        .onDuplicateKeyUpdate({ set: { count: sql`${assistantUsage.count} + 1` } });
      const [row] = await tx
        .select({ count: assistantUsage.count })
        .from(assistantUsage)
        .where(and(eq(assistantUsage.scope, limit.scope), eq(assistantUsage.bucket, limit.bucket)));
      if (!row || row.count > limit.limit) return { exceeded: limit };
    }
    return { exceeded: null };
  });
}

// Housekeeping: counters older than `days` are of no use. Best effort.
export async function deleteOldUsage(days = 3): Promise<void> {
  await getDb()
    .delete(assistantUsage)
    .where(lt(assistantUsage.updatedAt, sql`DATE_SUB(NOW(), INTERVAL ${days} DAY)`));
}
