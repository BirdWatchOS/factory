// Invites people by email (owners only). Several addresses can go at once: separated by commas,
// spaces or new lines, or pasted from a sheet. Each gets a link that works once, for 7 days, to
// choose their name and password (routes/invite.$token.tsx). One toast sums up what was sent.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import {
  Radio,
  RadioGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/radio-group";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { CircleAlertIcon } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useState } from "react";

import { fieldAria, FormField, useFocusFirstInvalid } from "~/features/auth/form-field";
import { errorCode, errorText } from "~/lib/board";

import { emailsProblem, parseEmails } from "./invite-emails";
import { useInvite } from "./mutations";
import type { Role } from "./queries";

export const ROLE_TEXT: Record<Role, { label: string; description: string }> = {
  member: {
    label: "Member",
    description: "Reads, posts, reacts and labels in every channel, and works on tasks.",
  },
  owner: {
    label: "Owner",
    description: "Everything a member does, plus inviting people, roles and service keys.",
  },
};

interface Failure {
  email: string;
  reason: string;
}

function people(count: number): string {
  return `${count} ${count === 1 ? "person" : "people"}`;
}

export function InviteDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const invite = useInvite();
  const [emails, setEmails] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [failures, setFailures] = useState<readonly Failure[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** While sending: how many of the addresses have an answer. */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();
  const sending = progress !== null;
  const count = parseEmails(emails).length;

  const reset = () => {
    setEmails("");
    setRole("member");
    setEmailError(null);
    setFailures([]);
    setError(null);
  };

  const changeOpen = (next: boolean) => {
    if (sending) return;
    if (!next) reset();
    onOpenChange(next);
  };

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (sending) return;
    const addresses = parseEmails(emails);
    const problem = emailsProblem(addresses);
    if (problem) {
      setEmailError(problem);
      focusFirstInvalid();
      return;
    }
    setEmailError(null);
    setFailures([]);
    setError(null);

    // One at a time, so the email service is not asked for many at once.
    const sent: string[] = [];
    const failed: (Failure & { code: string | null })[] = [];
    setProgress({ done: 0, total: addresses.length });
    for (const address of addresses) {
      try {
        const result = await invite.mutateAsync({ email: address, role });
        sent.push(result.email);
      } catch (cause) {
        failed.push({ email: address, reason: errorText(cause), code: errorCode(cause) });
      }
      setProgress({ done: sent.length + failed.length, total: addresses.length });
    }
    setProgress(null);

    if (failed.length === 0) {
      toastManager.add({
        type: "success",
        title:
          sent.length === 1
            ? `Invitation sent to ${sent[0]}`
            : `Invitations sent to ${people(sent.length)}`,
        description:
          sent.length === 1
            ? "The link in the email works for 7 days."
            : `${sent.join(", ")}. Each link works for 7 days.`,
      });
      reset();
      onOpenChange(false);
      return;
    }

    // What failed stays in the field, so it can be fixed and sent again.
    setEmails(failed.map((failure) => failure.email).join("\n"));
    if (addresses.length === 1) {
      const only = failed[0]!;
      if (only.code === "conflict") {
        setEmailError(only.reason);
        focusFirstInvalid();
      } else {
        setError(only.reason);
      }
      return;
    }
    setFailures(failed.map(({ email, reason }) => ({ email, reason })));
    toastManager.add({
      type: sent.length > 0 ? "warning" : "error",
      title:
        sent.length > 0
          ? `Sent ${sent.length} of ${addresses.length} invitations`
          : "No invitations were sent",
      description: [
        sent.length > 0 ? `Sent to ${sent.join(", ")}.` : null,
        `Not sent to ${failed.map((failure) => failure.email).join(", ")}.`,
      ]
        .filter(Boolean)
        .join(" "),
    });
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends, as in a one-line field; Shift+Enter starts a new line.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  };

  return (
    <Dialog onOpenChange={changeOpen} open={open}>
      <DialogPopup className="max-w-md" closeButtonSize="icon-sm">
        <form
          className="contents"
          noValidate
          onSubmit={(event) => void submit(event)}
          ref={formRef}
        >
          <DialogHeader>
            <DialogTitle>Invite people</DialogTitle>
            <DialogDescription>
              We email each person a link to join. They choose their own name and password. A link
              works once, for 7 days.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <FormField
                error={emailError}
                hint="Separate several with commas or new lines, or paste them from a sheet."
                id="invite-emails"
                label="Email addresses"
              >
                <Textarea
                  {...fieldAria("invite-emails", { error: emailError, hint: true })}
                  autoComplete="off"
                  // The dialog's first field takes the keyboard when it opens.
                  autoFocus
                  id="invite-emails"
                  inputMode="email"
                  onChange={(event) => {
                    setEmails(event.currentTarget.value);
                    setEmailError(null);
                  }}
                  onKeyDown={onKeyDown}
                  placeholder="jane@example.com, sam@example.com"
                  readOnly={sending}
                  rows={2}
                  spellCheck={false}
                  value={emails}
                  size="default"
                />
              </FormField>
              <div className="flex flex-col gap-2">
                <span className="font-medium text-sm" id="invite-role-label">
                  Role
                </span>
                <RadioGroup
                  aria-labelledby="invite-role-label"
                  disabled={sending}
                  onValueChange={(value) => {
                    if (value === "member" || value === "owner") setRole(value);
                  }}
                  value={role}
                >
                  {(["member", "owner"] as const).map((option) => (
                    <label
                      className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/70 p-3 transition-colors hover:bg-accent/30 has-data-checked:border-primary/40 has-data-checked:bg-primary/4"
                      key={option}
                    >
                      <Radio className="mt-0.5" value={option} />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="font-medium text-sm">{ROLE_TEXT[option].label}</span>
                        <span className="text-muted-foreground text-xs">
                          {ROLE_TEXT[option].description}
                        </span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              </div>
              {failures.length > 0 ? (
                <Alert role="alert" variant="error">
                  <CircleAlertIcon />
                  <AlertDescription>
                    <p>These were not sent. They are left in the field to fix or send again.</p>
                    <ul className="flex flex-col gap-0.5">
                      {failures.map((failure) => (
                        <li key={failure.email}>
                          <span className="font-normal">{failure.email}</span>: {failure.reason}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}
              {error ? (
                <Alert role="alert" variant="error">
                  <CircleAlertIcon />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose disabled={sending} render={<Button variant="outline" size="default" />}>
              Cancel
            </DialogClose>
            <Button
              size="default"
              variant="default"
              disabled={sending || count === 0}
              type="submit"
            >
              {sending ? <Spinner /> : null}
              {progress && progress.total > 1
                ? `Sending ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
                : count > 1
                  ? `Send ${count} invitations`
                  : "Send invitation"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
