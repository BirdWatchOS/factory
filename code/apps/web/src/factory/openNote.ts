// The note Factory leaves for this app.
//
// Factory and this app share one origin. When a person clicks New session or Open Code on
// Factory's Servers page, Factory writes a note to sessionStorage and opens a pairing link in the
// same tab. The note says which server and which project the person asked for, so neither goes
// into the address.
//
// The note is read strictly. A wrong shape, a wrong type or a note that is too old counts as no
// note, and the app then behaves as upstream does. This file has no React and no app imports, so
// its rules can be tested alone.

export const OPEN_NOTE_KEY = "factory:code:open";

// Factory's Servers page. Factory itself assumes the board named main.
export const FACTORY_SERVERS_URL = "/board/main/settings/servers";

// Factory's home. Factory's /board goes on to the channel the person opened last, or the main board.
export const FACTORY_HOME_URL = "/board";

// Both pages act on a note only when it is younger than this: the pairing page when it presses
// "Add backend" by itself, and the home page when it opens the project. It is one limit for both,
// so the home page never acts on a note that the pairing page found too old.
export const OPEN_NOTE_MAX_AGE_MS = 5 * 60_000;
// How long the home page waits for the server and its coding agents before it stops waiting.
export const OPEN_WAIT_LIMIT_MS = 20_000;
// How long a pairing that just ended may take to show its server among this browser's saved
// servers, before the pairing counts as failed.
export const PAIRING_SAVED_GRACE_MS = 1_000;
// How long this app's own list of coding agents may take to show an agent that the server just
// said can be used.
export const AGENTS_LISTED_GRACE_MS = 1_000;

export interface OpenNote {
  // The server's address, exactly as Factory's pairing call returned it.
  readonly host: string;
  // This app's id for the server, when Factory knew it.
  readonly environmentId: string | null;
  // The project's folder on the server. Null for Open Code, which names no project.
  readonly folder: string | null;
  // The server's name in Factory.
  readonly server: string;
  // The project's name for people: owner/repo, or the project's name.
  readonly title: string | null;
  // When Factory wrote the note, or when the pairing page pressed for it, in milliseconds.
  readonly at: number;
  // Set by the pairing page, never by Factory, once it has pressed "Add backend" for this note.
  readonly usedForPairing: boolean;
}

type NoteStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

// A browser that blocks storage throws on the first touch. No storage means no note.
function sessionStore(): NoteStore | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

function isFilledString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

