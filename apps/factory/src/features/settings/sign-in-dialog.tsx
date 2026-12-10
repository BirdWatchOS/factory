// Signs a server in to GitHub, Codex or Claude Code. The server starts the tool's own sign-in and
// answers with a link and, for GitHub and Codex, a one-time code; the person finishes on the
// provider's page, in a new tab. Claude Code shows a code there instead, which the person pastes
// back here.
// The dialog follows the account in the server's cached state, which is read again every few
// seconds while a sign-in waits. Closing the dialog leaves the sign-in waiting, and the card then
// offers Continue; Cancel stops it on the server. Only the link the backend returned is opened.
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { CircleAlertIcon, CircleCheckIcon, ExternalLinkIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";

import { CopyButton } from "~/components/copy-button";
import { errorText } from "~/lib/board";

import {
  checkPastedCode,
  SIGN_IN_TEXT,
  signedInText,
  type SignInStep,
  signInStep,
} from "./code-servers";
import { useCancelSignIn, useFinishSignIn } from "./mutations";
import type { AccountKind, CodeServerRow, ServerAccount } from "./queries";

/** How long "Signed in to GitHub as toan" stays before the dialog closes. */
const DONE_CLOSE_MS = 1500;

type Server = Pick<CodeServerRow, "id" | "name">;
type Waiting = Extract<SignInStep, { kind: "waiting" }>;

function Step({
  number,
  title,
  titleId,
  children,
}: {
  number: number;
  title: string;
  /** For a control that the title names, such as the box for the pasted code. */
  titleId?: string;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className="mt-px flex size-6 shrink-0 items-center justify-center rounded-full border font-normal text-muted-foreground text-xs tabular-nums"
      >
        {number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <p className="pt-0.5 font-medium text-foreground text-sm" id={titleId}>
          {title}
        </p>
        {children}
      </div>
    </li>
  );
}

/** The provider's sign-in page, in a new tab. href is the link the backend returned. */
function OpenLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button
      render={<a href={href} rel="noopener noreferrer" target="_blank" />}
      size="default"
      variant="outline"
    >
      {children}
      <ExternalLinkIcon aria-hidden="true" />
    </Button>
  );
}

/** GitHub and Codex: copy the one-time code, then enter it on the provider's page. */
function CodeSteps({ kind, step }: { kind: AccountKind; step: Waiting }) {
  const text = SIGN_IN_TEXT[kind];
  const code = step.signIn.code ?? "";
  return (
    <>
      <ol className="flex flex-col gap-4">
        <Step number={1} title={text.code}>
          <div className="flex flex-wrap items-center gap-2">
            <code className="select-all rounded-md border bg-muted/50 px-2.5 py-1 font-mono text-base text-foreground tracking-widest">
              {code}
            </code>
            <CopyButton label="Copy code" size="xs" value={code} variant="outline">
              Copy code
            </CopyButton>
          </div>
        </Step>
        <Step number={2} title={text.open}>
          <OpenLink href={step.link}>{text.openButton}</OpenLink>
          {text.after ? <p className="text-muted-foreground text-xs">{text.after}</p> : null}
        </Step>
      </ol>
      {text.waiting ? (
        <p className="flex items-center gap-2 text-muted-foreground text-sm" role="status">
          <Spinner aria-hidden="true" size="sm" tone="muted" />
          {text.waiting}
        </p>
      ) : null}
    </>
  );
}

