import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { createFileRoute } from "@tanstack/react-router";
import { useAction, useMutation, useQuery } from "convex/react";
import { CopyIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { TimeAgo } from "~/components/board/bits";
import { Page } from "~/components/board/page";
import { PromptDialog, type PromptRequest } from "~/components/board/prompt-dialog";
import { api, type Id } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { errorText } from "~/lib/board";

export const Route = createFileRoute("/_authed/board/$board/settings")({
  component: Settings,
});

const PERMISSIONS = ["read", "post", "react", "label", "manage"] as const;
type Permission = (typeof PERMISSIONS)[number];

/** How a coding agent connects to the board (docs/board/agents.md, D77). */
const AGENT_GUIDE = "https://github.com/BirdWatchOS/factory/blob/main/docs/board/agents.md";

/** "* read post\neng/ read post label" -> grant entries. */
function parseGrants(text: string): Array<{ channel: string; can: Permission[] }> {
  const out: Array<{ channel: string; can: Permission[] }> = [];
  for (const line of text.split("\n")) {
    const words = line
      .trim()
      .split(/[\s,:]+/)
      .filter(Boolean);
    if (words.length === 0) continue;
    const [channel, ...can] = words as [string, ...string[]];
    const bad = can.find((p) => !(PERMISSIONS as readonly string[]).includes(p));
    if (bad) throw new Error(`"${bad}" is not a permission. Use ${PERMISSIONS.join(", ")}.`);
    if (can.length === 0) throw new Error(`Give at least one permission for ${channel}.`);
    out.push({ channel, can: can as Permission[] });
  }
  if (out.length === 0) throw new Error("Give at least one line, such as: * read post");
  return out;
}

function CopyRow({
  label,
  value,
  onCopy,
}: {
  label: string;
  value: string;
  onCopy: (text: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-24 shrink-0 text-muted-foreground text-xs">{label}</span>
      <code className="min-w-0 flex-1 truncate rounded-md bg-code px-2 py-1 font-mono text-xs">
        {value}
      </code>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={`Copy ${label}`}
        onClick={() => onCopy(value)}
      >
        <CopyIcon />
      </Button>
    </div>
  );
}

function Card({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-sm">{title}</h2>
          {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Settings() {
  const { board } = Route.useParams();
  const me = useQuery(api.board.me, {});
  const people = useQuery(api.people.list, {});
  const tokens = useQuery(api.people.tokens, {});
  const actors = useQuery(api.board.actors, {});
  const addPerson = useAction(api.people.addPerson);
  const setRole = useMutation(api.people.setRole);
  const createToken = useAction(api.people.createToken);
  const revokeToken = useMutation(api.people.revokeToken);
  const [prompt, setPrompt] = useState<PromptRequest | null>(null);
  const [shown, setShown] = useState<{ token: string; principal: string } | null>(null);
  const owner = me?.role === "owner";
  const origin =
    typeof window === "undefined" ? "https://factory.birdwatch.com" : window.location.origin;
  const base = `${origin}/api/v1`;
  const mcp = `${origin}/mcp`;

  const revoke = (id: Id<"tokens">, name: string) =>
    setPrompt({
      title: `Revoke ${name}?`,
      description: "Anything using this token stops working at once.",
      submit: "Revoke",
      destructive: true,
      fields: [],
      run: () => revokeToken({ id }),
    });

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text);
    toastManager.add({ type: "success", title: "Copied" });
  };

  const personal = (tokens ?? []).filter((t) => t.kind === "person" && !t.revokedAt);
  const services = (tokens ?? []).filter((t) => t.kind === "service" && !t.revokedAt);

  return (
    <Page title="Settings" subtitle={`Board ${board}`}>
      <div className="mx-auto max-w-3xl space-y-4 p-4">
        <Card
          title="Connect an agent"
          hint={
            <>
              Coding agents use the board through its MCP server, with a personal token. Give your
              agent the{" "}
              <a
                className="underline underline-offset-2"
                href={AGENT_GUIDE}
                target="_blank"
                rel="noreferrer"
              >
                setup guide
              </a>
              : it installs the Factory plugin for Claude Code or Codex. A profile names the agent,
              so its work shows as “claude via you”. Scripts can call the HTTP API.
            </>
          }
        >
          <div className="space-y-2 text-sm">
            <CopyRow label="Setup guide" value={AGENT_GUIDE} onCopy={copy} />
            <CopyRow label="MCP server" value={mcp} onCopy={copy} />
            <CopyRow label="HTTP API" value={base} onCopy={copy} />
            <pre className="overflow-x-auto rounded-md bg-code p-3 font-mono text-xs leading-relaxed">{`export FACTORY_TOKEN=fpt_…   # a personal token from below
curl -s -H "Authorization: Bearer $FACTORY_TOKEN" -H "X-Board-Profile: claude" \\
  ${base}/boards/${board}/tasks
curl -s -X POST -H "Authorization: Bearer $FACTORY_TOKEN" -H "X-Board-Profile: claude" \\
  -H "Content-Type: application/json" -d '{"wait": 20}' \\
  ${base}/boards/${board}/tasks/claim`}</pre>
          </div>
        </Card>

        <Card
          title="Personal tokens"
          hint="A personal token acts as you. Give one to each agent you run; set X-Board-Profile to tell them apart."
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setPrompt({
                  title: "New personal token",
                  description: "The token is shown once. Store it where your agent can read it.",
                  submit: "Make token",
                  fields: [
                    { name: "name", label: "Name", placeholder: "laptop claude", required: true },
                  ],
                  run: async ({ name }) =>
                    setShown(await createToken({ kind: "person", name: (name ?? "").trim() })),
                })
              }
            >
              <PlusIcon /> New token
            </Button>
          }
        >
          <TokenList rows={personal} onRevoke={revoke} empty="No personal tokens yet." />
        </Card>

        {owner ? (
          <Card
            title="Service keys"
            hint="A service key acts as a service, such as service:ci, with only the rights you list."
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setPrompt({
                    title: "New service key",
                    description: "The key is shown once.",
                    submit: "Make key",
                    fields: [
                      {
                        name: "name",
                        label: "Service name",
                        placeholder: "ci",
                        required: true,
                        hint: "Lowercase letters, digits and dashes.",
                      },
                      {
                        name: "can",
                        label: "Rights",
                        multiline: true,
                        required: true,
                        defaultValue: "* read post",
                        hint: "One line per channel: the channel (* for all, eng/ for a subtree), then read, post, react, label or manage.",
                      },
                    ],
                    run: async ({ name, can }) =>
                      setShown(
                        await createToken({
                          kind: "service",
                          name: (name ?? "").trim(),
                          can: parseGrants(can ?? ""),
                        }),
                      ),
                  })
                }
              >
                <PlusIcon /> New key
              </Button>
            }
          >
            <TokenList rows={services} onRevoke={revoke} empty="No service keys yet." />
          </Card>
        ) : null}

        <Card
          title="People"
          hint="Owners can do everything. Members can read, post, react and label, and work on tasks."
          action={
            owner ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setPrompt({
                    title: "Add a person",
                    description:
                      "Give them the email and password yourself. They can change the password after signing in.",
                    submit: "Add person",
                    fields: [
                      { name: "name", label: "Name", required: true },
                      { name: "email", label: "Email", required: true },
                      {
                        name: "password",
                        label: "First password",
                        required: true,
                        hint: "At least 12 characters.",
                      },
                    ],
                    run: async (v) => {
                      const added = await addPerson({
                        name: (v.name ?? "").trim(),
                        email: (v.email ?? "").trim(),
                        password: v.password ?? "",
                        role: "member",
                      });
                      toastManager.add({ type: "success", title: `Added @${added.handle}` });
                    },
                  })
                }
              >
                <PlusIcon /> Add person
              </Button>
            ) : null
          }
        >
          <ul className="divide-y">
            {(people ?? []).map((p) => (
              <li key={p.handle} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground">@{p.handle}</span>
                {p.email ? <span className="text-muted-foreground text-xs">{p.email}</span> : null}
                <span className="flex-1" />
                <Badge variant={p.role === "owner" ? "info" : "secondary"}>{p.role}</Badge>
                {owner && p.handle !== me?.handle ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={async () => {
                      try {
                        await setRole({
                          handle: p.handle,
                          role: p.role === "owner" ? "member" : "owner",
                        });
                      } catch (e) {
                        toastManager.add({ type: "error", title: errorText(e) });
                      }
                    }}
                  >
                    Make {p.role === "owner" ? "member" : "owner"}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Your password">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setPrompt({
                title: "Change your password",
                description: "Other signed-in browsers are signed out.",
                submit: "Change password",
                fields: [
                  { name: "current", label: "Current password", required: true },
                  {
                    name: "next",
                    label: "New password",
                    required: true,
                    hint: "At least 12 characters.",
                  },
                ],
                run: async (v) => {
                  const { error } = await authClient.changePassword({
                    currentPassword: v.current ?? "",
                    newPassword: v.next ?? "",
                    revokeOtherSessions: true,
                  });
                  if (error) throw new Error(error.message ?? "Could not change the password.");
                  toastManager.add({ type: "success", title: "Password changed" });
                },
              })
            }
          >
            Change password
          </Button>
        </Card>

        <Card title="Actors" hint="Every person, agent and service that has acted on the board.">
          <ul className="divide-y">
            {(actors ?? [])
              .toSorted((a, b) => b.lastSeenAt - a.lastSeenAt)
              .map((a) => (
                <li key={a.actor} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <code className="font-mono text-xs">{a.actor}</code>
                  <Badge variant="outline">{a.kind}</Badge>
                  <span className="flex-1" />
                  <span className="text-muted-foreground text-xs">
                    last seen <TimeAgo at={a.lastSeenAt} />
                  </span>
                </li>
              ))}
          </ul>
        </Card>
      </div>
      <PromptDialog request={prompt} onClose={() => setPrompt(null)} />
      <Dialog open={shown !== null} onOpenChange={(o) => !o && setShown(null)}>
        {shown ? (
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>Copy your token now</DialogTitle>
              <DialogDescription>
                It acts as {shown.principal}. Factory keeps only a hash, so it cannot show it again.
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <code className="block break-all rounded-md bg-code p-3 font-mono text-xs">
                {shown.token}
              </code>
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" onClick={() => copy(shown.token)}>
                <CopyIcon /> Copy
              </Button>
              <Button onClick={() => setShown(null)}>Done</Button>
            </DialogFooter>
          </DialogPopup>
        ) : null}
      </Dialog>
    </Page>
  );
}

