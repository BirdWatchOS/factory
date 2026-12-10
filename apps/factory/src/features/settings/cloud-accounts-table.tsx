// Cloud accounts as a table: the name and provider, the project, the zone, the key's service
// account (and the one the machines run as, if set), how many servers use it, and for owners
// Remove, turned off with a reason while servers use it. The account Add server uses is marked
// "New servers go here", on its own line under the name: beside the name it made the first
// column so wide that Remove was pushed out of view. The service account column gives way for
// the same reason: its text is cut short when the other columns need the room. In a narrow
// window the zone and service accounts fold under the name, and on a phone each account is a
// card (SETTINGS_TABLE).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/table";

import { Chip } from "~/components/chip";

import type { CloudAccountRow } from "./queries";
import { SETTINGS_TABLE } from "./settings-section";

function RemoveButton({
  account,
  onRemove,
}: {
  account: CloudAccountRow;
  onRemove: (account: CloudAccountRow) => void;
}) {
  if (account.servers > 0) {
    // aria-disabled, not disabled: it stays focusable and hoverable, so the reason can show.
    return (
      <SharedTooltipTrigger
        label="Delete the servers in this account first."
        render={
          <Button
            aria-disabled="true"
            aria-label={`Remove ${account.name}: delete its servers first`}
            size="compact"
            variant="ghost-destructive"
          />
        }
      >
        Remove
      </SharedTooltipTrigger>
    );
  }
  return (
    <Button
      aria-label={`Remove ${account.name}`}
      onClick={() => onRemove(account)}
      size="compact"
      variant="ghost-destructive"
    >
      Remove
    </Button>
  );
}

export function CloudAccountsTable({
  accounts,
  newServersId,
  onRemove,
}: {
  accounts: readonly CloudAccountRow[];
  /** The account Add server creates new servers in (the oldest), marked in its row. */
  newServersId: CloudAccountRow["id"] | null;
  /** Owners remove an account; without it the table has no Remove column. */
  onRemove?: (account: CloudAccountRow) => void;
}) {
  return (
    <div className={SETTINGS_TABLE.container}>
      <Table className={SETTINGS_TABLE.table}>
        <TableHeader className={SETTINGS_TABLE.header}>
          <TableRow>
            <TableHead>Account</TableHead>
            <TableHead>Project</TableHead>
            <TableHead className={SETTINGS_TABLE.wide}>Zone</TableHead>
            <TableHead className={SETTINGS_TABLE.wide}>Service account</TableHead>
            <TableHead>
              <span className="block text-right">Servers</span>
            </TableHead>
            {onRemove ? (
              <TableHead className={SETTINGS_TABLE.actions}>
                <span className="sr-only">Actions</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody className={SETTINGS_TABLE.body}>
          {accounts.map((account) => (
            <TableRow className={SETTINGS_TABLE.row} key={account.id}>
              <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.main, "max-w-72")}>
                <span className="block truncate font-medium text-foreground text-sm">
                  {account.name}
                </span>
                <span className="block truncate text-muted-foreground">Google Cloud</span>
                {account.id === newServersId ? (
                  <Chip className="mt-1" size="sm" tone="info">
                    New servers go here
                  </Chip>
                ) : null}
                <span className={cn("block truncate text-muted-foreground", SETTINGS_TABLE.folded)}>
                  {account.zone} · {account.clientEmail}
                </span>
              </TableCell>
              <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line)}>
                <div className={SETTINGS_TABLE.lineContent}>
                  <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                    Project
                  </span>
                  <code className="font-mono text-muted-foreground">{account.projectId}</code>
                </div>
              </TableCell>
              <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide)}>
                <span className="text-muted-foreground">{account.zone}</span>
              </TableCell>
              {/* w-full with max-w-0: this column takes the room the others leave, and its text is
                  cut short before Remove leaves the view. */}
              <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide, "w-full max-w-0")}>
                <span className="block truncate text-muted-foreground" title={account.clientEmail}>
                  {account.clientEmail}
                </span>
                {account.vmServiceAccount ? (
                  <span
                    className="block truncate text-muted-foreground"
                    title={account.vmServiceAccount}
                  >
                    Machines run as {account.vmServiceAccount}
                  </span>
                ) : null}
              </TableCell>
              <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line)}>
                <div
                  className={cn(
                    SETTINGS_TABLE.lineContent,
                    "@max-[30rem]/settings-table:justify-end",
                  )}
                >
                  <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                    Servers
                  </span>
                  <span className="block text-right text-muted-foreground tabular-nums">
                    {account.servers}
                  </span>
                </div>
              </TableCell>
              {onRemove ? (
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.actions)}>
                  <div className="text-end">
                    <RemoveButton account={account} onRemove={onRemove} />
                  </div>
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
