// The Sign-ins part of a server's card: what the server is signed in to. GitHub is for private
// repos and for pushing; Claude Code and Codex are the coding agents, and one of them is enough.
// Each has one button: Sign in, Continue while a sign-in waits for the person, or Sign out.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useId } from "react";

import { ACCOUNT_KINDS, ACCOUNT_NAME, accountAction, accountStatusText } from "./code-servers";
import { useSignOut } from "./mutations";
import type { AccountKind, CodeServerRow, ServerAccount, ServerState } from "./queries";

function AccountRow({
  server,
  kind,
  account,
  hint,
  onSignIn,
}: {
  server: Pick<CodeServerRow, "id" | "name">;
  kind: AccountKind;
  account: ServerAccount;
  /** What the account is for, under its name. */
  hint?: string;
  onSignIn: (kind: AccountKind) => void;
}) {
  const signOut = useSignOut();
  const name = ACCOUNT_NAME[kind];
  const action = accountAction(account);
  return (
    <li className="flex items-center justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-medium text-foreground">{name}</span>
          <span className="min-w-0 break-words text-muted-foreground text-xs">
            {accountStatusText(account)}
          </span>
        </p>
        {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
      </div>
      {action === "sign_out" ? (
        <Button
          aria-label={`Sign out of ${name} on ${server.name}`}
          disabled={signOut.isPending}
          onClick={() => signOut.mutate({ id: server.id, kind })}
          size="compact"
          variant="ghost"
        >
          {signOut.isPending ? <Spinner /> : null}
          Sign out
        </Button>
      ) : (
        <Button
          aria-label={
            action === "continue"
              ? `Continue signing in to ${name} on ${server.name}`
              : `Sign in to ${name} on ${server.name}`
          }
          onClick={() => onSignIn(kind)}
          size="compact"
          variant="outline"
        >
          {action === "continue" ? "Continue" : "Sign in"}
        </Button>
      )}
    </li>
  );
}

export function ServerSignIns({
  server,
  accounts,
  onSignIn,
}: {
  server: Pick<CodeServerRow, "id" | "name">;
  accounts: ServerState["accounts"];
  /** Opens the sign-in dialog for one account, starting a sign-in or continuing the one that waits. */
  onSignIn: (kind: AccountKind) => void;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="px-3 py-3 sm:px-4">
      <h4 className="font-medium text-muted-foreground text-xs" id={titleId}>
        Sign-ins
      </h4>
      <ul className="mt-1 flex flex-col">
        {ACCOUNT_KINDS.map((kind) => (
          <AccountRow
            account={accounts[kind]}
            hint={kind === "github" ? "For private repos and to push." : undefined}
            key={kind}
            kind={kind}
            onSignIn={onSignIn}
            server={server}
          />
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">One coding agent is enough.</p>
    </section>
  );
}
