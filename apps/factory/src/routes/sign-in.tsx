import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Label } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/label";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { FactoryMark } from "~/components/brand";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string } =>
    typeof search.redirect === "string" ? { redirect: search.redirect } : {},
  beforeLoad: ({ context, search }) => {
    if (context.isAuthenticated) throw redirect({ href: safeRedirect(search.redirect) });
  },
  component: SignIn,
});

function safeRedirect(target: string | undefined): string {
  return target && target.startsWith("/") && !target.startsWith("//") ? target : "/board";
}

function SignIn() {
  const search = Route.useSearch();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const { error: failed } = await authClient.signIn.email({
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
    });
    if (failed) {
      setPending(false);
      setError(failed.message ?? "Could not sign in.");
      return;
    }
    // A full load picks up the new session on the server and in the Convex client.
    window.location.assign(safeRedirect(search.redirect));
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-sidebar px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm space-y-6 rounded-2xl border bg-card p-8 shadow-sm"
      >
        <div className="space-y-2">
          <FactoryMark />
          <h1 className="font-semibold text-lg">Sign in to Factory</h1>
          <p className="text-muted-foreground text-sm">
            Use the email and password an owner gave you.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </div>
        {error ? <p className="text-destructive-foreground text-sm">{error}</p> : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </main>
  );
}
