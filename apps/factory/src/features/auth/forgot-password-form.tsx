// Asks Better Auth to email a reset link. The answer is the same whether or not the email has an
// account, so the page never tells a stranger who has one.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Link } from "@tanstack/react-router";
import { MailCheckIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { authClient } from "~/lib/auth-client";

import { authErrorText, thrownAuthErrorText } from "./auth-errors";
import { fieldAria, FormField } from "./form-field";
import { StandaloneFooter, StandaloneMessage, StandalonePageHeader } from "./standalone-page";

const FALLBACK = "Could not send the reset link.";

export function ForgotPasswordForm({ initialEmail = "" }: { initialEmail?: string }) {
  const [email, setEmail] = useState(initialEmail);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const address = email.trim();
    setPending(true);
    setError(null);
    try {
      const { error: failed } = await authClient.requestPasswordReset({ email: address });
      setPending(false);
      if (failed) {
        setError(authErrorText(failed, FALLBACK));
        return;
      }
      setSentTo(address);
    } catch (cause) {
      setPending(false);
      setError(thrownAuthErrorText(cause, FALLBACK));
    }
  }

  if (sentTo) {
    return (
      <StandaloneMessage
        description={
          <>
            If <span className="font-normal text-foreground">{sentTo}</span> has a Factory account,
            we sent it a link to choose a new password. The link works for 1 hour. Check your spam
            folder if it does not arrive in a few minutes.
          </>
        }
        icon={MailCheckIcon}
        title="Check your email"
        tone="success"
      >
        <Button render={<Link search={{ email: sentTo }} to="/sign-in" />} size="default">
          Back to sign in
        </Button>
        <Button onClick={() => setSentTo(null)} variant="ghost" size="default">
          Use a different email
        </Button>
      </StandaloneMessage>
    );
  }

  return (
    <>
      <StandalonePageHeader
        description="Enter the email you sign in with. We'll send you a link to choose a new password."
        title="Reset your password"
      />
      <form className="mt-6 flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
        <FormField error={error} id="reset-email" label="Email">
          <Input
            {...fieldAria("reset-email", { error })}
            autoComplete="email"
            // The page has one field; it takes the keyboard at once.
            autoFocus
            id="reset-email"
            name="email"
            onChange={(event) => setEmail(event.currentTarget.value)}
            required
            type="email"
            value={email}
            size="default"
          />
        </FormField>
        {error ? (
          <span className="sr-only" role="alert">
            {error}
          </span>
        ) : null}
        <Button className="mt-2 w-full" disabled={pending} type="submit" size="default">
          {pending ? <Spinner /> : null}
          Send reset link
        </Button>
      </form>
      <StandaloneFooter>
        Remembered it?{" "}
        <Link
          className="font-medium text-foreground underline-offset-4 hover:underline"
          search={email.trim() ? { email: email.trim() } : {}}
          to="/sign-in"
        >
          Back to sign in
        </Link>
      </StandaloneFooter>
    </>
  );
}
