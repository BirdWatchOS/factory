// The Server-Timing header on /api/v1 and /api/rpc answers: how long the server took, so the speed
// standards in docs/plans/board/12-completeness.md can be measured from outside.

/**
 * One `app` entry: the milliseconds since `startedAt` (from `performance.now()`) and what was
 * served, for example `app;dur=12.3;desc="board.thread"`. The description keeps printable ASCII
 * only, so it is always a valid header value.
 */
export function serverTiming(startedAt: number, desc: string): string {
  const ms = Math.max(0, performance.now() - startedAt).toFixed(1);
  const safe = desc.replace(/[^\x20-\x7e]|["\\]/g, "_").slice(0, 200);
  return `app;dur=${ms};desc="${safe}"`;
}
