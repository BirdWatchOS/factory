// Invitations still waiting for an answer: who, which role, who sent it, when, and when it runs
// out. Resend makes a new link (the old one stops working); Revoke withdraws it. In a narrow
// window who sent it and when fold under the email, and on a phone each invitation is a card
// (SETTINGS_TABLE).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/table";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";
import { formatDistanceStrict } from "date-fns";

import { Chip } from "~/components/chip";
import { RelativeTime } from "~/components/time";
import { formatFull, useTimeZone } from "~/lib/time";

import { ROLE_TEXT } from "./invite-dialog";
import type { InviteRow } from "./queries";
import { SETTINGS_TABLE } from "./settings-section";

/** "in 6 days", or an Expired badge. The full date is in a tooltip. */
function Expiry({ invite }: { invite: InviteRow }) {
  const zone = useTimeZone();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const expired = invite.status === "expired" || invite.expiresAt <= now;
  const label = formatFull(invite.expiresAt, zone);
  if (expired) {
    return (
      <SharedTooltipTrigger label={`Expired ${label}`} render={<Chip tone="warning" />}>
        Expired
      </SharedTooltipTrigger>
    );
  }
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <time
          className="tabular-nums"
          dateTime={new Date(invite.expiresAt).toISOString()}
          suppressHydrationWarning
        />
      }
    >
      {formatDistanceStrict(invite.expiresAt, now, { addSuffix: true })}
    </SharedTooltipTrigger>
  );
}

export function InvitesTable({
  invites,
  resendingId,
  onResend,
  onRevoke,
}: {
  invites: readonly InviteRow[];
  /** The invitation being sent again, for its spinner. */
  resendingId: string | null;
  onResend: (invite: InviteRow) => void;
  onRevoke: (invite: InviteRow) => void;
}) {
  return (
    <div className={SETTINGS_TABLE.container}>
      <Table className={SETTINGS_TABLE.table}>
        <TableHeader className={SETTINGS_TABLE.header}>
          <TableRow>
            <TableHead>Email</TableHead>
            <TableHead>Role</TableHead>
            <TableHead className={SETTINGS_TABLE.wide}>Invited by</TableHead>
            <TableHead className={SETTINGS_TABLE.wide}>
              <span className="block text-right">Sent</span>
            </TableHead>
            <TableHead>Expires</TableHead>
            <TableHead className={SETTINGS_TABLE.actions}>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className={SETTINGS_TABLE.body}>
          {invites.map((invite) => {
            const resending = resendingId === invite.id;
            return (
              <TableRow className={SETTINGS_TABLE.row} key={invite.id}>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.main, "max-w-64")}>
                  <span className="block truncate font-normal text-foreground text-sm">
                    {invite.email}
                  </span>
                  <span
                    className={cn("block truncate text-muted-foreground", SETTINGS_TABLE.folded)}
                  >
                    Invited by {invite.invitedByName} · sent <RelativeTime at={invite.lastSentAt} />
                  </span>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line)}>
                  <div className={SETTINGS_TABLE.lineContent}>
                    <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                      Role
                    </span>
                    {ROLE_TEXT[invite.role].label}
                  </div>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide)}>
                  <span className="text-muted-foreground">{invite.invitedByName}</span>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.wide)}>
                  <span className="block text-right text-xs text-muted-foreground tabular-nums">
                    <RelativeTime at={invite.lastSentAt} />
                  </span>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.line)}>
                  <div className={SETTINGS_TABLE.lineContent}>
                    <span aria-hidden="true" className={SETTINGS_TABLE.cardLabel}>
                      Expires
                    </span>
                    <span className="text-muted-foreground">
                      <Expiry invite={invite} />
                    </span>
                  </div>
                </TableCell>
                <TableCell className={cn(SETTINGS_TABLE.cell, SETTINGS_TABLE.actions)}>
                  <div className="flex items-center justify-end gap-1">
                    <SharedTooltipTrigger
                      label="Email a new link. The old link stops working."
                      render={
                        <Button
                          aria-label={`Resend the invitation to ${invite.email}`}
                          disabled={resending}
                          onClick={() => onResend(invite)}
                          size="compact"
                          variant="outline"
                        />
                      }
                    >
                      {resending ? <Spinner /> : null}
                      Resend
                    </SharedTooltipTrigger>
                    <Button
                      aria-label={`Revoke the invitation to ${invite.email}`}
                      onClick={() => onRevoke(invite)}
                      size="compact"
                      variant="ghost-destructive"
                    >
                      Revoke
                    </Button>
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
