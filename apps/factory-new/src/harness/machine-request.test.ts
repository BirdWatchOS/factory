import { describe, expect, it } from "vitest";

import {
  MACHINE_NAME_MAX,
  SIGN_IN_CODE_HINT,
  matchMachineRoute,
  offlineView,
  parseMachineName,
  parseNewMachine,
  parseSignInCode,
  toMachineView,
  toSignInStateResponse,
} from "./machine-request";
import type { MachineLiveView } from "./machines/live-view";

const MID = "0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f";
const LID = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const BASE = `/api/machines/${MID}`;

describe("matchMachineRoute", () => {
  it("matches the list and create endpoints", () => {
    expect(matchMachineRoute("GET", "/api/machines")).toEqual({ kind: "list" });
    expect(matchMachineRoute("POST", "/api/machines")).toEqual({ kind: "create" });
    expect(matchMachineRoute("GET", "/api/machines/")).toEqual({ kind: "list" });
  });

  it("matches the actions on one machine", () => {
    for (const kind of ["start", "stop", "delete", "rename"] as const) {
      expect(matchMachineRoute("POST", `${BASE}/${kind}`)).toEqual({ kind, machineId: MID });
    }
    expect(matchMachineRoute("POST", `${BASE}/stop/`)).toEqual({ kind: "stop", machineId: MID });
  });

  it("matches the sign-in endpoints", () => {
    expect(matchMachineRoute("POST", `${BASE}/sign-in`)).toEqual({
      kind: "signInStart",
      machineId: MID,
    });
    expect(matchMachineRoute("GET", `${BASE}/sign-in/${LID}`)).toEqual({
      kind: "signInState",
      machineId: MID,
      loginId: LID,
    });
    expect(matchMachineRoute("POST", `${BASE}/sign-in/${LID}/code`)).toEqual({
      kind: "signInCode",
      machineId: MID,
      loginId: LID,
    });
    expect(matchMachineRoute("POST", `${BASE}/sign-in/${LID}/cancel`)).toEqual({
      kind: "signInCancel",
      machineId: MID,
      loginId: LID,
    });
  });

  it("rejects other methods", () => {
    expect(matchMachineRoute("PUT", "/api/machines")).toBeNull();
    expect(matchMachineRoute("GET", `${BASE}/start`)).toBeNull();
    expect(matchMachineRoute("DELETE", BASE)).toBeNull();
    expect(matchMachineRoute("GET", `${BASE}/sign-in`)).toBeNull();
    expect(matchMachineRoute("POST", `${BASE}/sign-in/${LID}`)).toBeNull();
    expect(matchMachineRoute("GET", `${BASE}/sign-in/${LID}/code`)).toBeNull();
  });

  it("rejects other paths and IDs that are not lowercase UUIDs", () => {
    expect(matchMachineRoute("POST", BASE)).toBeNull();
    expect(matchMachineRoute("GET", BASE)).toBeNull();
    expect(matchMachineRoute("POST", `${BASE}/reboot`)).toBeNull();
    expect(matchMachineRoute("POST", `${BASE}/start/now`)).toBeNull();
    expect(matchMachineRoute("POST", `${BASE}/sign-in/${LID}/other`)).toBeNull();
    expect(matchMachineRoute("POST", `${BASE}/sign-in/${LID}/code/more`)).toBeNull();
    expect(matchMachineRoute("POST", `/api/machines/${MID.toUpperCase()}/start`)).toBeNull();
    expect(matchMachineRoute("POST", "/api/machines/not-a-uuid/start")).toBeNull();
    expect(matchMachineRoute("POST", "/api/machines//start")).toBeNull();
    expect(matchMachineRoute("GET", `${BASE}/sign-in/${LID.toUpperCase()}`)).toBeNull();
    expect(matchMachineRoute("GET", `${BASE}/sign-in/not-a-uuid`)).toBeNull();
    expect(matchMachineRoute("GET", "/api/machinesx")).toBeNull();
    expect(matchMachineRoute("GET", "/api/chat/sessions")).toBeNull();
    expect(matchMachineRoute("GET", "api/machines")).toBeNull();
  });
});

