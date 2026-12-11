// What this app forgets in this browser.
//
// Factory and this app share one origin. When two people use Factory one after the other in the
// same browser, this app would keep the first person's data for the second: the servers it saved,
// with the tokens that connect to them, and the drafts and settings. Only a server's owner may
// connect to it. So Factory names the signed-in person in a cookie on every page of this app
// (apps/factory/src/routes/code.$.ts in Factory). Before the app starts, this file compares that
// person with the one this browser remembers. For another person, it deletes all of this app's
// data and loads the page again. The same person keeps everything. A browser that remembers
// nobody yet deletes the data it holds too: that data could be anyone's, as in a browser that used
// this app before this was added. Only a browser that holds none of it just starts to remember.
//
// Every page of this app shares a lock while it runs. The page that deletes first takes that lock
// alone, which it gets only once every older page has unloaded. An older page could otherwise
// write the first person's data back while it waits to load again.
//
// It also holds the rules for the note that Factory leaves when a person deletes a server.
// forgetDeleted.ts removes the servers it names.
//
// This file has no React and no app imports, so its rules can be tested alone.

// Set by Factory on every page of this app.
export const PERSON_COOKIE = "factory_code_person";
// The person whose data this browser keeps for this app.
export const PERSON_KEY = "factory:code:person";
// Written by every Sign out in Factory. Open tabs of this app then load again, and land on
// Factory's sign-in page.
export const SIGNED_OUT_KEY = "factory:code:signed-out";

// Upstream's IndexedDB databases. A test checks each name against upstream's code. Where the
// browser can list its databases, any other one whose name starts with the prefix goes too.
export const UPSTREAM_DATABASES = [
  // The saved servers, their tokens, and the sessions cached from them.
  "t3code:connection-runtime",
  "t3code:project-favicons",
  "t3code:browser-history:v1",
  // The key that proves this browser to T3's own cloud.
  "t3code:cloud-auth",
] as const;
// Upstream's databases all start with this.
export const UPSTREAM_PREFIX = "t3code:";
// Upstream's localStorage keys start with one of these: its drafts and settings, saved pull
// requests ("t3.pullRequests.detail:..."), folder paths on the server
// ("t3code.fileTreeExpandedDirectories") and more. A test checks them against upstream's code.
// Factory's own keys start with "factory", so they stay. A few of upstream's keys for the layout,
// such as "chat_thread_sidebar_width", start otherwise and stay too.
export const UPSTREAM_KEY_PREFIXES = ["t3code:", "t3code.", "t3.", "t3:"] as const;
// How long the page waits for each database to be deleted.
const DELETE_WAIT_MS = 2_000;

// Every page of this app shares this lock while it runs (ForgetBrowser).
export const APP_LOCK = "factory:code:app";
// How long the page that deletes waits for the older pages to unload. One that never does, such
// as a tab the browser froze, cannot stop it: after this it deletes all the same.
const OLD_PAGES_WAIT_MS = 10_000;
// How long a page waits for its share of the lock while another page deletes, before it starts
// without it.
const SHARE_WAIT_MS = 30_000;

// "keep": nothing changes. "remember": nobody is remembered yet and this browser holds none of
// this app's data, so the signed-in person is remembered. "forget": the data is another person's,
// or may be: data that nobody is remembered for could be anyone's.
export type ForgetStep = "keep" | "remember" | "forget";

export function decideForget(
  remembered: string | null,
  signedIn: string | null,
  hasData: boolean,
): ForgetStep {
  // Without the cookie, this browser cannot tell who is signed in, so it changes nothing.
  if (signedIn === null || signedIn === remembered) return "keep";
  return remembered === null && !hasData ? "remember" : "forget";
}

// One cookie's value from document.cookie's text, or null when it is missing or empty.
export function readCookie(cookies: string, name: string): string | null {
  for (const part of cookies.split(";")) {
    const at = part.indexOf("=");
    if (at < 0 || part.slice(0, at).trim() !== name) continue;
    try {
      const value = decodeURIComponent(part.slice(at + 1).trim());
      return value === "" ? null : value;
    } catch {
      return null;
    }
  }
  return null;
}

