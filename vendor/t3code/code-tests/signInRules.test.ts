// The rules for sending a person to Factory's Servers page to sign in, in the overlay file
// signInRules.ts. Run it from the repo root: node --test "vendor/t3code/code-tests/*.test.ts"
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ServerProvider, SourceControlDiscoveryResult } from "@t3tools/contracts";

import {
  factoryAgentName,
  githubSetupInFactory,
  keepsOwnSignInFolder,
  sendBlockedReason,
  signInInFactoryHint,
  signInInFactoryMessage,
  signInInFactoryPlaceholder,
} from "../code-overlay/apps/web/src/factory/signInRules.ts";

// The fields of a coding agent's status that the rules read, as the server sends them.
function agent(fields: {
  instanceId?: string;
  driver?: string;
  enabled?: boolean;
  auth?: "authenticated" | "unauthenticated" | "unknown";
  canAuthenticate?: boolean;
  message?: string;
}): ServerProvider {
  return {
    instanceId: fields.instanceId ?? "claudeAgent",
    driver: fields.driver ?? "claudeAgent",
    enabled: fields.enabled ?? true,
    auth: { status: fields.auth ?? "unauthenticated" },
    setup: { canAuthenticate: fields.canAuthenticate ?? false, canInstall: false },
    message:
      fields.message ?? "Claude Code is not authenticated. Run `claude auth login` and try again.",
  } as unknown as ServerProvider;
}

// This app's list entry for an agent: the placeholder reads these fields.
function entry(snapshot: ServerProvider, enabled = true) {
  return {
    enabled,
    driverKind: (snapshot as unknown as { driver: string }).driver,
    snapshot,
  } as unknown as Parameters<typeof signInInFactoryPlaceholder>[0][number];
}

const claude = agent({});
const codex = agent({
  instanceId: "codex",
  driver: "codex",
  message: "Codex CLI is not authenticated. Run `codex login` and try again.",
});

test("Factory signs in Claude Code and Codex by upstream's ids, and nothing else", () => {
  assert.equal(factoryAgentName("claudeAgent"), "Claude Code");
  assert.equal(factoryAgentName("codex"), "Codex");
  assert.equal(factoryAgentName("codex-chatgpt"), null);
  assert.equal(factoryAgentName("cursor"), null);
});

test("a signed-out Claude Code or Codex gets Factory's advice", () => {
  assert.equal(
    signInInFactoryMessage(claude),
    "Sign in to Claude Code on Factory's Servers page, then press Refresh.",
  );
  assert.equal(signInInFactoryHint(codex), "Sign in to Codex on Factory's Servers page.");
});

test("upstream's advice stays when Factory's sign-in would not help", () => {
  // Signed in, or not known yet.
  assert.equal(signInInFactoryMessage(agent({ auth: "authenticated" })), null);
  assert.equal(signInInFactoryMessage(agent({ auth: "unknown" })), null);
  // Turned off.
  assert.equal(signInInFactoryMessage(agent({ enabled: false })), null);
  // This app signs it in itself, as it does the Codex that signs in with ChatGPT.
  assert.equal(signInInFactoryMessage(agent({ instanceId: "codex", canAuthenticate: true })), null);
  // A second Claude Code that a person added, which can keep its sign-in elsewhere.
  assert.equal(signInInFactoryHint(agent({ instanceId: "claude-work" })), null);
});

test("an agent with a sign-in folder of its own keeps upstream's advice, which names it", () => {
  const ownClaudeFolder = agent({
    message:
      'Claude could not authenticate. For subscription login, run `claude auth login` on this environment\'s machine from "/home/factory", with CLAUDE_CONFIG_DIR set to "/home/factory/.claude-work", then start a new thread.',
  });
  const ownCodexFolder = agent({
    instanceId: "codex",
    driver: "codex",
    message:
      'Codex CLI is not authenticated. Run `codex login` with CODEX_HOME set to "/home/factory/.codex-work" and try again.',
  });
  assert.equal(signInInFactoryMessage(ownClaudeFolder), null);
  assert.equal(signInInFactoryHint(ownCodexFolder), null);
  // A status with no text at all still gets Factory's advice.
  assert.equal(
    signInInFactoryHint({ ...claude, message: undefined } as ServerProvider),
    "Sign in to Claude Code on Factory's Servers page.",
  );
});

test("the empty message box names every agent that a sign-in on Factory would help", () => {
  assert.equal(
    signInInFactoryPlaceholder([entry(claude), entry(codex)], null),
    "Sign in to Claude Code or Codex on Factory's Servers page",
  );
  // A session that started with Codex keeps Codex.
  assert.equal(
    signInInFactoryPlaceholder([entry(claude), entry(codex)], "codex" as never),
    "Sign in to Codex on Factory's Servers page",
  );
  // Turned off for this project only.
  assert.equal(
    signInInFactoryPlaceholder([entry(claude, false), entry(codex)], null),
    "Sign in to Codex on Factory's Servers page",
  );
  assert.equal(signInInFactoryPlaceholder([entry(agent({ auth: "authenticated" }))], null), null);
  assert.equal(signInInFactoryPlaceholder([], null), null);
});