describe("parseSignInCode", () => {
  it("takes <code>#<state>, trimmed", () => {
    expect(parseSignInCode({ code: "  abc123#state-xyz \n" })).toEqual({
      ok: true,
      code: "abc123#state-xyz",
    });
  });

  it("accepts up to 512 characters on each side of the #", () => {
    const code = `${"a".repeat(512)}#${"b".repeat(512)}`;
    expect(parseSignInCode({ code })).toEqual({ ok: true, code });
    expect(parseSignInCode({ code: `${"a".repeat(513)}#b` }).ok).toBe(false);
    expect(parseSignInCode({ code: `a#${"b".repeat(513)}` }).ok).toBe(false);
  });

  it("gives the hint for a code without exactly one # or with spaces", () => {
    const hint = { ok: false, message: SIGN_IN_CODE_HINT };
    expect(SIGN_IN_CODE_HINT).toBe("Copy all of the code, including the # in the middle.");
    for (const code of [
      "abc123",
      "#state",
      "abc#",
      "a#b#c",
      "ab c#state",
      "abc#st ate",
      "a\t#b",
      "",
    ]) {
      expect(parseSignInCode({ code })).toEqual(hint);
    }
  });

  it("gives the hint for a body without a string code", () => {
    const hint = { ok: false, message: SIGN_IN_CODE_HINT };
    expect(parseSignInCode({ code: 42 })).toEqual(hint);
    expect(parseSignInCode({})).toEqual(hint);
    expect(parseSignInCode(null)).toEqual(hint);
    expect(parseSignInCode(undefined)).toEqual(hint);
    expect(parseSignInCode("abc#def")).toEqual(hint);
    expect(parseSignInCode(["abc#def"])).toEqual(hint);
  });
});

describe("parseMachineName", () => {
  it("trims the name", () => {
    expect(parseMachineName({ name: "  My machine " })).toBe("My machine");
  });

  it("counts characters, not UTF-16 units", () => {
    // One character, two UTF-16 units.
    const face = "\u{1F600}";
    expect(parseMachineName({ name: face.repeat(MACHINE_NAME_MAX) })).toBe(
      face.repeat(MACHINE_NAME_MAX),
    );
    expect(parseMachineName({ name: face.repeat(MACHINE_NAME_MAX + 1) })).toBeNull();
    expect(parseMachineName({ name: "é".repeat(MACHINE_NAME_MAX) })).toHaveLength(MACHINE_NAME_MAX);
    expect(parseMachineName({ name: "a".repeat(MACHINE_NAME_MAX + 1) })).toBeNull();
  });

  it("rejects an empty name, more than one line and control characters", () => {
    expect(parseMachineName({ name: "   " })).toBeNull();
    expect(parseMachineName({ name: "first\nsecond" })).toBeNull();
    expect(parseMachineName({ name: "first\r\nsecond" })).toBeNull();
    expect(parseMachineName({ name: "first\u2028second" })).toBeNull();
    expect(parseMachineName({ name: "tab\there" })).toBeNull();
    expect(parseMachineName({ name: "bell\u0007" })).toBeNull();
  });

  it("rejects a body without a string name", () => {
    expect(parseMachineName({ name: 7 })).toBeNull();
    expect(parseMachineName({})).toBeNull();
    expect(parseMachineName(null)).toBeNull();
    expect(parseMachineName("My machine")).toBeNull();
  });
});