// Whether a change that another tab made to localStorage means this tab must load again: Factory
// signed out, or another person opened this app. An old tab would otherwise stay connected to
// the first person's servers, and could save its list of them again after it was deleted.
export function reloadsTab(
  key: string | null,
  newValue: string | null,
  signedIn: string | null,
): boolean {
  if (newValue === null) return false;
  if (key === SIGNED_OUT_KEY) return true;
  return key === PERSON_KEY && newValue !== signedIn;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

// What forgetOtherPersonsData uses of the browser. Tests pass their own.
export interface ForgetBrowser {
  readonly cookies: () => string;
  // Null when the browser blocks storage.
  readonly storage: Store | null;
  // The names of this origin's IndexedDB databases, as far as the browser can list them.
  readonly databaseNames: () => Promise<ReadonlyArray<string>>;
  readonly deleteDatabase: (name: string) => Promise<void>;
  readonly reload: () => void;
  readonly onStorageChange: (
    listener: (key: string | null, newValue: string | null) => void,
  ) => void;
  // Resolves once this page shares APP_LOCK, or after SHARE_WAIT_MS. The page keeps it until it
  // unloads.
  readonly shareAppLock: () => Promise<void>;
  // Resolves once this page holds APP_LOCK alone, which is when every other page of this app has
  // unloaded, or after OLD_PAGES_WAIT_MS. The page keeps it until it unloads, so pages that load
  // meanwhile wait for it.
  readonly takeAppLock: () => Promise<void>;
}

function isUpstreamKey(key: string | null): key is string {
  return key !== null && UPSTREAM_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function hasUpstreamKeys(storage: Store): boolean {
  for (let index = 0; index < storage.length; index += 1) {
    if (isUpstreamKey(storage.key(index))) return true;
  }
  return false;
}

function removeUpstreamKeys(storage: Store): void {
  // Backwards, because each removal moves the keys after it.
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (isUpstreamKey(key)) storage.removeItem(key);
  }
}

async function upstreamDatabaseNames(browser: ForgetBrowser): Promise<string[]> {
  return (await browser.databaseNames()).filter((name) => name.startsWith(UPSTREAM_PREFIX));
}

// Runs before the app starts, and resolves when the app may start. When the data is another
// person's, it deletes it, loads the page again and never resolves: upstream's modules have read
// the old data into memory already, so only a new load starts clean.
export async function forgetOtherPersonsData(
  browser: ForgetBrowser = pageBrowser(),
): Promise<void> {
  if (await forgetIfAnotherPersons(browser)) {
    browser.reload();
    await new Promise<never>(() => {});
  }
  // A page that loads while another page deletes waits here until that page has loaded again.
  await browser.shareAppLock();
}

// Deletes the data when it is another person's, or may be. True when it did, and the page must
// load again.
async function forgetIfAnotherPersons(browser: ForgetBrowser): Promise<boolean> {
  const { storage } = browser;
  try {
    const signedIn = readCookie(browser.cookies(), PERSON_COOKIE);
    browser.onStorageChange((key, newValue) => {
      if (reloadsTab(key, newValue, signedIn)) browser.reload();
    });
    if (signedIn === null || storage === null) return false;
    const remembered = storage.getItem(PERSON_KEY);
    if (signedIn === remembered) return false;
    const hasData = hasUpstreamKeys(storage) || (await upstreamDatabaseNames(browser)).length > 0;
    const step = decideForget(remembered, signedIn, hasData);
    // Before the new person is written: other tabs load again when it is, and must find no old
    // data then.
    if (step === "forget") removeUpstreamKeys(storage);
    // When this throws, nothing more is deleted: a browser that cannot remember the person would
    // delete everything again on every visit.
    storage.setItem(PERSON_KEY, signedIn);
    if (step !== "forget") return false;
  } catch {
    // Storage that cannot be read or changed: the app starts as upstream's does.
    return false;
  }
  // The older pages load again now that the person changed. Each one lets go of its share of the
  // lock only when it unloads, so once this page holds the lock alone, none of them can write.
  await browser.takeAppLock();
  try {
    const names = new Set<string>([
      ...UPSTREAM_DATABASES,
      ...(await upstreamDatabaseNames(browser)),
    ]);
    await Promise.all(Array.from(names, (name) => browser.deleteDatabase(name)));
    // Again, for anything an older page wrote before it unloaded.
    removeUpstreamKeys(storage);
  } catch {
    // What could not be deleted stays. The page loads again all the same: it read the old data.
  }
  return true;
}

function pageBrowser(): ForgetBrowser {
  return {
    cookies: () => document.cookie,
    storage: localStore(),
    databaseNames: async () => {
      try {
        return (await indexedDB.databases()).flatMap((database) => database.name ?? []);
      } catch {
        // Some browsers cannot list databases. The known names are deleted anyway.
        return [];
      }
    },
    deleteDatabase,
    reload: () => window.location.reload(),
    onStorageChange: (listener) =>
      window.addEventListener("storage", (event) => listener(event.key, event.newValue)),
    shareAppLock: () => holdAppLock("shared", SHARE_WAIT_MS),
    takeAppLock: () => holdAppLock("exclusive", OLD_PAGES_WAIT_MS),
  };
}

// Resolves once this page holds APP_LOCK in `mode`, after `waitMs` at most, and at once in a
// browser without Web Locks. A lock that was granted is kept until the page unloads.
function holdAppLock(mode: LockMode, waitMs: number): Promise<void> {
  return new Promise((resolve) => {
    try {
      if (typeof navigator === "undefined" || !("locks" in navigator)) {
        resolve();
        return;
      }
      navigator.locks
        .request(APP_LOCK, { mode, signal: AbortSignal.timeout(waitMs) }, () => {
          resolve();
          return new Promise<never>(() => {});
        })
        .catch(() => resolve());
    } catch {
      resolve();
    }
  });
}

// A browser that blocks storage throws on the first touch.
function localStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

// Resolves once the database is gone, or once the browser says that another tab still has it
// open ("blocked": it goes when that tab loads again), or after DELETE_WAIT_MS at most.
function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, DELETE_WAIT_MS);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    try {
      const request = indexedDB.deleteDatabase(name);
      request.addEventListener("success", done);
      request.addEventListener("error", done);
      request.addEventListener("blocked", done);
    } catch {
      done();
    }
  });
}