test("the send button says why it is off when Factory can say it better", () => {
  const blocked = {
    answeringQuestion: false,
    environmentUnavailable: false,
    noProviderAvailable: true,
    projectSelectionRequired: false,
    signInInFactory: "Sign in to Claude Code on Factory's Servers page",
  };
  assert.equal(sendBlockedReason(blocked), "Sign in to Claude Code on Factory's Servers page");
  assert.equal(
    sendBlockedReason({ ...blocked, projectSelectionRequired: true }),
    "Choose a project above to start a thread",
  );
  // An agent that Factory does not sign in keeps upstream's reason.
  assert.equal(sendBlockedReason({ ...blocked, signInInFactory: null }), null);
  // An agent can be used.
  assert.equal(sendBlockedReason({ ...blocked, noProviderAvailable: false }), null);
  // A server that is not connected keeps upstream's "Environment disconnected".
  assert.equal(
    sendBlockedReason({ ...blocked, environmentUnavailable: true, projectSelectionRequired: true }),
    null,
  );
  // The answer to an agent's question may go even with no agent to use.
  assert.equal(
    sendBlockedReason({ ...blocked, answeringQuestion: true, projectSelectionRequired: true }),
    null,
  );
});

test("the Providers page keeps its Account row away from an agent with a folder of its own", () => {
  // Signed in or out, the settings say so.
  assert.equal(keepsOwnSignInFolder({ config: { homePath: "~/.claude-work" } }), true);
  assert.equal(keepsOwnSignInFolder({ config: { shadowHomePath: "~/.codex-t3/personal" } }), true);
  assert.equal(keepsOwnSignInFolder({ environment: [{ name: "CODEX_HOME" }] }), true);
  assert.equal(keepsOwnSignInFolder({ environment: [{ name: "CLAUDE_CONFIG_DIR" }] }), true);
  // The usual folder, which Factory signs in.
  assert.equal(keepsOwnSignInFolder({}), false);
  assert.equal(keepsOwnSignInFolder({ config: null }), false);
  assert.equal(
    keepsOwnSignInFolder({ config: { homePath: "  ", binaryPath: "/usr/bin/x" } }),
    false,
  );
  assert.equal(keepsOwnSignInFolder({ environment: [{ name: "ANTHROPIC_BASE_URL" }] }), false);
});

// The server's check of its hosts, with GitHub's part as the server sends it.
function discovery(github: {
  status?: "available" | "missing";
  auth?: "authenticated" | "unauthenticated" | "unknown";
  detail?: string;
  accounts?: ReadonlyArray<{ authenticated: boolean }>;
}): SourceControlDiscoveryResult {
  return {
    versionControlSystems: [],
    sourceControlProviders: [
      {
        kind: "github",
        status: github.status ?? "available",
        auth: {
          status: github.auth ?? "unauthenticated",
          detail:
            github.detail === undefined ? { _tag: "None" } : { _tag: "Some", value: github.detail },
          ...(github.accounts === undefined
            ? {}
            : {
                accounts: github.accounts.map((account) => ({
                  host: "github.com",
                  account: "toan",
                  active: true,
                  ...account,
                })),
              }),
        },
      },
    ],
  } as unknown as SourceControlDiscoveryResult;
}

test("GitHub's choice in Add project points to Factory only when gh is signed out", () => {
  const factory = "Sign in to GitHub on Factory's Servers page, then come back.";
  const signedOut = "Run `gh auth login` to authenticate GitHub CLI with an active account.";
  assert.equal(githubSetupInFactory("github", discovery({ detail: signedOut })), factory);
  assert.equal(
    githubSetupInFactory("github", discovery({ detail: signedOut, accounts: [] })),
    factory,
  );
  // gh holds an account that GitHub no longer accepts.
  assert.equal(
    githubSetupInFactory(
      "github",
      discovery({
        detail: "The token in keyring is invalid.",
        accounts: [{ authenticated: false }],
      }),
    ),
    factory,
  );
  assert.equal(githubSetupInFactory("github", discovery({})), factory);
});

test("upstream's text stays for GitHub when a sign-in on Factory would not help", () => {
  // The server's check has not answered, or failed.
  assert.equal(githubSetupInFactory("github", null), null);
  assert.equal(githubSetupInFactory("github", undefined), null);
  assert.equal(
    githubSetupInFactory("github", { versionControlSystems: [], sourceControlProviders: [] }),
    null,
  );
  // gh is missing, or GitHub is ready.
  assert.equal(githubSetupInFactory("github", discovery({ status: "missing" })), null);
  assert.equal(githubSetupInFactory("github", discovery({ auth: "authenticated" })), null);
  assert.equal(githubSetupInFactory("github", discovery({ auth: "unknown" })), null);
  // gh is signed in, and github.com is turned off in this app's Settings.
  assert.equal(
    githubSetupInFactory(
      "github",
      discovery({
        detail:
          "Every GitHub host gh is signed in to is turned off in Settings → Source control & issues.",
        accounts: [{ authenticated: true }],
      }),
    ),
    null,
  );
  // Something saved in this app's Settings, or a token in the server's environment, wins over gh.
  for (const detail of [
    "GitHub refused the token saved in Settings. Replace or remove it in Settings → Source control & issues.",
    "GitHub refused the T3 Code sign-in. Sign in again in Settings → Source control & issues.",
    'Could not read the credential from the secret provider "x". Unlock or fix it in Settings, then try again.',
    "GitHub refused the token in GH_TOKEN. Replace it, or unset it to use `gh auth login`.",
  ]) {
    assert.equal(githubSetupInFactory("github", discovery({ detail })), null, detail);
  }
  // Other hosts.
  assert.equal(githubSetupInFactory("gitlab", discovery({})), null);
  assert.equal(githubSetupInFactory("url", discovery({})), null);
});
