// Personal tokens or service keys, as a table: what it is, its access, the last four characters
// of the key, when it was made and last used, and Revoke. In a narrow window the key and its
// age fold under the name, and on a phone each token is a card (SETTINGS_TABLE). A revoked token
// keeps full contrast: a badge and a struck-through name say it.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/table";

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
          <TableRow className="hover:bg-transparent">
            <TableHead className={SETTINGS_TABLE.head}>
              {kind === "service" ? "Service" : "Name"}
            </TableHead>
            {kind === "service" ? (
              <TableHead className={SETTINGS_TABLE.head}>Access</TableHead>
            ) : null}
            <TableHead className={cn(SETTINGS_TABLE.head, SETTINGS_TABLE.wide)}>Key</TableHead>
            <TableHead className={cn(SETTINGS_TABLE.head, SETTINGS_TABLE.wide)}>Created</TableHead>
            <TableHead className={SETTINGS_TABLE.head}>Last used</TableHead>
            <TableHead className={cn(SETTINGS_TABLE.head, SETTINGS_TABLE.actions)}>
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
                        "truncate font-medium text-sm",
                        revoked ? "text-muted-foreground line-through" : "text-foreground",
                      )}
                    >
                      {kind === "service" ? token.principal : token.name}
                    </span>
                    {revoked ? (
                      <Badge size="sm" variant="outline">
                        Revoked
                      </Badge>
                    ) : null}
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
                    {token.can && token.can.length > 0 ? (
                      <GrantList grants={token.can} />
                    ) : (
                      <span className="text-muted-foreground">No access</span>
                    )}
                  </TableCell>
                ) : null}
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide)}>
                  <code className="font-mono text-muted-foreground">
                    {prefix}…{token.hint}
                  </code>
                </TableCell>
                <TableCell
                  className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide, "text-muted-foreground")}
                >
                  <RelativeTime at={token.createdAt} />
                </TableCell>
                <TableCell
                  className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line, "text-muted-foreground")}
                >
                  <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                    Last used
                  </span>
                  {token.lastUsedAt !== null ? <RelativeTime at={token.lastUsedAt} /> : "Never"}
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.actions, "text-end")}>
                  {token.revokedAt !== null ? (
                    <span className="text-muted-foreground">
                      Revoked <RelativeTime at={token.revokedAt} />
                    </span>
                  ) : (
                    <Button
                      aria-label={`Revoke ${what} ${kind === "service" ? token.principal : token.name}`}
                      onClick={() => onRevoke(token)}
                      size="xs"
                      variant="ghost-destructive"
                    >
                      Revoke
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
