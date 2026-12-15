// Email and password sign-in. A full page load follows, so the server rendering and the browser
// both pick up the new session.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { authClient } from "~/lib/auth-client";

import { authErrorText, thrownAuthErrorText } from "./auth-errors";
import { FormField } from "./form-field";
import { PasswordInput } from "./password-input";

const ERROR_ID = "signin-error";

export function SignInForm({
  redirectTo,
  initialEmail = "",
}: {
  /** Where to go once signed in: a path on this site. */
  redirectTo: string;
  initialEmail?: string;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const { error: failed } = await authClient.signIn.email({
        email: email.trim(),
        password,
      });
      if (failed) {
        setPending(false);
        setError(authErrorText(failed, "Could not sign in."));
        return;
      }
    } catch (cause) {
      setPending(false);
      setError(thrownAuthErrorText(cause, "Could not sign in."));
      return;
    }
    window.location.assign(redirectTo);
  }

  const aria = error
    ? ({ "aria-invalid": true, "aria-describedby": ERROR_ID } as const)
    : ({} as const);

  return (
    <form className="mt-6 flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
      <FormField id="email" label="Email">
        <Input
          {...aria}
          autoComplete="email"
          // The page exists to sign in, so the first field takes the keyboard at once.
          autoFocus={initialEmail === ""}
          id="email"
          name="email"
          onChange={(event) => setEmail(event.currentTarget.value)}
          required
          type="email"
          value={email}
          size="default"
        />
      </FormField>
      <FormField
        action={
          <Link
            className="rounded-sm text-muted-foreground text-xs underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
            search={email.trim() ? { email: email.trim() } : {}}
            to="/forgot-password"
          >
            Forgot password?
          </Link>
        }
        id="password"
        label="Password"
      >
        <PasswordInput
          {...aria}
          autoComplete="current-password"
          autoFocus={initialEmail !== ""}
          id="password"
          name="password"
          onChange={(event) => setPassword(event.currentTarget.value)}
          required
          value={password}
        />
      </FormField>
      {error ? (
        <p className="text-destructive-foreground text-sm" id={ERROR_ID} role="alert">
          {error}
        </p>
      ) : null}
      <Button className="mt-2 w-full" disabled={pending} type="submit" size="default">
        {pending ? <Spinner /> : null}
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
