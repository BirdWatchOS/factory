// What a page shows to someone signed in whom an owner has not added to Factory yet.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";

import { authClient } from "~/lib/auth-client";

async function signOut() {
  await authClient.signOut();
  window.location.assign("/sign-in");
}

export function NoProfile() {
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center" id="main" tabIndex={-1}>
      <div className="max-w-sm space-y-3">
        <h1 className="font-semibold text-lg">No Factory profile</h1>
        <p className="text-muted-foreground text-sm">
          You are signed in, but an owner has not added you to Factory yet.
        </p>
        <Button onClick={() => void signOut()} variant="outline">
          Sign out
        </Button>
      </div>
    </main>
  );
}
