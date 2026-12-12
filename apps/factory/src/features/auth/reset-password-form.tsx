// Chooses a new password with the token from a reset email. Better Auth signs out every session of
// the account when it succeeds, so the page sends the person to sign in again.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Link } from "@tanstack/react-router";
import { CircleCheckIcon, LinkIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { authClient } from "~/lib/auth-client";
import { signOutOfFactory } from "~/lib/sign-out";

import { authErrorText, thrownAuthErrorText } from "./auth-errors";
import { fieldAria, FormField, useFocusFirstInvalid } from "./form-field";
import { PasswordInput } from "./password-input";
import { confirmProblem, PASSWORD_MIN, passwordProblem } from "./password-rules";
import { StandaloneMessage, StandalonePageHeader } from "./standalone-page";

const FALLBACK = "Could not change the password.";

/** The state for a reset link that is missing, expired or already used. */
export function ResetLinkInvalid({ reason }: { reason: "missing" | "expired" }) {
  return (
    <StandaloneMessage
      description={
        reason === "missing"
          ? "The link is missing its code. Open the link from the email again, or ask for a new one."
          : "Reset links work for 1 hour and only once. Ask for a new one and use the newest email."
      }
      icon={LinkIcon}
      title={
        reason === "missing" ? "This reset link is not complete" : "This reset link has expired"
      }
      tone="warning"
    >
      <Button render={<Link to="/forgot-password" />} size="default">
        Send a new link
      </Button>
      <Button render={<Link to="/sign-in" />} variant="ghost" size="default">
        Back to sign in
      </Button>
    </StandaloneMessage>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<"changed" | "expired" | null>(null);
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const passwordError = submitted ? passwordProblem(password) : null;
  const confirmError =
    confirmProblem(password, confirm) ??
    (submitted && confirm.length === 0 ? "Type the password again." : null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (pending) return;
    if (passwordProblem(password) || confirmProblem(password, confirm) || !confirm) {
      focusFirstInvalid();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const { error: failed } = await authClient.resetPassword({ newPassword: password, token });
      if (failed) {
        setPending(false);
        if (failed.code === "INVALID_TOKEN") setOutcome("expired");
        else setError(authErrorText(failed, FALLBACK));
        return;
      }
    } catch (cause) {
      setPending(false);
      setError(thrownAuthErrorText(cause, FALLBACK));
      return;
    }
    // The reset ended every session of the account. Clear this browser's cookie too, so the
    // sign-in page does not see a session that no longer works.
    await signOutOfFactory().catch(() => undefined);
    setPending(false);
    setOutcome("changed");
  }

  if (outcome === "expired") return <ResetLinkInvalid reason="expired" />;
  if (outcome === "changed") {
    return (
      <StandaloneMessage
        description="You are signed out everywhere. Sign in with your new password."
        icon={CircleCheckIcon}
        title="Your password is changed"
        tone="success"
      >
        {/* A full load: the session cookie changed. */}
        <Button render={<a href="/sign-in?reset=true" />} size="default">
          Sign in
        </Button>
      </StandaloneMessage>
    );
  }

  return (
    <>
      <StandalonePageHeader
        description="Choose a new password for your Factory account. Every browser signed in to it is signed out."
        title="Choose a new password"
      />
      <form
        className="mt-6 flex flex-col gap-4"
        noValidate
        onSubmit={(event) => void submit(event)}
        ref={formRef}
      >
        <FormField
          error={passwordError}
          hint={`At least ${PASSWORD_MIN} characters`}
          hintMet={passwordProblem(password) === null}
          id="new-password"
          label="New password"
        >
          <PasswordInput
            {...fieldAria("new-password", { error: passwordError, hint: true })}
            autoComplete="new-password"
            // The page has one job; its first field takes the keyboard at once.
            autoFocus
            id="new-password"
            name="new-password"
            onChange={(event) => setPassword(event.currentTarget.value)}
            value={password}
          />
        </FormField>
        <FormField error={confirmError} id="confirm-password" label="Confirm new password">
          <PasswordInput
            {...fieldAria("confirm-password", { error: confirmError })}
            autoComplete="new-password"
            id="confirm-password"
            name="confirm-password"
            onChange={(event) => setConfirm(event.currentTarget.value)}
            value={confirm}
          />
        </FormField>
        {error ? (
          <p className="text-destructive-foreground text-sm" role="alert">
            {error}
          </p>
        ) : null}
        <Button className="mt-2 w-full" disabled={pending} type="submit" size="default">
          {pending ? <Spinner /> : null}
          Change password
        </Button>
      </form>
    </>
  );
}