/** Claude Code: sign in on Claude's page, then paste the code it shows. */
function PasteSteps({ server, step }: { server: Server; step: Waiting }) {
  const text = SIGN_IN_TEXT.claude;
  const finish = useFinishSignIn();
  const inputId = useId();
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (finish.isPending) return;
    const pasted = checkPastedCode(code);
    if (!pasted.ok) {
      setProblem(pasted.problem);
      return;
    }
    setProblem(null);
    try {
      // The answer goes into the server's state: signed in, or "That code did not work."
      await finish.mutateAsync({ id: server.id, signInId: step.signIn.id, code: pasted.code });
    } catch (cause) {
      setProblem(errorText(cause));
    }
  }

  return (
    <ol className="flex flex-col gap-4">
      <Step number={1} title={text.open}>
        <OpenLink href={step.link}>{text.openButton}</OpenLink>
      </Step>
      <Step number={2} title={text.code} titleId={`${inputId}-label`}>
        <form
          className="flex w-full flex-col gap-2"
          noValidate
          onSubmit={(event) => void submit(event)}
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              aria-describedby={problem ? `${inputId}-error` : undefined}
              aria-invalid={problem ? true : undefined}
              aria-labelledby={`${inputId}-label`}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              font="mono"
              id={inputId}
              onChange={(event) => setCode(event.currentTarget.value)}
              readOnly={finish.isPending}
              size="default"
              spellCheck={false}
              value={code}
            />
            <Button disabled={finish.isPending} size="default" type="submit">
              {finish.isPending ? <Spinner /> : null}
              Finish sign-in
            </Button>
          </div>
          {problem ? (
            <p
              className="text-destructive-foreground text-xs leading-4"
              id={`${inputId}-error`}
              role="alert"
            >
              {problem}
            </p>
          ) : null}
        </form>
      </Step>
    </ol>
  );
}

function SignIn({
  server,
  kind,
  account,
  starting,
  startError,
  onStart,
  onClose,
}: {
  server: Server;
  kind: AccountKind;
  account: ServerAccount;
  starting: boolean;
  startError: string | null;
  onStart: () => void;
  onClose: () => void;
}) {
  const text = SIGN_IN_TEXT[kind];
  const cancel = useCancelSignIn();
  const close = useStableCallback(onClose);
  const step = signInStep(account, { starting, error: startError });
  const done = step.kind === "done";

  // The person sees that it worked, then the dialog gets out of the way.
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(close, DONE_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [done, close]);

  const cancelAndClose = () => {
    // Only a sign-in that is starting or waiting is there to stop.
    if (starting || account.status === "pending") cancel.mutate({ id: server.id, kind });
    onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{text.title}</DialogTitle>
        <DialogDescription>{text.note}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {step.kind === "starting" ? (
          <p className="flex items-center gap-2 text-muted-foreground text-sm" role="status">
            <Spinner aria-hidden="true" size="sm" tone="muted" />
            Starting the sign-in…
          </p>
        ) : null}
        {step.kind === "waiting" && kind === "claude" ? (
          // A new sign-in starts with an empty box.
          <PasteSteps key={step.signIn.id} server={server} step={step} />
        ) : null}
        {step.kind === "waiting" && kind !== "claude" ? (
          <CodeSteps kind={kind} step={step} />
        ) : null}
        {step.kind === "problem" ? (
          <Alert role="alert" variant="error">
            <CircleAlertIcon />
            <AlertDescription>{step.text}</AlertDescription>
          </Alert>
        ) : null}
        {step.kind === "idle" ? (
          <p className="text-muted-foreground text-sm">Not signed in</p>
        ) : null}
        {done ? (
          <p className="flex items-center gap-2 text-foreground text-sm" role="status">
            <CircleCheckIcon aria-hidden="true" className="size-4 text-success-foreground" />
            {signedInText(kind, account.login)}
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <Button onClick={cancelAndClose} size="default" variant="outline">
          {done ? "Close" : "Cancel"}
        </Button>
        {step.kind === "problem" || step.kind === "idle" ? (
          <Button onClick={onStart} size="default">
            {step.kind === "problem" ? step.action : "Sign in"}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}

export function SignInDialog({
  server,
  kind,
  account,
  starting,
  startError,
  onStart,
  onClose,
}: {
  server: Server;
  /** The account the dialog is open for. Null closes it. */
  kind: AccountKind | null;
  /** That account, as the server's state has it now. */
  account: ServerAccount | null;
  /** The server is being asked for a link and a code. */
  starting: boolean;
  /** Why it could not start a sign-in, in the backend's words. */
  startError: string | null;
  /** Asks the server for a new sign-in. */
  onStart: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={kind !== null}
    >
      <DialogPopup className="max-w-md" closeButtonSize="icon-sm">
        {kind && account ? (
          <SignIn
            account={account}
            key={kind}
            kind={kind}
            onClose={onClose}
            onStart={onStart}
            server={server}
            startError={startError}
            starting={starting}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
