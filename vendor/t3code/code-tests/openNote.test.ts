// The rules for the note Factory leaves for T3 Code, in the overlay file openNote.ts.
// This file is outside code-overlay/ because everything in there is copied into code/, which has
// no tests. Run it from the repo root: node --test "vendor/t3code/code-tests/*.test.ts"
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  decideOpen,
  decideOpenCode,
  endPairing,
  findSavedServer,
  forgetOpenNote,
  isOpenNoteYoungerThan,
  isServerSavedAt,
  markOpenNoteUsedForPairing,
  OPEN_NOTE_KEY,
  OPEN_NOTE_MAX_AGE_MS,
  type OpenNote,
  originOf,
  parseOpenNote,
  problemTitle,
  projectsOfServer,
  readOpenNote,
  readPairingNote,
  readStartedPairing,
  startPairing,
  subscribeToStartedPairing,
} from "../code-overlay/apps/web/src/factory/openNote.ts";

const ADDRESS = "https://203.0.113.7";
const WRITTEN_AT = 1_800_000_000_000;

// What Factory writes (apps/factory/src/features/settings/code-servers.ts).
const written = {
  v: 1,
  host: ADDRESS,
  environmentId: "env-1",
  folder: "/home/factory/projects/acme/web",
  server: "My server",
  title: "acme/web",
  at: WRITTEN_AT,
};

// The same note, as T3 Code reads it.
const note: OpenNote = {
  host: ADDRESS,
  environmentId: "env-1",
  folder: "/home/factory/projects/acme/web",
  server: "My server",
  title: "acme/web",
  at: WRITTEN_AT,
  usedForPairing: false,
};

