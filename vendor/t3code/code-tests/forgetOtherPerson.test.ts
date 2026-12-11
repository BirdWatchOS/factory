// The rules for what T3 Code forgets in a browser, in the overlay file forgetOtherPerson.ts: the
// data of another person, and the servers deleted in Factory.
// Run it from the repo root: node --test "vendor/t3code/code-tests/*.test.ts"
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  decideForget,
  DELETED_SERVERS_KEY,
  type DeletedServer,
  type ForgetBrowser,
  forgetOtherPersonsData,
  parseDeletedServers,
  PERSON_COOKIE,
  PERSON_KEY,
  readCookie,
  reloadsTab,
  remainingDeletedServers,
  savedServersToForget,
  SIGNED_OUT_KEY,
  UPSTREAM_DATABASES,
  UPSTREAM_KEY_PREFIXES,
} from "../code-overlay/apps/web/src/factory/forgetOtherPerson.ts";

const ROOT = new URL("../../../", import.meta.url);
const source = (path: string) => readFile(new URL(path, ROOT), "utf8");

test("the same person keeps everything, and another person's data is forgotten", () => {
  assert.equal(decideForget("user-a", "user-a", true), "keep");
  assert.equal(decideForget("user-a", "user-b", true), "forget");
  assert.equal(decideForget("user-a", "user-b", false), "forget");
});

test("a browser that remembers nobody yet forgets the data it holds, which could be anyone's", () => {
  assert.equal(decideForget(null, "user-a", false), "remember");
  assert.equal(decideForget(null, "user-a", true), "forget");
});

test("without Factory's cookie nothing changes", () => {
  assert.equal(decideForget(null, null, true), "keep");
  assert.equal(decideForget("user-a", null, true), "keep");
});

test("the cookie is read from among the others, and decoded", () => {
  assert.equal(readCookie(`a=1; ${PERSON_COOKIE}=user-a; b=2`, PERSON_COOKIE), "user-a");
  assert.equal(readCookie(`${PERSON_COOKIE}=user%3Aa%20b`, PERSON_COOKIE), "user:a b");
  assert.equal(readCookie(`x${PERSON_COOKIE}=user-a`, PERSON_COOKIE), null);
  assert.equal(readCookie(`${PERSON_COOKIE}=`, PERSON_COOKIE), null);
  assert.equal(readCookie(`${PERSON_COOKIE}=%E0%A4%A`, PERSON_COOKIE), null);
  assert.equal(readCookie("", PERSON_COOKIE), null);
});

test("a tab loads again when Factory signs out or another person opens the app", () => {
  assert.equal(reloadsTab(SIGNED_OUT_KEY, "1765357200000", "user-a"), true);
  assert.equal(reloadsTab(PERSON_KEY, "user-b", "user-a"), true);
  assert.equal(reloadsTab(PERSON_KEY, "user-a", "user-a"), false);
  assert.equal(reloadsTab(PERSON_KEY, null, "user-a"), false);
  assert.equal(reloadsTab("t3code:theme", "dark", "user-a"), false);
  assert.equal(reloadsTab(null, null, "user-a"), false);
});

// A browser with localStorage, IndexedDB names and a cookie, which records what was done to it.
function fakeBrowser(input: {
  readonly cookie: string;
  readonly items?: Record<string, string>;
  readonly databases?: ReadonlyArray<string>;
  readonly blockSetItem?: boolean;
  // When given, the locks are granted only once these resolve.
  readonly shared?: Promise<void>;
  readonly alone?: Promise<void>;
}) {
  const items = new Map(Object.entries(input.items ?? {}));
  const deleted: string[] = [];
  // What was done, in order.
  const events: string[] = [];
  const listeners: Array<(key: string | null, newValue: string | null) => void> = [];
  let reloads = 0;
  let reloaded: () => void = () => {};
  const reloadedOnce = new Promise<void>((resolve) => {
    reloaded = resolve;
  });
  const browser: ForgetBrowser = {
    cookies: () => input.cookie,
    storage: {
      get length() {
        return items.size;
      },
      key: (index: number) => Array.from(items.keys())[index] ?? null,
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (input.blockSetItem) throw new Error("full");
        items.set(key, value);
        events.push(`set ${key}`);
      },
      removeItem: (key: string) => void items.delete(key),
    },
    databaseNames: async () => input.databases ?? [],
    deleteDatabase: async (name: string) => {
      deleted.push(name);
      events.push(`delete ${name}`);
    },
    reload: () => {
      reloads += 1;
      reloaded();
    },
    onStorageChange: (listener) => listeners.push(listener),
    shareAppLock: async () => {
      events.push("share lock");
      await input.shared;
    },
    takeAppLock: async () => {
      events.push("take lock");
      await input.alone;
    },
  };
  return {
    browser,
    items,
    deleted,
    events,
    listeners,
    reloadedOnce,
    reloads: () => reloads,
  };
}

