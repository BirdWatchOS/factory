// The rule for which "open over SSH" targets a browser can use, in the overlay file
// reachableOpenTargets.ts. Run it from the repo root: node --test "vendor/t3code/code-tests/*.test.ts"
import assert from "node:assert/strict";
import { test } from "node:test";

import { reachableOpenTargets } from "../code-overlay/apps/web/src/factory/reachableOpenTargets.ts";

const tailscale = { kind: "tailscale", host: "factory-1.tail1234.ts.net", username: "factory" };
const localNetwork = { kind: "mdns", host: "factory-1.local", username: "factory" };

test("a server's name on its own local network is never offered", () => {
  assert.deepEqual(reachableOpenTargets([localNetwork]), []);
  assert.deepEqual(reachableOpenTargets([tailscale, localNetwork]), [tailscale]);
  assert.deepEqual(reachableOpenTargets([localNetwork, tailscale]), [tailscale]);
});

test("other targets keep their order, and no list stays no list", () => {
  const other = { kind: "tailscale", host: "factory-2.tail1234.ts.net" };
  assert.deepEqual(reachableOpenTargets([tailscale, other]), [tailscale, other]);
  assert.deepEqual(reachableOpenTargets([]), []);
  assert.equal(reachableOpenTargets(undefined), undefined);
});
