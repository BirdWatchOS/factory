// Changes your password: the current one, then the new one twice. Every other browser signed in
// to your account is signed out.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { type FormEvent, useState } from "react";

import { authErrorText, thrownAuthErrorText } from "~/features/auth/auth-errors";
import { fieldAria, FormField, useFocusFirstInvalid } from "~/features/auth/form-field";
import { PasswordInput } from "~/features/auth/password-input";
import { confirmProblem, PASSWORD_MIN, passwordProblem } from "~/features/auth/password-rules";
import { authClient } from "~/lib/auth-client";

const FALLBACK = "Could not change the password.";

export function PasswordForm({ email }: { email: string | null }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [currentError, setCurrentError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const currentProblem =
    currentError ?? (submitted && current.length === 0 ? "Enter your current password." : null);
  const nextProblem =
    submitted && next.length > 0 && next === current
      ? "Choose a password different from the current one."
      : submitted
        ? passwordProblem(next)
        : null;
  const confirmError =
    confirmProblem(next, confirm) ??
    (submitted && confirm.length === 0 ? "Type the new password again." : null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (pending) return;
    if (
      current.length === 0 ||
      next === current ||
      passwordProblem(next) ||
      confirmProblem(next, confirm) ||
      !confirm
    ) {
      focusFirstInvalid();
      return;
    }
    setPending(true);
    setError(null);
    setCurrentError(null);
    try {
      const { error: failed } = await authClient.changePassword({
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: true,
      });
      setPending(false);
      if (failed) {
        if (failed.code === "INVALID_PASSWORD") {
          setCurrentError("That is not your current password.");
          focusFirstInvalid();
        } else setError(authErrorText(failed, FALLBACK));
        return;
      }
    } catch (cause) {
      setPending(false);
      setError(thrownAuthErrorText(cause, FALLBACK));
      return;
    }
    setCurrent("");
    setNext("");
    setConfirm("");
    setSubmitted(false);
    toastManager.add({
      type: "success",
      title: "Password changed",
      description: "Other browsers signed in to your account are signed out.",
    });
  }

  return (
    <form
      className="flex max-w-sm flex-col gap-4"
      noValidate
      onSubmit={(event) => void submit(event)}
      ref={formRef}
    >
      {/* Lets password managers file the new password under the right account. */}
      {email ? (
        <input
          autoComplete="username"
          className="hidden"
          name="username"
          readOnly
          type="email"
          value={email}
        />
      ) : null}
      <FormField error={currentProblem} id="current-password" label="Current password">
        <PasswordInput
          {...fieldAria("current-password", { error: currentProblem })}
          autoComplete="current-password"
          id="current-password"
          name="current-password"
          onChange={(event) => {
            setCurrent(event.currentTarget.value);
            setCurrentError(null);
          }}
          value={current}
        />
      </FormField>
      <FormField
        error={nextProblem}
        hint={`At least ${PASSWORD_MIN} characters`}
        hintMet={passwordProblem(next) === null}
        id="new-password"
        label="New password"
      >
        <PasswordInput
          {...fieldAria("new-password", { error: nextProblem, hint: true })}
          autoComplete="new-password"
          id="new-password"
          name="new-password"
          onChange={(event) => setNext(event.currentTarget.value)}
          value={next}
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
      <div>
        <Button disabled={pending} size="compact" type="submit">
          {pending ? <Spinner /> : null}
          Change password
        </Button>
      </div>
    </form>
  );
}