describe("parseNewMachine", () => {
  it("takes a name and an optional owner", () => {
    expect(parseNewMachine({ name: " Build box " })).toEqual({ name: "Build box" });
    expect(parseNewMachine({ name: "Build box", owner: " user:ana " })).toEqual({
      name: "Build box",
      owner: "user:ana",
    });
  });

  it("treats a missing, null or empty owner as the caller", () => {
    expect(parseNewMachine({ name: "Box", owner: null })).toEqual({ name: "Box" });
    expect(parseNewMachine({ name: "Box", owner: "  " })).toEqual({ name: "Box" });
  });

  it("rejects a bad name or owner", () => {
    expect(parseNewMachine({ name: "" })).toBeNull();
    expect(parseNewMachine({ owner: "user:ana" })).toBeNull();
    expect(parseNewMachine({ name: "Box", owner: 3 })).toBeNull();
    expect(parseNewMachine({ name: "Box", owner: "user:a\nb" })).toBeNull();
    expect(parseNewMachine({ name: "Box", owner: `user:${"a".repeat(200)}` })).toBeNull();
  });
});

describe("toMachineView", () => {
  const record = {
    machineId: MID,
    name: "Build box",
    owner: "user:ana",
    ownerName: "Ana",
    instance: `factory-m-${MID}`,
    zone: "us-central1-a",
    deletedAt: null,
    // Fields the backend adds are not passed on.
    machineProvider: "google-cloud",
    createdAt: 1,
  };
  const live: MachineLiveView = {
    power: "running",
    detail: "RUNNING",
    lastStartAt: 1_000,
    supervisor: {
      version: "v2",
      upToDate: true,
      runners: 2,
      idleSince: null,
      idleStopAt: null,
      signingIn: false,
      guard: true,
      lastError: null,
    },
    stopping: false,
    updateWaiting: false,
    login: {
      v: 1,
      harness: "claude-code",
      loggedIn: true,
      authMethod: "claude.ai",
      subscriptionType: "max",
      email: "ana@example.com",
      loginExpiresAt: "2027-01-20",
      checkedAt: 2_000,
    },
  };

  it("joins the record and the live view, with the login for the machine's owner", () => {
    expect(toMachineView(record, live, "user:ana")).toEqual({
      machineId: MID,
      name: "Build box",
      owner: "user:ana",
      ownerName: "Ana",
      instance: `factory-m-${MID}`,
      zone: "us-central1-a",
      deletedAt: null,
      power: "running",
      detail: "RUNNING",
      lastStartAt: 1_000,
      supervisor: { version: "v2", upToDate: true, runners: 2, idleStopAt: null, signingIn: false },
      stopping: false,
      updateWaiting: false,
      login: {
        loggedIn: true,
        subscriptionType: "max",
        email: "ana@example.com",
        loginExpiresAt: "2027-01-20",
        checkedAt: 2_000,
      },
    });
  });

  it("never gives the login to anyone but the machine's owner", () => {
    expect(toMachineView(record, live, "user:owner").login).toBeNull();
  });

  it("keeps the supervisor's last error and leaves out an empty detail", () => {
    const view = toMachineView(
      record,
      {
        ...live,
        detail: null,
        supervisor: live.supervisor && { ...live.supervisor, lastError: "guard missing" },
      },
      "user:ana",
    );
    expect(view).not.toHaveProperty("detail");
    expect(view.supervisor?.lastError).toBe("guard missing");
  });

  it("shows a machine whose state could not be read", () => {
    const view = toMachineView(record, offlineView("Not set up."), "user:ana");
    expect(view).toMatchObject({
      power: "other",
      detail: "Not set up.",
      supervisor: null,
      stopping: false,
      updateWaiting: false,
      login: null,
    });
  });
});

describe("toSignInStateResponse", () => {
  it("is starting until the supervisor writes a state", () => {
    expect(toSignInStateResponse(null)).toEqual({ state: "starting" });
  });

  it("passes on the state, the link and the message only", () => {
    const url = "https://claude.ai/oauth/authorize?code=true&state=abc";
    expect(
      toSignInStateResponse({ v: 1, loginId: LID, state: "waiting_for_code", url, at: 5 }),
    ).toEqual({ state: "waiting_for_code", url });
    expect(
      toSignInStateResponse({
        v: 1,
        loginId: LID,
        state: "failed",
        message: "Not accepted.",
        at: 5,
      }),
    ).toEqual({ state: "failed", message: "Not accepted." });
  });
});