// ---------- servers deleted in Factory ----------

// Factory's Delete leaves a note here for each of the person's own servers that it deletes.
export const DELETED_SERVERS_KEY = "factory:code:forget";

export interface DeletedServer {
  // The server's address, as Factory lists it.
  readonly url: string;
  // This app's id for the server, when Factory knew it.
  readonly environmentId: string | null;
  // When it was deleted, in milliseconds.
  readonly at: number;
}

function isFilledString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

// The origin of an http or https address, or null for anything else.
function originOf(address: string): string | null {
  try {
    const url = new URL(address);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

// Reads the stored notes. Each one must have the right shape: a wrong one is left out.
export function parseDeletedServers(text: string | null): DeletedServer[] {
  if (text === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const { v, url, environmentId, at } = item as Record<string, unknown>;
    if (v !== 1 || typeof url !== "string" || originOf(url) === null) return [];
    if (environmentId !== null && !isFilledString(environmentId)) return [];
    if (typeof at !== "number" || !Number.isFinite(at)) return [];
    return [{ url, environmentId, at }];
  });
}

// The saved servers that the notes name: each one at a note's address, and only the one with the
// note's id when the note has one.
export function savedServersToForget<
  Server extends { readonly environmentId: string; readonly addresses: ReadonlyArray<string> },
>(deleted: ReadonlyArray<DeletedServer>, servers: ReadonlyArray<Server>): Server[] {
  return servers.filter((server) =>
    deleted.some(
      (note) =>
        (note.environmentId === null || note.environmentId === server.environmentId) &&
        server.addresses.some((address) => originOf(address) === originOf(note.url)),
    ),
  );
}

// What to store once `handled` were dealt with: the notes Factory added since, or null for none.
export function remainingDeletedServers(
  text: string | null,
  handled: ReadonlyArray<DeletedServer>,
): string | null {
  const left = parseDeletedServers(text).filter(
    (note) => !handled.some((done) => done.url === note.url && done.at === note.at),
  );
  return left.length === 0 ? null : JSON.stringify(left.map((note) => ({ v: 1, ...note })));
}
