// Up in an empty composer edits your newest message there. A thread's query, or an earlier
// "your threads here" query, may already hold it; otherwise one small query finds it (your last
// 20 threads in the channel, or the thread). A channel's timeline pages are not in TanStack's
// cache (Convex's usePaginatedQuery keeps them), so they are not searched here.
import { convexQuery } from "@convex-dev/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { type FunctionReference, getFunctionName } from "convex/server";

import { isPendingId } from "~/data/optimistic";
import { q } from "~/data/queries";
import { api } from "~/lib/api";

import type { ComposerTarget } from "./drafts-store";

interface Candidate {
  id: string;
  createdAt: number;
  deleted: boolean;
  author: { actor: string };
}

/** Keeps the newest stored, undeleted message by `actor` among those it is shown. */
function newestBy(actor: string) {
  let best: Candidate | null = null;
  return {
    consider(message: Candidate | null | undefined): void {
      if (!message || message.deleted || isPendingId(message.id)) return;
      if (message.author.actor !== actor) return;
      if (!best || message.createdAt > best.createdAt) best = message;
    },
    found: (): boolean => best !== null,
    id: (): string | null => best?.id ?? null,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function functionName(ref: unknown): string | null {
  try {
    return getFunctionName(ref as FunctionReference<"query">);
  } catch {
    return null;
  }
}

/** Your newest message for the target among the queries already in the cache, or null. */
export function lastOwnMessageInCache(
  queryClient: QueryClient,
  target: ComposerTarget,
  actor: string,
): string | null {
  const newest = newestBy(actor);
  for (const query of queryClient.getQueryCache().findAll({ queryKey: ["convexQuery"] })) {
    const [, ref, rawArgs] = query.queryKey as [string, unknown, unknown];
    const args = asRecord(rawArgs);
    const data = asRecord(query.state.data);
    if (!args || !data || args.board !== target.board) continue;
    const name = functionName(ref);
    if ("root" in target) {
      if (name !== "board:thread" || String(args.id) !== String(target.root)) continue;
      for (const reply of (data.replies as Candidate[] | undefined) ?? []) newest.consider(reply);
      if (!newest.found()) newest.consider(data.root as Candidate | undefined);
    } else if (name === "board:threads" && args.channel === target.channel) {
      const threads = (data.threads as Array<{ root: Candidate }> | undefined) ?? [];
      for (const thread of threads) newest.consider(thread.root);
    }
  }
  return newest.id();
}

/** Asks the server when the cache has nothing: your last threads here, or the thread. */
export async function fetchLastOwnMessage(
  queryClient: QueryClient,
  target: ComposerTarget,
  actor: string,
): Promise<string | null> {
  const newest = newestBy(actor);
  if ("root" in target) {
    const thread = await queryClient.fetchQuery(q.thread(target.board, target.root));
    if (!thread) return null;
    for (const reply of thread.replies) newest.consider(reply);
    if (!newest.found()) newest.consider(thread.root);
  } else {
    const result = await queryClient.fetchQuery(
      convexQuery(api.board.threads, {
        board: target.board,
        channel: target.channel,
        by: actor,
        limit: 20,
      }),
    );
    for (const thread of result.threads) newest.consider(thread.root);
  }
  return newest.id();
}
