// Publishing live updates through Upstash Realtime (src/realtime-channels.ts says what the
// channels mean). The web app serves the stream itself at /api/realtime with realtimeHandler.
import { handle, Realtime } from "@upstash/realtime";
import { Redis } from "@upstash/redis";
import * as z from "zod";

import {
  boardChannel,
  CHANGED_EVENT,
  HINT_EVENT,
  type LiveHint,
  namespaceOf,
  peopleChannel,
  personChannel,
} from "./realtime-channels";

/** A light hint (realtime-channels.ts LiveHint), checked loosely: each kind's reader checks it. */
const hintV = z.custom<LiveHint>(
  (value) => typeof value === "object" && value !== null && "kind" in value,
);

export const realtimeSchema = {
  factory: { changed: z.object({ origin: z.string().nullable() }), hint: hintV },
};

/** How long a publish may take before the write's answer stops waiting for it. */
const PUBLISH_TIMEOUT_MS = 1500;

function createRealtime(url: string, token: string) {
  return new Realtime({
    schema: realtimeSchema,
    redis: new Redis({ url, token }),
    // A stream lives up to 5 minutes, then the browser opens the next one and catches up on what
    // it missed from the channel's history.
    maxDurationSecs: 300,
    history: { maxLength: 100, expireAfterSecs: 60 * 60 },
  });
}

type RealtimeClient = ReturnType<typeof createRealtime>;
let instance: RealtimeClient | null | undefined;

/** The Realtime client, or null when Redis is not configured (then nothing is published). */
export function realtime(): RealtimeClient | null {
  if (instance === undefined) {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    instance = url && token ? createRealtime(url, token) : null;
  }
  return instance;
}

/** This deployment's channel namespace: the host of SITE_URL. */
export function realtimeNamespace(): string {
  return namespaceOf(process.env.SITE_URL);
}

/** The live update channel of one board (ctx.changed(boardTopic(board.key))). */
export function boardTopic(boardKey: string): string {
  return boardChannel(realtimeNamespace(), boardKey);
}

/** The live update channel for people, invitations, tokens, boards and chats. */
export function peopleTopic(): string {
  return peopleChannel(realtimeNamespace());
}

/** One person's own live update channel (realtime-channels.ts personChannel). */
export function personTopic(handle: string): string {
  return personChannel(realtimeNamespace(), handle);
}

/** Publishes a light hint on one channel (realtime-channels.ts LiveHint). Never throws. */
export async function publishHint(channel: string, hint: LiveHint): Promise<void> {
  const client = realtime();
  if (!client) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PUBLISH_TIMEOUT_MS);
  });
  try {
    await Promise.race([client.channel(channel).emit(HINT_EVENT, hint), timeout]);
  } catch (error) {
    console.error("realtime.hint failed", error);
  } finally {
    clearTimeout(timer);
  }
}

/** Tells every tab on these channels that something changed. Never throws. */
export async function publishChanges(channels: string[], origin: string | null): Promise<void> {
  const client = realtime();
  if (!client || channels.length === 0) return;
  const send = Promise.all(
    channels.map((channel) => client.channel(channel).emit(CHANGED_EVENT, { origin })),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PUBLISH_TIMEOUT_MS);
  });
  try {
    await Promise.race([send, timeout]);
  } catch (error) {
    console.error("realtime.publish failed", error);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The stream handler for GET /api/realtime. authorize answers a Response to refuse the request
 * (401, 403) or nothing to let it stream.
 */
export function realtimeHandler(
  authorize: (request: Request, channels: string[]) => Promise<Response | void>,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const client = realtime();
    if (!client) {
      return Response.json({ error: "Live updates are not configured." }, { status: 503 });
    }
    const response = await handle({
      realtime: client,
      middleware: ({ request: req, channels }) => authorize(req, channels),
    })(request);
    return response ?? new Response(null, { status: 204 });
  };
}
