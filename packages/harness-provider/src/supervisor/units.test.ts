import { describe, expect, it } from "vitest";
import { FakeFs, FakeHost } from "./testing/fakes.ts";
import { killUnit, listRunnerUnits, parseRunnerUnits, runnerStartArgs, unitName } from "./units.ts";
import type { Exec } from "./units.ts";

const S = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("unitName", () => {
  it("names one unit per session", () => {
    expect(unitName(S)).toBe(`factory-runner-${S}.service`);
  });
});

describe("runnerStartArgs", () => {
  it("gives systemd-run's arguments for the runner as agent", () => {
    expect(
      runnerStartArgs({
        sessionId: S,
        workDir: `/home/agent/sessions/${S}/work`,
        envFile: `/run/factory/env/${S}.env`,
        runnerDir: "/opt/factory/runners/0123456789abcdef",
        turnJson: '{"text":"hi there"}',
      }),
    ).toEqual([
      `--unit=factory-runner-${S}.service`,
      "--collect",
      "--slice=factory-runners.slice",
      "--uid=agent",
      "--gid=agent",
      `--working-directory=/home/agent/sessions/${S}/work`,
      "-p",
      `EnvironmentFile=/run/factory/env/${S}.env`,
      "-p",
      "Type=exec",
      "-p",
      "NoNewPrivileges=yes",
      "-p",
      "PrivateTmp=yes",
      "-p",
      "InaccessiblePaths=/etc/factory",
      "-p",
      "KillMode=control-group",
      "-p",
      "RuntimeMaxSec=21600",
      '--setenv=FACTORY_TURN={"text":"hi there"}',
      "/opt/factory/node/bin/node",
      "/opt/factory/runners/0123456789abcdef/runner/main.ts",
    ]);
  });
});

describe("listRunnerUnits", () => {
  it("runs systemctl list-units and reads the session IDs", async () => {
    const calls: string[][] = [];
    const exec: Exec = async (file, args) => {
      calls.push([file, ...args]);
      return {
        code: 0,
        stdout: `factory-runner-${S}.service loaded active running /opt/factory/node/bin/node\n`,
        stderr: "",
      };
    };
    expect([...(await listRunnerUnits(exec))]).toEqual([S]);
    expect(calls).toEqual([
      ["systemctl", "list-units", "--plain", "--no-legend", "--state=active", "factory-runner-*"],
    ]);
  });

  it("skips other names and throws when systemctl fails", async () => {
    expect([
      ...parseRunnerUnits(
        "factory-runner-x.service loaded active running\nfactory-supervisor.service loaded active\n\n",
      ),
    ]).toEqual([]);
    const failing: Exec = async () => ({ code: 1, stdout: "", stderr: "" });
    await expect(listRunnerUnits(failing)).rejects.toThrow(/exited with 1/);
  });
});

describe("killUnit", () => {
  it("SIGKILLs the unit and waits until it is gone", async () => {
    const host = new FakeHost(new FakeFs());
    host.units.set(S, { args: [], turn: {}, env: "", state: null });
    expect(await killUnit(host.exec, S, { sleep: async () => undefined })).toBe(true);
    expect(host.ran("systemctl")[0]).toEqual(["kill", "--signal=SIGKILL", unitName(S)]);
    expect(host.units.has(S)).toBe(false);
  });

  it("waits while the unit is stopping, and gives up after the wait", async () => {
    let polls = 0;
    const slow: Exec = async (_file, args) => {
      if (args[0] !== "is-active") return { code: 0, stdout: "", stderr: "" };
      polls += 1;
      return { code: 3, stdout: polls < 3 ? "deactivating\n" : "inactive\n", stderr: "" };
    };
    const sleeps: number[] = [];
    expect(await killUnit(slow, S, { sleep: async (ms) => void sleeps.push(ms) })).toBe(true);
    expect(sleeps).toEqual([500, 500]);

    const stuck: Exec = async () => ({ code: 0, stdout: "active\n", stderr: "" });
    const waits: number[] = [];
    expect(await killUnit(stuck, S, { sleep: async (ms) => void waits.push(ms) })).toBe(false);
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(15_000);
  });
});
