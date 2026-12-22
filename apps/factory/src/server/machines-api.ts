import { api } from "@birdwatch/factory-backend/api";
import { identityFromHeaders } from "@birdwatch/factory-backend/auth";
import {
  type Identity,
  type ResultOf,
  runMutation,
  runQuery,
} from "@birdwatch/factory-backend/functions";
import { isBoardError } from "@birdwatch/factory-backend/lib/errors";
import { requestInfo } from "@birdwatch/factory-backend/lib/request";

import { isCrossSite } from "~/harness/chat-request";
import type {
  MachineApiErrorBody,
  MachineApiErrorCode,
  MachineView,
  MachinesResponse,
  OkResponse,
  SignInStartResponse,
  SignInStateResponse,
  StartMachineResponse,
} from "~/harness/machine-api-types";
import {
  MACHINE_NAME_HINT,
  type MachineRoute,
  matchMachineRoute,
  offlineView,
  parseMachineName,
  parseNewMachine,
  parseSignInCode,
  toMachineView,
  toSignInStateResponse,
} from "~/harness/machine-request";
import { type BringUpResult, bringUp } from "~/harness/machines/bring-up";
import { missingMachineConfig } from "~/harness/machines/config";
import { machineProvider } from "~/harness/machines/index";
import { type MachineLiveView, liveView } from "~/harness/machines/live-view";
import {
  type MachineFacts,
  cancelSignIn,
  currentSignInId,
  deleteMachineKeys,
  ensureRunnerFiles,
  machineFacts,
  putSignInCode,
  releaseFence,
  signInState,
  startSignIn,
  takeFence,
} from "~/harness/machines/machine-redis";
import { MachineProviderError } from "~/harness/machines/provider";

// The machines API behind Settings → Machines and the /chat pickers (D131, D136, D138). Postgres
// keeps each machine's record and checks who may see it (packages/backend/src/machines.ts), called
// as the signed-in person: a machine's owner and people with role owner; everyone else gets
// not_found. The machine provider (Google Cloud) reports and changes the machine's power state;
// the machine's signed Redis keys carry its supervisor's heartbeat, the stop fence, the sign-in and
// the subscription login status (src/harness/machines/). Request and response shapes:
// src/harness/machine-api-types.ts.

type Me = NonNullable<ResultOf<typeof api.board.me>>;
type Machine = NonNullable<ResultOf<typeof api.machines.get>>;
type Host = NonNullable<ResultOf<typeof api.machines.forHost>>;

/** The largest request body read, in characters: a name, an owner or a sign-in code. */
const BODY_MAX = 4_096;
/** Who holds the stop fence while the Stop or Delete button stops the machine. */
const WEB_HOLDER = "web";
/**
 * How long one press of Start keeps taking bring-up steps while the machine provider works on the
 * boot rewrite or the start, so a start it fails a few seconds after accepting it is reported.
 */
const START_WAIT_MS = 20_000;
/** The wait between those steps. */
const START_STEP_MS = 2_000;

const OK: OkResponse = { ok: true };
const NOT_SET_UP = "Machines are not set up on this server.";
const UNREADABLE = "The machine's state could not be read. Try again.";

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function problem(status: number, code: MachineApiErrorCode, message: string): Response {
  const body: MachineApiErrorBody = { error: { code, message } };
  return json(body, status);
}

function notFound(): Response {
  return problem(404, "not_found", "No such machine.");
}

function notSetUp(): Response {
  return problem(409, "not_set_up", NOT_SET_UP);
}

function busy(message: string): Response {
  return problem(409, "busy", message);
}

/** Logs an error's message only: no stack, no request data. */
function logError(where: string, error: unknown): void {
  console.error(
    `machines api, ${where}: ${error instanceof Error ? error.message : String(error)}`,
  );
}

/**
 * Logs that something failed, without the error's text: for the sign-in code, which the Redis
 * client would put in its error message with the command it sent.
 */
function logQuietly(where: string): void {
  console.error(`machines api, ${where}: failed (details left out: they may hold the code).`);
}

