// The invite page's body: who invited you, then your name and a password. Accepting makes the
// account (invites.accept), signs in with it, and opens the board. Expired, used and revoked
// invitations get their own state instead of the form. The lookup names the email, the inviter
// and the role only for a valid invitation, so every other state does without them.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { convexQuery } from "@convex-dev/react-query";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import {
  BanIcon,
  CircleCheckIcon,
  ClockIcon,
  LinkIcon,
  LogOutIcon,
  UserCheckIcon,
} from "lucide-react";
import { type FormEvent, useState } from "react";

import { useBoardAction } from "~/data/mutations";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { errorCode, errorText } from "~/lib/board";
import { signOutOfFactory } from "~/lib/sign-out";

import { fieldAria, FormField, useFocusFirstInvalid } from "./form-field";
import { PasswordInput } from "./password-input";
import { confirmProblem, PASSWORD_MIN, passwordProblem } from "./password-rules";
import { StandaloneMessage, StandalonePageHeader } from "./standalone-page";

export type InviteLookup = FunctionReturnType<typeof api.invites.lookup>;
type Invite = NonNullable<InviteLookup>;
type Unusable = "invalid" | "used" | "expired" | "revoked" | "account-exists";
type Role = NonNullable<Invite["role"]>;

/** What the form shows, from a valid invitation. */
interface OpenInvite {
  email: string;
  invitedByName: string;
  role: Role;
}

/** The form's details, when the lookup says the invitation can be accepted. */
function openInvite(invite: Invite | null | undefined): OpenInvite | null {
  if (!invite || invite.status !== "valid") return null;
  const { email, invitedByName, role } = invite;
  if (!email || !invitedByName || !role) return null;
  return { email, invitedByName, role };
}

/** The public invite lookup, shared by the route loader and the page. Needs no sign-in. */
export function inviteQuery(token: string) {
  return convexQuery(api.invites.lookup, { token });
}

const UNUSABLE_CODES: Record<string, Unusable> = {
  invite_not_found: "invalid",
  invite_used: "used",
  invite_expired: "expired",
  invite_revoked: "revoked",
  conflict: "account-exists",
};

function roleText(role: Role): string {
  return role === "owner" ? "an owner" : "a member";
}

const ASK_FOR_A_NEW_LINK = "Ask the person who invited you for a new link.";

function InviteUnusable({ state, email }: { state: Unusable; email: string | null }) {
  const signIn = (
    <Button render={<Link search={email ? { email } : {}} to="/sign-in" />} size="default">
      Go to sign in
    </Button>
  );
  switch (state) {
    case "used":
      return (
        <StandaloneMessage
          description={
            <>
              An account was already made with it
              {email ? (
                <>
                  {" "}
                  for <span className="font-normal text-foreground">{email}</span>
                </>
              ) : null}
              . Sign in with that email and the password chosen then.
            </>
          }
          icon={CircleCheckIcon}
          title="This invitation was already used"
        >
          {signIn}
        </StandaloneMessage>
      );
    case "account-exists":
      return (
        <StandaloneMessage
          description={
            <>
              {email ? <span className="font-normal text-foreground">{email}</span> : "This email"}{" "}
              already has a Factory account. Sign in with it, or reset its password if you forgot
              it.
            </>
          }
          icon={UserCheckIcon}
          title="You already have an account"
        >
          {signIn}
          <Button
            render={<Link search={email ? { email } : {}} to="/forgot-password" />}
            variant="ghost"
            size="default"
          >
            Reset password
          </Button>
        </StandaloneMessage>
      );
    case "expired":
      return (
        <StandaloneMessage
          description={`Invitations work for 7 days. ${ASK_FOR_A_NEW_LINK}`}
          icon={ClockIcon}
          title="This invitation has expired"
          tone="warning"
        >
          {signIn}
        </StandaloneMessage>
      );
    case "revoked":
      return (
        <StandaloneMessage
          description={`It was withdrawn, so the link no longer works. ${ASK_FOR_A_NEW_LINK}`}
          icon={BanIcon}
          title="This invitation was revoked"
          tone="error"
        >
          {signIn}
        </StandaloneMessage>
      );
    case "invalid":
      return (
        <StandaloneMessage
          description="Check that you opened the whole link from the email. If it still does not work, ask the person who invited you to send a new invitation."
          icon={LinkIcon}
          title="This invitation link is not valid"
          tone="warning"
        >
          {signIn}
        </StandaloneMessage>
      );
  }
}

/** A signed-in visitor: accepting would replace their session, so they sign out first. */
function SignedInNotice({ email }: { email: string }) {
  const [pending, setPending] = useState(false);
  return (
    <StandaloneMessage
      description={
        <>
          This invitation is for <span className="font-normal text-foreground">{email}</span>. You
          are signed in to another account in this browser. Sign out to accept it.
        </>
      }
      icon={LogOutIcon}
      title="You're already signed in"
    >
      <Button
        disabled={pending}
        onClick={async () => {
          setPending(true);
          await signOutOfFactory().catch(() => undefined);
          window.location.reload();
        }}
        size="default"
      >
        {pending ? <Spinner /> : null}
        Sign out and continue
      </Button>
      <Button render={<a href="/board" />} variant="ghost" size="default">
        Go to the board
      </Button>
    </StandaloneMessage>
  );
}