function tabStorage(stored?: unknown) {
  const items = new Map<string, string>();
  if (stored !== undefined) items.set(OPEN_NOTE_KEY, JSON.stringify(stored));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

// A browser that blocks storage throws on every touch.
const blocked = () => {
  throw new Error("blocked");
};
const blockedStorage = { getItem: blocked, setItem: blocked, removeItem: blocked };

test("a note in Factory's shape is read", () => {
  assert.deepEqual(parseOpenNote(JSON.stringify(written)), note);
  assert.deepEqual(
    parseOpenNote(JSON.stringify({ ...written, environmentId: null, folder: null, title: null })),
    { ...note, environmentId: null, folder: null, title: null },
  );
  // Factory can add a field later: this app ignores it.
  assert.deepEqual(parseOpenNote(JSON.stringify({ ...written, later: "x" })), note);
});

test("a wrong shape counts as no note", () => {
  for (const text of [null, "", "not json", "null", "1", "[]", JSON.stringify([written])]) {
    assert.equal(parseOpenNote(text), null, String(text));
  }
  for (const wrong of [
    { v: 2 },
    { v: "1" },
    { host: "203.0.113.7" },
    { host: "ftp://203.0.113.7" },
    { host: "javascript:alert(1)" },
    { host: 5 },
    { environmentId: "" },
    { environmentId: 7 },
    { folder: "   " },
    { folder: 7 },
    { server: "" },
    { server: null },
    { title: 7 },
    { at: "now" },
    { at: null },
    { usedForPairing: false },
  ]) {
    const text = JSON.stringify({ ...written, ...wrong });
    assert.equal(parseOpenNote(text), null, text);
  }
  for (const field of Object.keys(written)) {
    const text = JSON.stringify({ ...written, [field]: undefined });
    assert.equal(parseOpenNote(text), null, `without ${field}`);
  }
});

test("addresses are compared by scheme, host and port", () => {
  assert.equal(originOf("https://203.0.113.7/"), ADDRESS);
  assert.equal(originOf("https://203.0.113.7:443/x?y#z"), ADDRESS);
  assert.equal(originOf("http://203.0.113.7:3773"), "http://203.0.113.7:3773");
  assert.equal(originOf("203.0.113.7"), null);
  assert.equal(originOf("localhost:3000"), null);
  assert.equal(originOf("file:///etc/passwd"), null);
});

test("the pairing page presses for a young note about the link's address", () => {
  const storage = tabStorage(written);
  const lastMoment = WRITTEN_AT + OPEN_NOTE_MAX_AGE_MS - 1;
  assert.deepEqual(readPairingNote(ADDRESS, storage, WRITTEN_AT), note);
  assert.deepEqual(readPairingNote(ADDRESS, storage, lastMoment), note);
  assert.equal(readPairingNote(ADDRESS, storage, lastMoment + 1), null);
  // A note from the future would never grow too old.
  assert.equal(readPairingNote(ADDRESS, storage, WRITTEN_AT - 1), null);
  assert.equal(readPairingNote("https://203.0.113.8", storage, WRITTEN_AT), null);
  assert.equal(readPairingNote("http://203.0.113.7", storage, WRITTEN_AT), null);
  assert.equal(readPairingNote(ADDRESS, tabStorage(), WRITTEN_AT), null);
});

test("a note that the pairing page finds too old is too old for the home page too", () => {
  // The person then answers upstream's question by hand, and upstream opens its own choice. The
  // home page must not say "Could not open ..." for a note that nothing was pressed for.
  for (const age of [0, 3 * 60_000, OPEN_NOTE_MAX_AGE_MS - 1, OPEN_NOTE_MAX_AGE_MS, 6 * 60_000]) {
    const now = WRITTEN_AT + age;
    const pressed = readPairingNote(ADDRESS, tabStorage(written), now) !== null;
    assert.equal(isOpenNoteYoungerThan(note, OPEN_NOTE_MAX_AGE_MS, now), pressed, `${age} ms`);
  }
});

test("a note is pressed for once, and the home page still reads all of it", () => {
  const storage = tabStorage(written);
  const pressedAt = WRITTEN_AT + OPEN_NOTE_MAX_AGE_MS - 1;
  assert.equal(markOpenNoteUsedForPairing(note, storage, pressedAt), true);
  // React runs an effect twice, and a person can load the page again.
  assert.equal(markOpenNoteUsedForPairing(note, storage, pressedAt), false);
  assert.equal(readPairingNote(ADDRESS, storage, pressedAt), null);

  const atHome = readOpenNote(storage);
  assert.deepEqual(atHome, { ...note, at: pressedAt, usedForPairing: true });
  // The pairing took a while. The note must not have grown too old meanwhile.
  assert.ok(atHome && isOpenNoteYoungerThan(atHome, OPEN_NOTE_MAX_AGE_MS, pressedAt + 30_000));
});

test("nothing is pressed for a note that is gone, replaced or cannot be marked", () => {
  const now = WRITTEN_AT + 1;
  assert.equal(markOpenNoteUsedForPairing(note, tabStorage(), now), false);
  const replaced = tabStorage({ ...written, at: WRITTEN_AT + 1 });
  assert.equal(markOpenNoteUsedForPairing(note, replaced, now), false);
  const full = { ...tabStorage(written), setItem: blocked };
  assert.equal(markOpenNoteUsedForPairing(note, full, now), false);
  assert.equal(markOpenNoteUsedForPairing(note, blockedStorage, now), false);
  assert.equal(markOpenNoteUsedForPairing(note, null, now), false);
});

test("a note can be forgotten, and blocked storage is no note", () => {
  const storage = tabStorage(written);
  forgetOpenNote(storage);
  assert.equal(readOpenNote(storage), null);
  assert.equal(readOpenNote(blockedStorage), null);
  forgetOpenNote(blockedStorage);
  forgetOpenNote(null);
});

test("the note names one saved server, or none", () => {
  const named = { environmentId: "env-1", addresses: ["http://10.0.0.1:3773", `${ADDRESS}/`] };
  const moved = { environmentId: "env-1", addresses: ["https://198.51.100.9"] };
  const other = { environmentId: "env-2", addresses: ["https://198.51.100.9"] };
  const sameAddress = { environmentId: "env-3", addresses: [ADDRESS] };
  assert.equal(findSavedServer(note, [other, named]), named);
  assert.equal(findSavedServer(note, [sameAddress, named]), named);
  // The id alone or the address alone is not the named server.
  assert.equal(findSavedServer(note, [moved, other]), null);
  assert.equal(findSavedServer(note, [sameAddress]), null);
  // Without an id the address decides, when only one server has it.
  const withoutId = { ...note, environmentId: null };
  assert.equal(findSavedServer(withoutId, [other, named]), named);
  assert.equal(findSavedServer(withoutId, [named, sameAddress]), null);
  assert.equal(findSavedServer(withoutId, []), null);

  assert.equal(isServerSavedAt(ADDRESS, [other, named, sameAddress]), true);
  assert.equal(isServerSavedAt(ADDRESS, [other]), false);
  assert.equal(isServerSavedAt("not an address", [named]), false);
});

test("the home page waits for the named server, then answers", () => {
  const waiting = { kind: "waiting" };
  const problem = { kind: "problem" };
  const server = { cannotConnect: false, live: true, projects: ["web"], agentsSettled: true };
  const ask = (more: Partial<typeof server>) =>
    decideOpen({ serversLoaded: true, server: { ...server, ...more }, timeIsUp: false });
  const askTooLate = (more: Partial<typeof server>) =>
    decideOpen({ serversLoaded: true, server: { ...server, ...more }, timeIsUp: true });

  assert.deepEqual(ask({}), { kind: "project", project: "web" });
  assert.deepEqual(ask({ projects: ["web", "copy"] }), { kind: "project", project: "web" });
  assert.deepEqual(ask({ projects: [] }), problem);
  assert.deepEqual(ask({ cannotConnect: true }), problem);
  // The project list that this browser cached can be out of date.
  assert.deepEqual(ask({ live: false }), waiting);
  assert.deepEqual(ask({ live: false, projects: [] }), waiting);
  assert.deepEqual(askTooLate({ live: false }), problem);

  assert.deepEqual(decideOpen({ serversLoaded: true, server: null, timeIsUp: false }), problem);
  assert.deepEqual(decideOpen({ serversLoaded: false, server: null, timeIsUp: false }), waiting);
  assert.deepEqual(decideOpen({ serversLoaded: false, server: null, timeIsUp: true }), problem);
});

test("a project waits for the server's coding agents, but not forever", () => {
  const ask = (projects: string[], timeIsUp: boolean) =>
    decideOpen({
      serversLoaded: true,
      server: { cannotConnect: false, live: true, projects, agentsSettled: false },
      timeIsUp,
    });
  assert.deepEqual(ask(["web"], false), { kind: "waiting" });
  assert.deepEqual(ask(["web"], true), { kind: "project", project: "web" });
  // A project that is not there is a problem at once: no coding agent would change that.
  assert.deepEqual(ask([], false), { kind: "problem" });
});

// Open Code's note names a server and no project. The home page hands decideOpenCode that server's
// projects, most recent first (openFromFactory.tsx).
test("Open Code says a server that answered with no projects has none, and nothing else", () => {
  const server = {
    cannotConnect: false,
    live: true,
    projects: [] as string[],
    agentsSettled: true,
  };
  const ask = (more: Partial<typeof server>, timeIsUp = false) =>
    decideOpenCode({ serversLoaded: true, server: { ...server, ...more }, timeIsUp });

  // The server answered over a working connection: it has no projects. Waiting would not help.
  assert.deepEqual(ask({}), { kind: "empty" });
  assert.deepEqual(ask({ agentsSettled: false }), { kind: "empty" });
  // New session asks for a project, so for it the same list is a problem.
  assert.deepEqual(decideOpen({ serversLoaded: true, server, timeIsUp: false }), {
    kind: "problem",
  });
  // A cached list does not count, even when it is empty: the server may have projects now. When
  // the server never answers, it could not be reached.
  assert.deepEqual(ask({ live: false }), { kind: "waiting" });
  assert.deepEqual(ask({ live: false }, true), { kind: "problem" });
  assert.deepEqual(ask({ cannotConnect: true }), { kind: "problem" });
  assert.deepEqual(ask({ cannotConnect: true, live: false }, true), { kind: "problem" });
  assert.deepEqual(decideOpenCode({ serversLoaded: true, server: null, timeIsUp: false }), {
    kind: "problem",
  });
  assert.deepEqual(decideOpenCode({ serversLoaded: false, server: null, timeIsUp: true }), {
    kind: "problem",
  });
  assert.deepEqual(ask({ projects: ["newest", "older"] }), { kind: "project", project: "newest" });
});

test("Open Code takes only the named server's projects, in the order given", () => {
  const sorted = [
    { environmentId: "a", name: "a-newest" },
    { environmentId: "b", name: "b-newest" },
    { environmentId: "a", name: "a-older" },
    { environmentId: "b", name: "b-older" },
  ];
  const projects = projectsOfServer(sorted, "b");
  assert.deepEqual(
    projects.map((project) => project.name),
    ["b-newest", "b-older"],
  );
  assert.deepEqual(projectsOfServer(sorted, "c"), []);
  const answer = decideOpenCode({
    serversLoaded: true,
    server: { cannotConnect: false, live: true, projects, agentsSettled: true },
    timeIsUp: false,
  });
  assert.equal(answer.kind === "project" ? answer.project.name : null, "b-newest");
});

test("the problem screen names the project, or only the server for Open Code", () => {
  assert.equal(problemTitle("acme/web", "My server"), "Could not open acme/web on My server.");
  assert.equal(problemTitle(null, "My server"), "Could not reach My server.");
});

test("a pairing ends once, and only a failed one ends the person's request", () => {
  const later = { ...note, at: WRITTEN_AT + 1 };
  let told = 0;
  const stop = subscribeToStartedPairing(() => {
    told += 1;
  });

  const kept = tabStorage(written);
  startPairing(note);
  assert.deepEqual(readStartedPairing(), { note, progress: "running" });
  endPairing(later, false, kept); // another note's pairing
  assert.equal(readStartedPairing()?.progress, "running");
  endPairing(note, true, kept);
  endPairing(note, false, kept);
  assert.equal(readStartedPairing()?.progress, "connected");
  assert.deepEqual(readOpenNote(kept), note);
  assert.equal(told, 2);

  const dropped = tabStorage({ ...written, at: later.at });
  startPairing(later);
  endPairing(later, false, dropped);
  endPairing(later, true, dropped);
  assert.equal(readStartedPairing()?.progress, "failed");
  assert.equal(readOpenNote(dropped), null);
  assert.equal(told, 4);

  stop();
  startPairing(note);
  assert.equal(told, 4);
});
