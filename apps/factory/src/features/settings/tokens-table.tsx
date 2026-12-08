// Personal tokens or service keys, as a table: what it is, its access, the last four characters
// of the key, when it was made and last used, and Revoke. In a narrow window the key and its
// age fold under the name, and on a phone each token is a card (SETTINGS_TABLE). A revoked token
// keeps full contrast: a badge and a struck-through name say it.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/table";

import { Chip } from "~/components/chip";
import { RelativeTime } from "~/components/time";

import type { TokenRow } from "./queries";
import { GrantList } from "./service-key-dialog";
import { SETTINGS_TABLE } from "./settings-section";

export function TokensTable({
  tokens,
  kind,
  onRevoke,
}: {
  tokens: readonly TokenRow[];
  kind: "person" | "service";
  onRevoke: (token: TokenRow) => void;
}) {
  const what = kind === "service" ? "key" : "token";
  const prefix = kind === "service" ? "fsk_" : "fpt_";
  return (
    <div className={SETTINGS_TABLE.container}>
      <Table className={SETTINGS_TABLE.table}>
        <TableHeader className={SETTINGS_TABLE.header}>
          <TableRow>
            <TableHead>{kind === "service" ? "Service" : "Name"}</TableHead>
            {kind === "service" ? <TableHead>Access</TableHead> : null}
            <TableHead className={SETTINGS_TABLE.wide}>Key</TableHead>
            <TableHead className={SETTINGS_TABLE.wide}>Created</TableHead>
            <TableHead>Last used</TableHead>
            <TableHead className={SETTINGS_TABLE.actions}>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className={SETTINGS_TABLE.body}>
          {tokens.map((token) => {
            const revoked = token.revokedAt !== null;
            return (
              <TableRow className={SETTINGS_TABLE.row} key={token.id}>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.main, "max-w-56")}>
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        "truncate font-normal text-sm",
                        revoked ? "text-muted-foreground line-through" : "text-foreground",
                      )}
                    >
                      {kind === "service" ? token.principal : token.name}
                    </span>
                    {revoked ? <Chip tone="neutral">Revoked</Chip> : null}
                  </div>
                  <span
                    className={cn("block truncate text-muted-foreground", SETTINGS_TABLE.folded)}
                  >
                    <code className="font-mono">
                      {prefix}…{token.hint}
                    </code>{" "}
                    · created <RelativeTime at={token.createdAt} />
                  </span>
                </TableCell>
                {kind === "service" ? (
                  <TableCell
                    className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line, "whitespace-normal")}
                  >
                    <div className={SETTINGS_TABLE.lineContent}>
                      {token.can && token.can.length > 0 ? (
                        <GrantList grants={token.can} />
                      ) : (
                        <span className="text-muted-foreground">No access</span>
                      )}
                    </div>
                  </TableCell>
                ) : null}
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide)}>
                  <code className="font-mono text-muted-foreground">
                    {prefix}…{token.hint}
                  </code>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide)}>
                  <span className="text-muted-foreground">
                    <RelativeTime at={token.createdAt} />
                  </span>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line)}>
                  <div className={SETTINGS_TABLE.lineContent}>
                    <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                      Last used
                    </span>
                    <span className="text-muted-foreground">
                      {token.lastUsedAt !== null ? <RelativeTime at={token.lastUsedAt} /> : "—"}
                    </span>
                  </div>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.actions)}>
                  <div className="text-end">
                    {token.revokedAt !== null ? (
                      <span className="text-muted-foreground">
                        Revoked <RelativeTime at={token.revokedAt} />
                      </span>
                    ) : (
                      <Button
                        aria-label={`Revoke ${what} ${kind === "service" ? token.principal : token.name}`}
                        onClick={() => onRevoke(token)}
                        size="compact"
                        variant="ghost-destructive"
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
