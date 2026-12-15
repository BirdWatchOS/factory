import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

// Shared by the scheduled job routes (minute.ts, daily.ts). Vercel calls each on its schedule
// (vercel.json) with Authorization: Bearer <CRON_SECRET>; any other caller is refused. Files
// whose name starts with "-" are not routes.

function noStore(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** Equal strings, compared in constant time: their SHA-256 digests, byte by byte. */
function sameSecret(a: string, b: string): boolean {
  const x = sha256(utf8ToBytes(a));
  const y = sha256(utf8ToBytes(b));
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

/** Runs a job for Vercel's scheduler: 401 unless CRON_SECRET is set and sent, 500 when it fails. */
export async function runScheduledJob(
  request: Request,
  name: string,
  job: () => Promise<void>,
): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  const sent = request.headers.get("authorization") ?? "";
  if (!secret || !sameSecret(sent, `Bearer ${secret}`)) {
    return noStore({ error: { code: "unauthorized", message: "Not allowed." } }, 401);
  }
  try {
    await job();
    return noStore({ ok: true }, 200);
  } catch (error) {
    console.error(`scheduled job ${name} failed`, error);
    return noStore({ error: { code: "internal", message: "The job failed." } }, 500);
  }
}
