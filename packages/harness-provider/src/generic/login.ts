/**
 * What the supervisor needs to know about a harness's own sign-in, which makes a subscription
 * login on a machine. Each harness that supports the subscription auth method has one, in its own
 * folder (claude-code/login.ts). Types only.
 */

/** A harness's subscription login, read from its own status command. */
export interface HarnessLoginStatus {
  loggedIn: boolean;
  /** The harness's own word for how it is signed in, such as "claude.ai" or "none". */
  authMethod: string;
  subscriptionType: string | null;
  email: string | null;
  loginExpiresAt: string | null;
}

export interface HarnessLogin {
  harness: "claude-code";
  /** The harness's program inside an installed runner folder, for the machine's CPU (process.arch). */
  binary(runnerDir: string, arch: string): string;
  /** Starts the harness's own sign-in. It prints the sign-in URL and reads the code on stdin. */
  loginArgs: readonly string[];
  /** Prints the login status as JSON. */
  statusArgs: readonly string[];
  /** The model provider's sign-in URL from the sign-in's stdout, or null while there is none. */
  findSignInUrl(stdout: string): string | null;
  /** The status command's JSON, or null when it has another shape. */
  parseStatus(json: unknown): HarnessLoginStatus | null;
}