const FACTORY_DATA = {
  "factory:code:open": "{}",
  "factory.draft.main": "hello",
};
const OLD_DATA = {
  ...FACTORY_DATA,
  "t3code:composer-drafts:v1": "{}",
  "t3code:client-settings:v1": "{}",
  // A private repo's pull request, folder paths on the server, and a notice: upstream's keys that
  // do not start with "t3code:".
  't3.pullRequests.detail:["env-1","p1","github.com","acme/private",7]': "{}",
  "t3.pullRequests.listScopes": "[]",
  "t3code.fileTreeExpandedDirectories": "{}",
  "t3:chatgpt-sharing-welcome:v1": "1",
};

test("the first visit remembers the person and deletes nothing in a browser without upstream's data", async () => {
  const fake = fakeBrowser({
    cookie: `${PERSON_COOKIE}=user-a`,
    items: FACTORY_DATA,
    databases: ["other-app"],
  });
  await forgetOtherPersonsData(fake.browser);
  assert.equal(fake.items.get(PERSON_KEY), "user-a");
  assert.equal(fake.items.size, 3);
  assert.deepEqual(fake.deleted, []);
  assert.equal(fake.reloads(), 0);
  assert.deepEqual(fake.events, [`set ${PERSON_KEY}`, "share lock"]);
});

for (const [kind, input] of [
  ["a key", { items: OLD_DATA }],
  ["a database", { items: FACTORY_DATA, databases: ["t3code:connection-runtime"] }],
] as const) {
  test(`the first visit deletes upstream's data that it finds, here ${kind}, and loads again`, async () => {
    const fake = fakeBrowser({ cookie: `${PERSON_COOKIE}=user-a`, ...input });
    void forgetOtherPersonsData(fake.browser);
    await fake.reloadedOnce;
    assert.equal(fake.items.get(PERSON_KEY), "user-a");
    assert.deepEqual(
      Array.from(fake.items.keys()).sort(),
      [...Object.keys(FACTORY_DATA), PERSON_KEY].sort(),
    );
    assert.deepEqual(fake.deleted.sort(), [...UPSTREAM_DATABASES].sort());
  });
}

test("the same person keeps their drafts and settings", async () => {
  const fake = fakeBrowser({
    cookie: `${PERSON_COOKIE}=user-a`,
    items: { ...OLD_DATA, [PERSON_KEY]: "user-a" },
    databases: ["t3code:connection-runtime"],
  });
  await forgetOtherPersonsData(fake.browser);
  assert.equal(fake.items.size, Object.keys(OLD_DATA).length + 1);
  assert.deepEqual(fake.deleted, []);
  assert.equal(fake.reloads(), 0);
  assert.deepEqual(fake.events, ["share lock"]);
});

test("another person: upstream's data is deleted, Factory's stays, and the page loads again", async () => {
  const fake = fakeBrowser({
    cookie: `${PERSON_COOKIE}=user-b`,
    items: { ...OLD_DATA, [PERSON_KEY]: "user-a" },
    databases: ["t3code:connection-runtime", "t3code:something-new", "other-app"],
  });
  // It never resolves: the app must not start with the old data in memory.
  let started = false;
  void forgetOtherPersonsData(fake.browser).then(() => {
    started = true;
  });
  await fake.reloadedOnce;
  assert.equal(fake.reloads(), 1);
  assert.equal(started, false);
  assert.equal(fake.items.get(PERSON_KEY), "user-b");
  assert.deepEqual(
    Array.from(fake.items.keys()).sort(),
    ["factory.draft.main", "factory:code:open", PERSON_KEY].sort(),
  );
  assert.deepEqual(fake.deleted.sort(), [...UPSTREAM_DATABASES, "t3code:something-new"].sort());
});

