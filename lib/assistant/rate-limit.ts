import "server-only";

import { countUsage, deleteOldUsage } from "@/db/assistant-usage";

// Database-backed limits for the assistant, so they hold across all
// serverless instances and restarts:
//   - USER_LIMIT messages per user per hour,
//   - GLOBAL_LIMIT messages per day for everyone together (the cost cap).
// Fixed windows (UTC hour / UTC day). Fails closed: if the counters cannot be
// read or written, the request is refused and OpenAI is never called.

export const USER_LIMIT = 20;
export const GLOBAL_LIMIT = 50;

export type RateLimitResult =
  | { ok: true }
  | { ok: false; reason: "user" | "global"; retryAfterSeconds: number }
  | { ok: false; reason: "unavailable" };

export function usageWindows(userId: number, now: Date) {
  const iso = now.toISOString(); // 2026-12-06T14:03:00.000Z
  const hourEnd = Math.floor(now.getTime() / 3_600_000 + 1) * 3_600_000;
  const dayEnd = Math.floor(now.getTime() / 86_400_000 + 1) * 86_400_000;
  return {
    user: { scope: `user:${userId}`, bucket: `h${iso.slice(0, 13)}`, limit: USER_LIMIT },
    global: { scope: "global", bucket: `d${iso.slice(0, 10)}`, limit: GLOBAL_LIMIT },
    secondsToNextHour: Math.max(1, Math.ceil((hourEnd - now.getTime()) / 1000)),
    secondsToNextDay: Math.max(1, Math.ceil((dayEnd - now.getTime()) / 1000)),
  };
}

export async function checkRateLimit(userId: number, now: Date = new Date()): Promise<RateLimitResult> {
  const windows = usageWindows(userId, now);
  try {
    const { exceeded } = await countUsage([windows.user, windows.global]);
    if (exceeded) {
      return exceeded.scope === "global"
        ? { ok: false, reason: "global", retryAfterSeconds: windows.secondsToNextDay }
        : { ok: false, reason: "user", retryAfterSeconds: windows.secondsToNextHour };
    }
  } catch (error) {
    console.error("assistant: usage counter failed", (error as { code?: string }).code ?? (error as Error).name);
    return { ok: false, reason: "unavailable" };
  }
  // Occasional cleanup of old counters; never blocks or fails the request.
  if (Math.random() < 0.02) void deleteOldUsage().catch(() => {});
  return { ok: true };
}
