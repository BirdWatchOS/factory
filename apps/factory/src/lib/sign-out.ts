// Factory's sign-out, for every Sign out button and every other place that signs out.
import { noteSignedOut } from "~/features/settings/code-servers";
import { authClient } from "~/lib/auth-client";

/**
 * Signs this browser out of Factory, then tells T3 Code's open /code tabs: they load again, land
 * on the sign-in page, and so close their connections to the person's servers. The note comes
 * after the sign-out, never before: a tab that loaded again while the session still worked would
 * come straight back. It is left even when the sign-out fails, which does no harm: the tabs load
 * again as the same person. Throws what the sign-out threw.
 */
export async function signOutOfFactory(): Promise<void> {
  try {
    await authClient.signOut();
  } finally {
    noteSignedOut(() => window.localStorage, Date.now());
  }
}
