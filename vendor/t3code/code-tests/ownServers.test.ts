// The rules for the list of the person's own servers that Factory's Servers page leaves in the
// browser, in the overlay file ownServers.ts. T3 Code's update button reads it.
// Run it from the repo root: node --test "vendor/t3code/code-tests/*.test.ts"
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  isOwnServer,
  OWN_SERVERS_KEY,
  parseOwnServers,
} from "../code-overlay/apps/web/src/factory/ownServers.ts";

const ROOT = new URL("../../../", import.meta.url);

// What Factory writes (apps/factory/src/features/settings/code-servers.ts).
const written = JSON.stringify([
  { v: 1, url: "https://203.0.113.7" },
  { v: 1, url: "https://198.51.100.4/" },
]);

test("the list in Factory's shape is read, and a wrong entry is left out", () => {
  assert.deepEqual(parseOwnServers(written), ["https://203.0.113.7", "https://198.51.100.4"]);
  for (const text of [
    null,
    "",
    "not json",
    "null",
    "{}",
    JSON.stringify({ v: 1, url: "https://203.0.113.7" }),
  ]) {
    assert.deepEqual(parseOwnServers(text), [], String(text));
  }
  const wrong = [
    { v: 2, url: "https://192.0.2.1" },
    { v: 1, url: "192.0.2.1" },
    { v: 1, url: "javascript:alert(1)" },
    { v: 1, url: 5 },
    "https://192.0.2.1",
    null,
  ];
  assert.deepEqual(
    parseOwnServers(JSON.stringify([...wrong, { v: 1, url: "https://203.0.113.7" }])),
    ["https://203.0.113.7"],
  );
});

test("a saved server is Factory's when one of its addresses has a listed origin", () => {
  assert.equal(isOwnServer(written, ["https://203.0.113.7/"]), true);
  assert.equal(isOwnServer(written, ["https://203.0.113.7:443"]), true);
  assert.equal(isOwnServer(written, ["http://192.168.1.5:3773", "https://198.51.100.4"]), true);
  // A laptop, another port, another scheme: not Factory's, so upstream's update button stays.
  assert.equal(isOwnServer(written, ["http://192.168.1.5:3773"]), false);
  assert.equal(isOwnServer(written, ["https://203.0.113.7:8443"]), false);
  assert.equal(isOwnServer(written, ["http://203.0.113.7"]), false);
  assert.equal(isOwnServer(written, []), false);
  // Without the list, nothing is Factory's.
  assert.equal(isOwnServer(null, ["https://203.0.113.7"]), false);
});

test("Factory writes the list under the same name", async () => {
  const factory = await readFile(
    new URL("apps/factory/src/features/settings/code-servers.ts", ROOT),
    "utf8",
  );
  assert.ok(factory.includes(`"${OWN_SERVERS_KEY}"`), `Factory does not write ${OWN_SERVERS_KEY}`);
});