function TokenList({
  rows,
  onRevoke,
  empty,
}: {
  rows: Array<{
    id: Id<"tokens">;
    name: string;
    principal: string;
    hint: string;
    createdAt: number;
    lastUsedAt: number | null;
    can: Array<{ channel: string; can: string[] }> | null;
  }>;
  onRevoke: (id: Id<"tokens">, name: string) => void;
  empty: string;
}) {
  if (rows.length === 0) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <ul className="divide-y">
      {rows.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
          <span className="font-medium">{t.name}</span>
          <code className="font-mono text-muted-foreground text-xs">…{t.hint}</code>
          <span className="text-muted-foreground text-xs">{t.principal}</span>
          {t.can ? (
            <span className="font-mono text-muted-foreground text-xs">
              {t.can.map((g) => `${g.channel}: ${g.can.join(" ")}`).join("; ")}
            </span>
          ) : null}
          <span className="flex-1" />
          <span className="text-muted-foreground text-xs">
            {t.lastUsedAt ? (
              <>
                used <TimeAgo at={t.lastUsedAt} />
              </>
            ) : (
              "never used"
            )}
          </span>
          <Button size="xs" variant="ghost" onClick={() => onRevoke(t.id, t.name)}>
            Revoke
          </Button>
        </li>
      ))}
    </ul>
  );
}