test("the page deletes only once the older pages have unloaded", async () => {
  let alone: () => void = () => {};
  const fake = fakeBrowser({
    cookie: `${PERSON_COOKIE}=user-b`,
    items: { ...OLD_DATA, [PERSON_KEY]: "user-a" },
    databases: ["t3code:connection-runtime"],
    alone: new Promise<void>((resolve) => {
      alone = resolve;
    }),
  });
  void forgetOtherPersonsData(fake.browser);
  // Older pages load again when the person changes, so it is written before the wait.
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(fake.events, [`set ${PERSON_KEY}`, "take lock"]);
  assert.deepEqual(fake.deleted, []);
  assert.equal(fake.reloads(), 0);
  alone();
  await fake.reloadedOnce;
  assert.deepEqual(fake.deleted.sort(), [...UPSTREAM_DATABASES].sort());
  assert.equal(fake.events.indexOf("share lock"), -1);
});

test("a page that keeps the data starts only once it shares the lock", async () => {
  let shared: () => void = () => {};
  const fake = fakeBrowser({
    cookie: `${PERSON_COOKIE}=user-a`,
    items: { [PERSON_KEY]: "user-a" },
    shared: new Promise<void>((resolve) => {
      shared = resolve;
    }),
  });
  let started = false;
  void forgetOtherPersonsData(fake.browser).then(() => {
    started = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(started, false);
  shared();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(started, true);
  assert.equal(fake.events.indexOf("take lock"), -1);
});

test("a browser that cannot remember the person deletes no database", async () => {
  const fake = fakeBrowser({
    cookie: `${PERSON_COOKIE}=user-b`,
    items: { [PERSON_KEY]: "user-a" },
    blockSetItem: true,
  });
  await forgetOtherPersonsData(fake.browser);
  assert.deepEqual(fake.deleted, []);
  assert.equal(fake.reloads(), 0);
});

test("an open tab loads again when another person opens the app in another tab", async () => {
  const fake = fakeBrowser({
    cookie: `${PERSON_COOKIE}=user-a`,
    items: { [PERSON_KEY]: "user-a" },
  });
  await forgetOtherPersonsData(fake.browser);
  for (const listener of fake.listeners) listener(PERSON_KEY, "user-b");
  assert.equal(fake.reloads(), 1);
});

test("the names match upstream's and Factory's code", async () => {
  // Upstream's databases. A rename upstream would leave the old person's data behind.
  const upstream = await Promise.all([
    source("code/apps/web/src/connection/storage.ts"),
    source("code/apps/web/src/assets/projectFaviconCache.ts"),
    source("code/apps/web/src/browserHistoryStore.ts"),
    source("code/apps/web/src/cloud/dpop.ts"),
  ]);
  for (const name of UPSTREAM_DATABASES) {
    assert.ok(
      upstream.some((text) => text.includes(`"${name}"`)),
      `upstream no longer names the database ${name}`,
    );
  }
  // One of upstream's keys for each start, so a test fails when upstream stops using one.
  const examples = [
    ["code/apps/web/src/composerDraftStore.ts", "t3code:composer-drafts:v1"],
    [
      "code/apps/web/src/components/files/fileTreeExpansion.ts",
      "t3code.fileTreeExpandedDirectories",
    ],
    [
      "code/apps/web/src/components/pullRequest/pullRequestDetail.logic.ts",
      "t3.pullRequests.detail:",
    ],
    [
      "code/apps/web/src/components/settings/ChatGptWelcomeCoordinator.tsx",
      "t3:chatgpt-sharing-welcome:v1",
    ],
  ] as const;
  for (const [path, key] of examples) {
    assert.ok((await source(path)).includes(key), `upstream no longer writes ${key}`);
  }
  assert.deepEqual(
    UPSTREAM_KEY_PREFIXES.map((prefix) => examples.some(([, key]) => key.startsWith(prefix))),
    UPSTREAM_KEY_PREFIXES.map(() => true),
  );
  // What Factory writes: the cookie (routes/code.$.ts, through code-servers.ts), the sign-out and
  // the deleted servers.
  const factory = await source("apps/factory/src/features/settings/code-servers.ts");
  for (const name of [PERSON_COOKIE, SIGNED_OUT_KEY, DELETED_SERVERS_KEY]) {
    assert.ok(factory.includes(`"${name}"`), `Factory does not write ${name}`);
  }
});

test("every localStorage key that upstream names starts as UPSTREAM_KEY_PREFIXES say", async () => {
  // Upstream names its keys in constants such as COMPOSER_DRAFT_STORAGE_KEY or LIST_SCOPE_KEY_PREFIX,
  // and in props such as storageKey. A new key with another start would outlive the other person.
  const named =
    /\b(?:[A-Z0-9_]*KEY(?:_PREFIX)?|[A-Z0-9_]*STORAGE_PREFIX|storageKey|widthStorageKey)\s*[:=]\s*["'`](t3[^"'`]*)/g;
  const root = new URL("code/apps/web/src/", ROOT);
  const keys: string[] = [];
  for (const path of await readdir(root, { recursive: true })) {
    if (!/\.tsx?$/.test(path) || /\.test\./.test(path) || path.startsWith("i18n")) continue;
    for (const match of (await readFile(new URL(path, root), "utf8")).matchAll(named)) {
      keys.push(`${path}: ${match[1]}`);
    }
  }
  // About 70 at cba2f06. Far fewer means the pattern no longer finds them.
  assert.ok(keys.length > 50, `only ${keys.length} keys found`);
  const uncovered = keys.filter(
    (entry) => !UPSTREAM_KEY_PREFIXES.some((prefix) => entry.split(": ")[1]?.startsWith(prefix)),
  );
  assert.deepEqual(uncovered, []);
});

// ---------- servers deleted in Factory ----------

const DELETED_AT = 1_800_000_000_000;
const deleted: DeletedServer = {
  url: "https://203.0.113.7",
  environmentId: "env-1",
  at: DELETED_AT,
};
// What Factory writes (apps/factory/src/features/settings/code-servers.ts).
const written = { v: 1, url: "https://203.0.113.7", environmentId: "env-1", at: DELETED_AT };

test("the notes in Factory's shape are read, and a wrong one is left out", () => {
  assert.deepEqual(parseDeletedServers(JSON.stringify([written])), [deleted]);
  assert.deepEqual(parseDeletedServers(JSON.stringify([{ ...written, environmentId: null }])), [
    { ...deleted, environmentId: null },
  ]);
  for (const text of [null, "", "not json", "null", "{}", JSON.stringify(written)]) {
    assert.deepEqual(parseDeletedServers(text), [], String(text));
  }
  for (const wrong of [
    { v: 2 },
    { url: "203.0.113.7" },
    { url: "javascript:alert(1)" },
    { url: 5 },
    { environmentId: "" },
    { environmentId: 7 },
    { at: "now" },
  ]) {
    const text = JSON.stringify([{ ...written, ...wrong }, written]);
    assert.deepEqual(parseDeletedServers(text), [deleted], JSON.stringify(wrong));
  }
});

const saved = (environmentId: string, ...addresses: string[]) => ({ environmentId, addresses });

test("a note names the saved server at its address with its id", () => {
  const servers = [
    saved("env-1", "https://203.0.113.7/"),
    saved("env-2", "https://203.0.113.7"),
    saved("env-3", "https://198.51.100.4"),
  ];
  assert.deepEqual(savedServersToForget([deleted], servers), [servers[0]]);
});

test("a note without an id names every saved server at its address", () => {
  const servers = [
    saved("env-1", "https://203.0.113.7"),
    saved("env-2", "https://198.51.100.4", "https://203.0.113.7:443"),
    saved("env-3", "https://198.51.100.4"),
  ];
  assert.deepEqual(savedServersToForget([{ ...deleted, environmentId: null }], servers), [
    servers[0],
    servers[1],
  ]);
});

test("a note never names a server at another address", () => {
  // The same id at another address is another server.
  assert.deepEqual(savedServersToForget([deleted], [saved("env-1", "https://198.51.100.4")]), []);
  assert.deepEqual(savedServersToForget([deleted], [saved("env-1", "http://203.0.113.7")]), []);
  assert.deepEqual(savedServersToForget([], [saved("env-1", "https://203.0.113.7")]), []);
});

test("handled notes are dropped, and a note Factory added since stays", () => {
  const later = { ...written, url: "https://198.51.100.4", at: DELETED_AT + 1 };
  assert.equal(remainingDeletedServers(JSON.stringify([written]), [deleted]), null);
  assert.equal(
    remainingDeletedServers(JSON.stringify([written, later]), [deleted]),
    JSON.stringify([later]),
  );
  assert.equal(remainingDeletedServers("not json", [deleted]), null);
});
