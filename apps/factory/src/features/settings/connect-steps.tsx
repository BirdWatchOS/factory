// How a coding agent connects to the board: the setup guide (docs/board/agents.md, D77), which
// installs the Factory plugin, the MCP server's address, the HTTP API's address, a personal token,
// a profile name, then commands to paste. The board's HTTP API is documented in docs/board/api.md.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Link } from "@tanstack/react-router";
import { ExternalLinkIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { appOrigin } from "~/components/message-text";

import { CommandBlock } from "./command-block";
import { NewTokenDialog } from "./new-token-dialog";
import { SettingsRow } from "./settings-row";
import { SettingsSection } from "./settings-section";
import { type CreatedToken, TokenRevealDialog } from "./token-reveal-dialog";

const API_GUIDE = "https://github.com/BirdWatchOS/factory/blob/main/docs/board/api.md";
/** How a coding agent connects to the board (docs/board/agents.md, D77). */
const AGENT_GUIDE = "https://github.com/BirdWatchOS/factory/blob/main/docs/board/agents.md";

function Step({
  number,
  title,
  description,
  command,
  label,
}: {
  number: number;
  title: string;
  description?: string;
  command: string;
  label: string;
}) {
  return (
    <li className="flex gap-3 px-3 py-3 sm:px-4">
      <span
        aria-hidden="true"
        className="mt-px flex size-6 shrink-0 items-center justify-center rounded-full border font-normal text-muted-foreground text-xs tabular-nums"
      >
        {number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="space-y-0.5">
          <h3 className="font-medium text-foreground text-sm">{title}</h3>
          {description ? <p className="text-muted-foreground text-xs">{description}</p> : null}
        </div>
        <CommandBlock label={label} value={command} />
      </div>
    </li>
  );
}

export function ConnectSteps({ board }: { board: string }) {
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const api = `${appOrigin()}/api/v1`;
  const mcp = `${appOrigin()}/mcp`;
  const auth = `-H "Authorization: Bearer $FACTORY_TOKEN" -H "X-Board-Profile: claude"`;

  const steps = [
    {
      title: "Keep your token where the agent can read it",
      description: "The token dialog gives you this line with your token in it.",
      command: "export FACTORY_TOKEN=fpt_…",
      label: "Copy export line",
    },
    {
      title: "Check who the agent is",
      description: "It answers with the agent's actor, such as user:you+claude.",
      command: `curl -s ${auth} \\\n  ${api}/me`,
      label: "Copy command",
    },
    {
      title: "List open tasks",
      command: `curl -s ${auth} \\\n  ${api}/boards/${board}/tasks`,
      label: "Copy command",
    },
    {
      title: "Claim the next ready task",
      description:
        "The claim token is the agent's own secret for this claim. It waits up to 20 seconds for a task.",
      command: [
        "CLAIM_TOKEN=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')",
        `curl -s -X POST ${auth} \\`,
        `  -H "Content-Type: application/json" \\`,
        `  -d "{\\"wait\\": 20, \\"token\\": \\"$CLAIM_TOKEN\\"}" \\`,
        `  ${api}/boards/${board}/tasks/claim`,
      ].join("\n"),
      label: "Copy command",
    },
  ];

  return (
    <>
      <SettingsSection
        description={
          <>
            Coding agents work on the board through its MCP server, with a personal token. Give your
            agent the{" "}
            <a
              className="font-medium text-foreground underline-offset-4 hover:underline"
              href={AGENT_GUIDE}
              rel="noreferrer"
              target="_blank"
            >
              setup guide
            </a>
            : it installs the Factory plugin for Claude Code or Codex. A profile name tells your
            agents apart: their work shows as “claude via you”. Scripts can call the HTTP API.
          </>
        }
        headerAction={
          <Button
            render={<a href={AGENT_GUIDE} rel="noreferrer" target="_blank" />}
            size="compact"
            variant="ghost"
          >
            Setup guide
            <ExternalLinkIcon aria-hidden="true" />
          </Button>
        }
        title="Connect an agent"
      >
        <SettingsRow
          description="Hand this guide to Claude Code or Codex. It installs the Factory plugin: the MCP server and the board skill."
          title="Setup guide"
        >
          <CommandBlock label="Copy setup guide address" value={AGENT_GUIDE} />
        </SettingsRow>
        <SettingsRow
          description="Coding agents call the board's tools here, with your token. The Factory plugin sets it up."
          title="MCP server"
        >
          <CommandBlock label="Copy MCP server address" value={mcp} />
        </SettingsRow>
        <SettingsRow description="Scripts send every request to this address." title="HTTP API">
          <CommandBlock label="Copy API address" value={api} />
        </SettingsRow>
        <SettingsRow
          control={
            <>
              <Button
                render={<Link params={{ board }} to="/board/$board/settings/tokens" />}
                size="compact"
                variant="ghost"
              >
                Your tokens
              </Button>
              <Button onClick={() => setCreating(true)} size="compact" variant="outline">
                <PlusIcon aria-hidden="true" />
                New token
              </Button>
            </>
          }
          description="A personal token acts as you. Make one for each agent and keep it secret."
          title="Personal token"
        />
        <SettingsRow
          description="The Factory plugin names the agent claude or codex. Scripts send X-Board-Profile with a short name: a letter first, then letters, digits and hyphens. It has no access of its own: it can do what your token can do."
          title="Profile name"
        />
      </SettingsSection>

      <SettingsSection
        description={`Paste these in a terminal to use the board "${board}" as your agent would. They need only curl.`}
        headerAction={
          <Button
            render={<a href={API_GUIDE} rel="noreferrer" target="_blank" />}
            size="compact"
            variant="ghost"
          >
            HTTP API guide
            <ExternalLinkIcon aria-hidden="true" />
          </Button>
        }
        title="Try it"
      >
        <ol className="*:not-first:border-border/50 *:not-first:border-t">
          {steps.map((step, index) => (
            <Step key={step.title} number={index + 1} {...step} />
          ))}
        </ol>
      </SettingsSection>

      <NewTokenDialog onCreated={setCreated} onOpenChange={setCreating} open={creating} />
      <TokenRevealDialog created={created} onClose={() => setCreated(null)} />
    </>
  );
}