// The origin of an http or https address, or null for anything else.
export function originOf(address: string): string | null {
  try {
    const url = new URL(address);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

// Reads the stored text as a note. Every field of the shape must be there with the right type.
// A field this file does not know is ignored, so Factory can add one later.
export function parseOpenNote(text: string | null): OpenNote | null {
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { v, host, environmentId, folder, server, title, at, usedForPairing } = value as Record<
    string,
    unknown
  >;
  if (v !== 1) return null;
  if (typeof host !== "string" || originOf(host) === null) return null;
  if (environmentId !== null && !isFilledString(environmentId)) return null;
  if (folder !== null && !isFilledString(folder)) return null;
  if (!isFilledString(server)) return null;
  if (title !== null && typeof title !== "string") return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  if (usedForPairing !== undefined && usedForPairing !== true) return null;
  return {
    host,
    environmentId,
    folder,
    server,
    title,
    at,
    usedForPairing: usedForPairing === true,
  };
}

export function readOpenNote(store: NoteStore | null = sessionStore()): OpenNote | null {
  if (store === null) return null;
  try {
    return parseOpenNote(store.getItem(OPEN_NOTE_KEY));
  } catch {
    return null;
  }
}

export function forgetOpenNote(store: NoteStore | null = sessionStore()): void {
  try {
    store?.removeItem(OPEN_NOTE_KEY);
  } catch {
    // Storage that cannot be changed keeps the note until it is too old to count.
  }
}

// A note from the future is not trusted either: its age could never run out.
export function isOpenNoteYoungerThan(
  note: OpenNote,
  maxAgeMs: number,
  now: number = Date.now(),
): boolean {
  const age = now - note.at;
  return age >= 0 && age < maxAgeMs;
}

// The note that lets the pairing page press "Add backend" by itself for the link to `origin`:
// young, not used for a pairing yet, and about the same address as the link.
export function readPairingNote(
  origin: string,
  store: NoteStore | null = sessionStore(),
  now: number = Date.now(),
): OpenNote | null {
  const note = readOpenNote(store);
  if (note === null || note.usedForPairing) return null;
  if (!isOpenNoteYoungerThan(note, OPEN_NOTE_MAX_AGE_MS, now)) return null;
  return originOf(note.host) === origin ? note : null;
}

// Marks the note as used for a pairing, and says whether this call did it. False means the note
// is gone, was replaced, was marked before, or could not be marked: then nothing may be pressed
// for it, because a reload would press again.
//
// The note's time starts again here. The home page reads the note only after the pairing, and a
// note that had grown too old by then would count as none: upstream would open another project.
export function markOpenNoteUsedForPairing(
  note: OpenNote,
  store: NoteStore | null = sessionStore(),
  now: number = Date.now(),
): boolean {
  const stored = readOpenNote(store);
  if (store === null || stored === null || stored.at !== note.at || stored.usedForPairing) {
    return false;
  }
  try {
    store.setItem(
      OPEN_NOTE_KEY,
      JSON.stringify({ v: 1, ...stored, at: now, usedForPairing: true }),
    );
    return true;
  } catch {
    return false;
  }
}

// The pairing that the pairing page pressed by itself, and how it is going. It lives as long as
// this page: loading the app again starts over with only the note.
//
// Upstream's router can leave the pairing page while the pairing runs (pairFromFactory.tsx). The
// home page then shows instead, and it reads how the pairing is going here.
export interface StartedPairing {
  readonly note: OpenNote;
  // "running": the server has not answered yet. "connected": the server is saved in this
  // browser, and the app is about to load again at its home. "failed": the server is not saved.
  readonly progress: "running" | "connected" | "failed";
}

let startedPairing: StartedPairing | null = null;
const startedPairingListeners = new Set<() => void>();

function setStartedPairing(next: StartedPairing): void {
  startedPairing = next;
  for (const listener of Array.from(startedPairingListeners)) listener();
}

export function readStartedPairing(): StartedPairing | null {
  return startedPairing;
}

export function subscribeToStartedPairing(listener: () => void): () => void {
  startedPairingListeners.add(listener);
  return () => {
    startedPairingListeners.delete(listener);
  };
}

export function startPairing(note: OpenNote): void {
  setStartedPairing({ note, progress: "running" });
}

// Ends the pairing that was started for `note`. Only the first call counts. A failed pairing
// ends the person's request too, so the note is forgotten.
export function endPairing(
  note: OpenNote,
  connected: boolean,
  store: NoteStore | null = sessionStore(),
): void {
  if (startedPairing?.note.at !== note.at || startedPairing.progress !== "running") return;
  if (!connected) forgetOpenNote(store);
  setStartedPairing({ note: startedPairing.note, progress: connected ? "connected" : "failed" });
}

// A server this browser has saved: this app's id for it, and the addresses it is reached at.
export interface SavedServer {
  readonly environmentId: string;
  readonly addresses: ReadonlyArray<string>;
}

// Whether one of the saved servers is reached at `host`. A pairing that just ended is read this
// way, because upstream's handler does not say how it ended: it saved the server, or it failed.
export function isServerSavedAt(host: string, servers: ReadonlyArray<SavedServer>): boolean {
  const origin = originOf(host);
  return (
    origin !== null &&
    servers.some((server) => server.addresses.some((address) => originOf(address) === origin))
  );
}

// The saved server the note names: the one with the note's id, at the note's address. A note
// without an id names the only saved server at its address. Null when there is none or more than
// one, because the caller must never fall back to another server.
export function findSavedServer<Server extends SavedServer>(
  note: OpenNote,
  servers: ReadonlyArray<Server>,
): Server | null {
  const origin = originOf(note.host);
  if (origin === null) return null;
  const named = servers.filter(
    (server) =>
      (note.environmentId === null || server.environmentId === note.environmentId) &&
      server.addresses.some((address) => originOf(address) === origin),
  );
  return named.length === 1 ? (named[0] ?? null) : null;
}

// What the home page answers to a note that asks for a project.
export type OpenAnswer<Project> =
  | { readonly kind: "waiting" }
  | { readonly kind: "project"; readonly project: Project }
  | { readonly kind: "problem" };

// Decides the answer from what is known now. "project" and "problem" are final; "waiting" means
// ask again when something changes. Only the named server counts, and only once its data is live:
// the project list this browser cached can be out of date.
//
// A project that was found also waits for the server's coding agents. The server can still list
// them as they were before a sign-in, and a session that opens then says that no agent is set up.
// That wait is a courtesy: when the time is up, the project opens without it.
export interface OpenFacts<Project> {
  // This browser's list of saved servers has loaded.
  readonly serversLoaded: boolean;
  // The server the note names, or null when this browser has not saved it.
  readonly server: {
    // Its connection is offline or blocked, so waiting longer would not help.
    readonly cannotConnect: boolean;
    // Its data came over the open connection just now, not from this browser's cache.
    readonly live: boolean;
    // Its active projects in the note's folder, or for Open Code all of them (projectsOfServer).
    readonly projects: ReadonlyArray<Project>;
    // One of its coding agents can be used, or it has looked at them again since the page opened.
    readonly agentsSettled: boolean;
  } | null;
  // The page has waited as long as it may (OPEN_WAIT_LIMIT_MS).
  readonly timeIsUp: boolean;
}

export function decideOpen<Project>(input: OpenFacts<Project>): OpenAnswer<Project> {
  // What the server has not told yet is worth waiting for, until the time is up.
  const notKnownYet = { kind: input.timeIsUp ? "problem" : "waiting" } as const;
  if (!input.serversLoaded) return notKnownYet;
  const { server } = input;
  if (server === null || server.cannotConnect) return { kind: "problem" };
  if (!server.live) return notKnownYet;
  const project = server.projects[0];
  if (project === undefined) return { kind: "problem" };
  return server.agentsSettled || input.timeIsUp
    ? { kind: "project", project }
    : { kind: "waiting" };
}

// What the home page answers to Open Code's note, which names a server and no project: decideOpen's
// answer, or "empty" for a server that has no projects.
export type OpenCodeAnswer<Project> = OpenAnswer<Project> | { readonly kind: "empty" };

// decideOpen for Open Code. A server that answered over a working connection and lists no projects
// has none: waiting longer would not change that, and it is not a problem. A server that never
// answered stays a problem, even when this browser cached no projects for it.
export function decideOpenCode<Project>(input: OpenFacts<Project>): OpenCodeAnswer<Project> {
  const answer = decideOpen(input);
  const { server } = input;
  const empty =
    answer.kind === "problem" &&
    server !== null &&
    server.live &&
    !server.cannotConnect &&
    server.projects.length === 0;
  return empty ? { kind: "empty" } : answer;
}

// Open Code's projects: the named server's, in the order given. Given upstream's order, most recent
// first, the first one is the project upstream would open if that server were the only one.
export function projectsOfServer<Project extends { readonly environmentId: string }>(
  projects: ReadonlyArray<Project>,
  serverId: string,
): Project[] {
  return projects.filter((project) => project.environmentId === serverId);
}

// The title of the screen that says a note's request cannot be met. `title` is the project that
// New session asked for, or null for Open Code, which asks for none.
export function problemTitle(title: string | null, server: string): string {
  return title === null ? `Could not reach ${server}.` : `Could not open ${title} on ${server}.`;
}