export function InviteAccept({ token, signedIn }: { token: string; signedIn: boolean }) {
  const { data: live } = useSuspenseQuery(inviteQuery(token));
  // The lookup is live, and accepting marks the invitation used before the account exists. Keep
  // what the page first showed, so the form does not flip to "already used" mid-accept.
  const [first] = useState(live);
  const invite = live ?? first;
  const [firstOpen] = useState(() => openInvite(live));
  const details = openInvite(invite) ?? firstOpen;
  const [phase, setPhase] = useState<
    { step: "form" } | { step: "signing-in" } | { step: "joined"; email: string }
  >({ step: "form" });
  const [unusable, setUnusable] = useState<Unusable | null>(null);
  const accept = useBoardAction(api.invites.accept, { errorToast: false });
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (phase.step === "signing-in") {
    return (
      <StandaloneMessage
        description="Your account is ready. Opening the board…"
        icon={CircleCheckIcon}
        status
        title="Signing you in"
        tone="success"
      >
        <Spinner aria-hidden="true" className="mx-auto" size="md" tone="muted" />
      </StandaloneMessage>
    );
  }
  if (phase.step === "joined") {
    return (
      <StandaloneMessage
        description={
          <>
            Your account for <span className="font-normal text-foreground">{phase.email}</span> is
            ready, but signing in did not finish. Sign in with the password you just chose.
          </>
        }
        icon={CircleCheckIcon}
        title="Welcome to Factory"
        tone="success"
      >
        <Button render={<Link search={{ email: phase.email }} to="/sign-in" />} size="default">
          Sign in
        </Button>
      </StandaloneMessage>
    );
  }

  // Before the first submit the live status decides; once accepting starts, only the answer does.
  const state: Unusable | null =
    unusable ??
    (invite === null
      ? "invalid"
      : accept.isPending || invite.status === "valid"
        ? null
        : invite.status);
  if (state || !details) {
    return (
      <InviteUnusable email={details?.email ?? invite?.email ?? null} state={state ?? "invalid"} />
    );
  }
  if (signedIn) return <SignedInNotice email={details.email} />;

  const nameError = submitted && name.trim().length === 0 ? "Enter your name." : null;
  const passwordError = submitted ? passwordProblem(password) : null;
  const confirmError =
    confirmProblem(password, confirm) ??
    (submitted && confirm.length === 0 ? "Type the password again." : null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (accept.isPending) return;
    if (
      name.trim().length === 0 ||
      passwordProblem(password) ||
      confirmProblem(password, confirm) ||
      !confirm
    ) {
      focusFirstInvalid();
      return;
    }
    setError(null);
    let email: string;
    try {
      ({ email } = await accept.mutateAsync({ token, name: name.trim(), password }));
    } catch (cause) {
      const code = errorCode(cause);
      const known = code ? UNUSABLE_CODES[code] : undefined;
      if (known) setUnusable(known);
      else setError(errorText(cause));
      return;
    }
    setPhase({ step: "signing-in" });
    try {
      const { error: failed } = await authClient.signIn.email({ email, password });
      if (failed) {
        setPhase({ step: "joined", email });
        return;
      }
    } catch {
      setPhase({ step: "joined", email });
      return;
    }
    window.location.assign("/board");
  }

  return (
    <>
      <StandalonePageHeader
        description={`You'll join as ${roleText(details.role)}. Choose the name people see and a password to finish.`}
        title={`${details.invitedByName} invited you to Factory`}
      />
      <form
        className="mt-6 flex flex-col gap-4"
        noValidate
        onSubmit={(event) => void submit(event)}
        ref={formRef}
      >
        <FormField hint="You sign in with this email." id="invite-email" label="Email">
          <Input
            aria-describedby="invite-email-hint"
            autoComplete="username"
            id="invite-email"
            name="email"
            readOnly
            type="email"
            value={details.email}
            size="default"
          />
        </FormField>
        <FormField error={nameError} id="invite-name" label="Your name">
          <Input
            {...fieldAria("invite-name", { error: nameError })}
            autoComplete="name"
            // The form's first editable field takes the keyboard at once.
            autoFocus
            id="invite-name"
            maxLength={100}
            name="name"
            onChange={(event) => setName(event.currentTarget.value)}
            placeholder="Jane Doe"
            value={name}
            size="default"
          />
        </FormField>
        <FormField
          error={passwordError}
          hint={`At least ${PASSWORD_MIN} characters`}
          hintMet={passwordProblem(password) === null}
          id="invite-password"
          label="Password"
        >
          <PasswordInput
            {...fieldAria("invite-password", { error: passwordError, hint: true })}
            autoComplete="new-password"
            id="invite-password"
            name="password"
            onChange={(event) => setPassword(event.currentTarget.value)}
            value={password}
          />
        </FormField>
        <FormField error={confirmError} id="invite-confirm" label="Confirm password">
          <PasswordInput
            {...fieldAria("invite-confirm", { error: confirmError })}
            autoComplete="new-password"
            id="invite-confirm"
            name="confirm"
            onChange={(event) => setConfirm(event.currentTarget.value)}
            value={confirm}
          />
        </FormField>
        {error ? (
          <p className="text-destructive-foreground text-sm" role="alert">
            {error}
          </p>
        ) : null}
        <Button className="mt-2 w-full" disabled={accept.isPending} type="submit" size="default">
          {accept.isPending ? <Spinner /> : null}
          Accept invitation
        </Button>
      </form>
    </>
  );
}
