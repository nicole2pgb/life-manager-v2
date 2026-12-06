import type { UsageLimit } from "@/db/assistant-usage";

// Test helper: an in-memory stand-in for db/assistant-usage with the same
// contract (count each limit in order, stop at the first exceeded one).
export function createFakeUsage() {
  const counts = new Map<string, number>();
  return {
    counts,
    failWith: null as Error | null,
    reset() {
      counts.clear();
      this.failWith = null;
    },
    async countUsage(limits: readonly UsageLimit[]): Promise<{ exceeded: UsageLimit | null }> {
      if (this.failWith) throw this.failWith;
      for (const limit of limits) {
        const key = `${limit.scope}|${limit.bucket}`;
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        if (next > limit.limit) return { exceeded: limit };
      }
      return { exceeded: null };
    },
  };
}