/** The JSON body, or undefined when it is too large or not JSON. Never logged. */
async function readJson(request: Request): Promise<unknown> {
  const raw = await request.text();
  if (raw.length > BODY_MAX) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function machinesSetUp(): boolean {
  return missingMachineConfig().length === 0;
}

function refOf(host: Host): { instance: string; zone: string } {
  return { instance: host.instance, zone: host.zone };
}

/** Chat turns run on the machine: its supervisor's verified heartbeat lists runners. */
function runnersRun(facts: MachineFacts): boolean {
  return (facts.beat?.runners.length ?? 0) > 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The live machine with this ID, when the caller may see it (its owner or a person with role
 * owner), with what server code needs to reach it; null otherwise, and for a deleted machine.
 */
async function target(
  identity: Identity,
  machineId: string,
): Promise<{ machine: Machine; host: Host } | null> {
  const machine = await runQuery(api.machines.get, { machineId }, { identity });
  if (!machine || machine.deletedAt !== null) return null;
  const host = await runQuery(api.machines.forHost, { machineId });
  if (!host || host.deletedAt !== null) return null;
  return { machine, host };
}

/**
 * Removes a new machine's bootstrap from its boot metadata as soon as its supervisor's signed
 * heartbeat comes (bring-up does it), while Settings shows the machine, instead of at its first
 * chat turn. Only for a running machine whose supervisor answers, so it never starts one.
 */
async function enrollWhenReady(host: Host, live: MachineLiveView): Promise<void> {
  if (host.enrolledAt !== null || live.power !== "running") return;
  if (live.supervisor === null || live.stopping) return;
  try {
    const result = await bringUp(host, crypto.randomUUID());
    if (result.lastError) logError("enroll", result.lastError);
  } catch (error) {
    logError("enroll", error);
  }
}

/** A machine's live state. One that cannot be read shows why, so it never breaks the list. */
async function readLive(host: Host | undefined, viewer: string): Promise<MachineLiveView> {
  if (!host) return offlineView(UNREADABLE);
  let live: MachineLiveView;
  try {
    live = await liveView(host, { includeLogin: host.owner === viewer });
  } catch (error) {
    logError("machine state", error);
    return offlineView(UNREADABLE);
  }
  await enrollWhenReady(host, live);
  return live;
}

async function list(identity: Identity, me: Me): Promise<Response> {
  const setUp = machinesSetUp();
  const machines = await runQuery(api.machines.list, {}, { identity });
  const hosts = new Map<string, Host>();
  if (setUp && machines.length > 0) {
    for (const host of await runQuery(api.machines.live, {})) hosts.set(host.machineId, host);
  }
  const views = await Promise.all(
    machines.map(async (machine) => {
      const live = setUp
        ? await readLive(hosts.get(machine.machineId), me.principal)
        : offlineView(NOT_SET_UP);
      return toMachineView(machine, live, me.principal);
    }),
  );
  const body: MachinesResponse = {
    setUp,
    canAdd: me.role === "owner",
    machines: views,
  };
  return json(body);
}

/**
 * Adds a machine: its record (the backend checks the caller has role owner and the owner has no
 * live machine), then the first bring-up step, which asks the machine provider to create it.
 * Answers the new machine's MachineView.
 */
async function create(request: Request, identity: Identity, me: Me): Promise<Response> {
  if (!machinesSetUp()) return notSetUp();
  const input = parseNewMachine(await readJson(request));
  if (!input) return problem(400, "invalid", MACHINE_NAME_HINT);
  const machineId = await runMutation(api.machines.create, input, {
    identity,
    request: requestInfo(request.headers),
  });
  const found = await target(identity, machineId);
  if (!found) throw new Error("The new machine could not be read back.");
  // The record stays when this fails: Start runs the bring-up again, which creates the machine.
  let lastError: string | null;
  try {
    lastError = (await bringUp(found.host, crypto.randomUUID())).lastError;
  } catch (error) {
    logError("create machine", error);
    lastError = "The machine could not be created yet. Press Start to try again.";
  }
  const live = await readLive(found.host, me.principal);
  const view: MachineView = toMachineView(
    found.machine,
    lastError ? { ...live, detail: lastError } : live,
    me.principal,
  );
  return json(view);
}

/**
 * Starts the machine: bring-up steps, for at most START_WAIT_MS, until the machine provider was
 * asked to start it (or create it) and has finished or failed that call. A stopped machine with an
 * old boot script gets it rewritten first. The answer's lastError holds the machine provider's
 * refusal or failure, which Settings shows; without one, the machine keeps starting on its own.
 */
async function start(host: Host): Promise<Response> {
  if (!machinesSetUp()) return notSetUp();
  const deadline = Date.now() + START_WAIT_MS;
  let result = await bringUp(host, crypto.randomUUID());
  while (startGoesOn(result) && Date.now() + START_STEP_MS < deadline) {
    await sleep(START_STEP_MS);
    result = await bringUp(host, crypto.randomUUID());
  }
  const body: StartMachineResponse = { result: result.result, lastError: result.lastError };
  return json(body);
}

/** Start takes another step: the boot rewrite or an accepted call is still going, with no error. */
function startGoesOn(result: BringUpResult): boolean {
  if (result.result !== "waiting" || result.lastError !== null) return false;
  return result.reason === "updating_boot" || result.pending === true;
}

/**
 * Stops the machine, unless chat turns run on it. The stop fence comes first: it is refused while
 * a run order waits for the supervisor, so a chat turn that is starting is never cut off.
 */
async function stop(host: Host): Promise<Response> {
  if (!machinesSetUp()) return notSetUp();
  const facts = await machineFacts(host);
  if (runnersRun(facts)) return busy("Stop the running chats first.");
  const provider = machineProvider();
  const ref = refOf(host);
  const status = await provider.status(ref);
  if (status.power === "stopped" || status.power === "stopping" || status.power === "absent") {
    return json(OK);
  }
  if (!(await takeFence(host, WEB_HOLDER, false))) {
    return busy(
      facts.fence
        ? "The machine is already stopping."
        : "A chat is starting on this machine. Try again in a moment.",
    );
  }
  const stopped = await provider.stop(ref, crypto.randomUUID());
  if (!stopped.ok) {
    await releaseFence(host, WEB_HOLDER);
    return problem(502, "internal", `The machine could not be stopped: ${stopped.message}`);
  }
  return json(OK);
}

/**
 * Deletes the machine, its disk and every workspace and subscription login on it, once its name
 * is typed and no chat turn runs on it. Its chats stay readable but cannot continue.
 */
async function remove(request: Request, host: Host, identity: Identity): Promise<Response> {
  if (!machinesSetUp()) return notSetUp();
  const name = parseMachineName(await readJson(request));
  if (name !== host.name) return problem(400, "invalid", "Type the machine's name to delete it.");
  if (runnersRun(await machineFacts(host))) return busy("Stop the running chats first.");
  await takeFence(host, WEB_HOLDER, true);
  const deleted = await machineProvider().delete(refOf(host), crypto.randomUUID());
  if (!deleted.ok) {
    await releaseFence(host, WEB_HOLDER);
    return problem(502, "internal", `The machine could not be deleted: ${deleted.message}`);
  }
  await runMutation(
    api.machines.markDeleted,
    { machineId: host.machineId },
    { identity, request: requestInfo(request.headers) },
  );
  // The machine is gone either way; keys left behind only take room.
  await deleteMachineKeys(host).catch((error: unknown) => logError("delete keys", error));
  return json(OK);
}

/**
 * Asks the machine's supervisor to start Claude Code's own sign-in, for a subscription login, and
 * brings the machine up. The browser then polls the sign-in's state, which keeps the bring-up going.
 */
async function signInStart(host: Host): Promise<Response> {
  const loginId = crypto.randomUUID();
  await ensureRunnerFiles();
  await startSignIn(host, loginId);
  try {
    await bringUp(host, crypto.randomUUID());
  } catch (error) {
    // The browser's next poll runs the bring-up again.
    logError("sign-in bring-up", error);
  }
  const body: SignInStartResponse = { loginId };
  return json(body);
}

/** The sign-in states after which nothing more happens. */
const SIGN_IN_FINAL: ReadonlySet<string> = new Set(["done", "failed", "expired"]);

/** The answer for a sign-in that is no longer the machine's current one. */
const SIGN_IN_GONE: SignInStateResponse = {
  state: "expired",
  message: "This sign-in was replaced or has ended. Start it again.",
};

/**
 * How the sign-in is going. A sign-in that ended keeps its last state. One that is no longer the
 * machine's current request (another sign-in replaced it, it was cancelled, or it ran out of time)
 * is expired, so its panel stops asking. Otherwise it keeps the machine coming up.
 */
async function signInPoll(host: Host, loginId: string): Promise<Response> {
  const [state, current] = await Promise.all([signInState(host, loginId), currentSignInId(host)]);
  if (state && SIGN_IN_FINAL.has(state.state)) return json(toSignInStateResponse(state));
  if (current !== loginId) return json(SIGN_IN_GONE);
  const up = await bringUp(host, crypto.randomUUID());
  let body: SignInStateResponse;
  if (up.result === "failed") {
    body = { state: "failed", message: up.lastError ?? "The machine is not available." };
  } else if (up.result === "waiting") {
    body = { state: "starting_machine" };
  } else {
    body = toSignInStateResponse(state);
  }
  return json(body);
}

/**
 * Hands the code the person pasted to the supervisor, through a Redis key that lives at most 120
 * seconds. The code is never logged, stored elsewhere or echoed, not even in an error.
 */
async function signInCode(request: Request, host: Host, loginId: string): Promise<Response> {
  const parsed = parseSignInCode(await readJson(request));
  if (!parsed.ok) return problem(400, "invalid", parsed.message);
  let handed: boolean;
  try {
    handed = await putSignInCode(host, loginId, parsed.code);
  } catch {
    logQuietly("sign-in code");
    return problem(500, "internal", "The code could not be passed to your machine. Try again.");
  }
  if (!handed) return problem(404, "not_found", "This sign-in has ended. Start it again.");
  return json(OK, 202);
}

async function dispatch(
  route: MachineRoute,
  request: Request,
  identity: Identity,
): Promise<Response> {
  const me = await runQuery(api.board.me, {}, { identity });
  if (!me) return problem(401, "unauthorized", "Sign in again.");
  if (route.kind === "list") return await list(identity, me);
  if (route.kind === "create") return await create(request, identity, me);

  const found = await target(identity, route.machineId);
  if (!found) return notFound();
  const { machine, host } = found;
  switch (route.kind) {
    case "start":
      return await start(host);
    case "stop":
      return await stop(host);
    case "delete":
      return await remove(request, host, identity);
    case "rename": {
      const name = parseMachineName(await readJson(request));
      if (name === null) return problem(400, "invalid", MACHINE_NAME_HINT);
      await runMutation(api.machines.rename, { machineId: host.machineId, name }, { identity });
      return json(OK);
    }
    case "signInStart":
    case "signInState":
    case "signInCode":
    case "signInCancel": {
      // Only the machine's owner signs in on it (D136); to anyone else it does not exist.
      if (machine.owner !== me.principal) return notFound();
      if (!machinesSetUp()) return notSetUp();
      if (route.kind === "signInStart") return await signInStart(host);
      if (route.kind === "signInState") return await signInPoll(host, route.loginId);
      if (route.kind === "signInCode") return await signInCode(request, host, route.loginId);
      await cancelSignIn(host, route.loginId);
      return json(OK);
    }
  }
}

/** The answer for an error a step threw. */
function failure(route: MachineRoute, error: unknown): Response {
  if (isBoardError(error)) {
    const { code, message } = error.data;
    if (code === "unauthorized") return problem(401, "unauthorized", "Sign in again.");
    if (code === "not_found") return problem(404, "not_found", message);
    if (code === "forbidden") return problem(403, "forbidden", message);
    if (code === "invalid_request") return problem(400, "invalid", message);
    if (code === "conflict") return problem(409, "invalid", message);
  }
  // The sign-in code may sit in an error's text, so that endpoint logs none.
  if (route.kind === "signInCode") logQuietly(route.kind);
  else logError(route.kind, error);
  if (error instanceof MachineProviderError) {
    // Its message is short and holds no credential (provider.ts).
    return problem(502, "internal", `The machine provider did not answer: ${error.message}`);
  }
  return problem(500, "internal", "Something went wrong. Try again.");
}

/** Serves one request to /api/machines/* (app/api/machines/[[...path]]/route.ts). */
export async function handleMachinesApi(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const route = matchMachineRoute(request.method, url.pathname);
  if (!route) return problem(404, "not_found", "No such endpoint.");
  if (request.method === "POST" && isCrossSite(request.headers)) {
    return problem(401, "unauthorized", "Requests from other sites are not allowed.");
  }
  const identity = await identityFromHeaders(request.headers);
  if (!identity) return problem(401, "unauthorized", "Sign in first.");
  try {
    return await dispatch(route, request, identity);
  } catch (error) {
    return failure(route, error);
  }
}
