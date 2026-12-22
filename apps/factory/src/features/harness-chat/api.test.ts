import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatApiError, chatApi, createErrorText, sendErrorText } from "~/features/harness-chat/api";

/** The tab's out-of-date state (lib/new-version.ts), which the test reads and resets. */
const version = vi.hoisted(() => ({ ready: false, servers: [] as (string | null)[] }));
vi.mock("~/lib/new-version", () => ({
  newVersion: {
    note: (server?: string | null) => {
      version.ready = true;
      version.servers.push(server ?? null);
    },
    isReady: () => version.ready,
  },
}));

const SID = "0b6c5a52-2f7e-4a43-9a51-6c1f4f0f3e2d";

/** The chat API's answers: each test sets the next one. */
const server = vi.fn<(url: string, init: RequestInit) => Response>();
const fetchStub = vi.fn((url: string, init: RequestInit) => Promise.resolve(server(url, init)));
vi.stubGlobal("fetch", fetchStub);

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("chatApi in an out-of-date tab", () => {
  beforeEach(() => {
    server.mockReset();
    fetchStub.mockClear();
    version.ready = false;
    version.servers = [];
  });

  it("marks the tab out of date with the server's build on 409 stale_client", async () => {
    server.mockReturnValueOnce(
      Response.json(
        { error: { code: "stale_client", message: "A new version." }, build: "dpl_new" },
        { status: 409 },
      ),
    );
    const failure: unknown = await chatApi
      .sendMessage(SID, "hi")
      .catch((thrown: unknown) => thrown);
    expect(failure).toBeInstanceOf(ChatApiError);
    expect((failure as ChatApiError).code).toBe("stale_client");
    expect(version.servers).toEqual(["dpl_new"]);
  });

  it("refuses sends at once without a request, but still reads events", async () => {
    version.ready = true;
    const failure: unknown = await chatApi
      .sendMessage(SID, "hi")
      .catch((thrown: unknown) => thrown);
    expect((failure as ChatApiError).code).toBe("stale_client");
    const created: unknown = await chatApi
      .createSession("hi", { host: { kind: "sandbox" }, model: "opus", authMethod: "api_key" })
      .catch((thrown: unknown) => thrown);
    expect((created as ChatApiError).code).toBe("stale_client");
    expect(fetchStub).not.toHaveBeenCalled();

    server.mockReturnValueOnce(Response.json({ events: [] }));
    await expect(chatApi.events(SID, 0)).resolves.toEqual({ events: [] });
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });
});

describe("an API key chat refused beside a task run (design 2.9)", () => {
  it("shows the server's reason as it is, when sending and when creating the chat", () => {
    const message =
      "A task run is working on maya-box. Use your Claude subscription, or wait until the run ends: a chat that uses the company's API key never runs beside a task run.";
    const error = new ChatApiError(409, "task_run_open", message, SID);
    expect(sendErrorText(error)).toBe(message);
    expect(createErrorText(error)).toBe(message);
  });
});
