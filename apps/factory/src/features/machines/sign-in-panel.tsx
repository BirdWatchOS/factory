// The machine's Claude subscription panel, for the machine's owner: the subscription login's
// status, and Claude Code's own sign-in run inline. The supervisor runs the sign-in on the machine;
// this page shows Anthropic's sign-in page as a link and hands over the code Anthropic shows. The
// subscription login stays on the machine.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";
import { useQuery } from "@tanstack/react-query";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  ExternalLinkIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type FormEvent, useId, useState } from "react";

import { fieldAria, FormField } from "~/features/auth/form-field";
import { CommandBlock } from "~/features/settings/command-block";
import type { MachineView } from "~/harness/machine-api-types";
import { parseSignInCode } from "~/harness/machine-request";
import { useTimeZone } from "~/lib/time";

import { MachineApiError, machineErrorText, machinesApi } from "./api";
import {
  loginDateText,
  loginSummary,
  type SignInStep,
  signInStep,
  terminalSignInCommand,
} from "./machine-state";
import { signInStateQuery, useFastMachinesPoll } from "./queries";

/** Where the panel is: closed, asking the server to start a sign-in, or following one. */
type Flow =
  | { kind: "closed" }
  | { kind: "opening" }
  | { kind: "open"; loginId: string; codeSent: boolean }
  | { kind: "error"; message: string };

const STEP_TEXT = {
  starting_machine: "Starting your machine…",
  getting_link: "Getting the sign-in link from Claude Code…",
  checking: "Checking…",
} as const;

/** Ends a sign-in on the machine. A failure only means it ends on its own later. */
function cancelQuietly(machineId: string, loginId: string): void {
  void machinesApi.signInCancel(machineId, loginId).catch(() => undefined);
}

export function SignInPanel({ machine }: { machine: MachineView }) {
  const zone = useTimeZone();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [flow, setFlow] = useState<Flow>({ kind: "closed" });
  const loginId = flow.kind === "open" ? flow.loginId : null;
  const state = useQuery(signInStateQuery(machine.machineId, loginId));
  useFastMachinesPoll(flow.kind !== "closed");

  const summary = loginSummary(machine.login, now, (at) => loginDateText(at, zone, now));

  async function begin() {
    if (flow.kind === "open") cancelQuietly(machine.machineId, flow.loginId);
    setFlow({ kind: "opening" });
    try {
      const started = await machinesApi.signInStart(machine.machineId);
      setFlow({ kind: "open", loginId: started.loginId, codeSent: false });
    } catch (error) {
      setFlow({ kind: "error", message: machineErrorText(error) });
    }
  }

  function close() {
    if (flow.kind === "open" && state.data?.state !== "done") {
      cancelQuietly(machine.machineId, flow.loginId);
    }
    setFlow({ kind: "closed" });
  }

  let step: SignInStep | null = null;
  if (flow.kind === "opening") step = { kind: "starting_machine" };
  else if (flow.kind === "error") step = { kind: "failed", message: flow.message };
  else if (flow.kind === "open") {
    const refused = state.error instanceof MachineApiError && state.error.status < 500;
    step = refused
      ? { kind: "failed", message: machineErrorText(state.error) }
      : signInStep(state.data, flow.codeSent);
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h4 className="font-medium text-foreground text-sm">Claude subscription</h4>
          <p className="text-pretty text-muted-foreground text-xs">
            Chats on this machine can use your Claude Pro or Max plan instead of the API key. The
            subscription login stays on the machine.
          </p>
          <p className="break-words text-foreground text-xs">{summary.text}</p>
          {summary.warning ? (
            <p className="flex items-center gap-1.5 text-warning-foreground text-xs">
              <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
              {summary.warning}
            </p>
          ) : null}
        </div>
        {flow.kind === "closed" ? (
          <Button onClick={() => void begin()} size="compact" variant="outline">
            {summary.signedIn ? "Sign in again" : "Sign in with your Claude plan"}
          </Button>
        ) : null}
      </div>

      {step ? (
        <SignInSteps
          onCancel={close}
          onCodeSent={() => {
            if (flow.kind === "open") setFlow({ ...flow, codeSent: true });
          }}
          onRetry={() => void begin()}
          step={step}
          sendCode={(code) => {
            if (flow.kind !== "open") return Promise.resolve();
            return machinesApi
              .signInCode(machine.machineId, flow.loginId, code)
              .then(() => undefined);
          }}
        />
      ) : null}

      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">Use a terminal instead</summary>
        <div className="mt-2 flex flex-col gap-1.5">
          <CommandBlock label="Copy command" value={terminalSignInCommand(machine)} />
          <p className="text-muted-foreground">Needs access to the Google Cloud project.</p>
        </div>
      </details>
    </div>
  );
}

function SignInSteps({
  step,
  sendCode,
  onCodeSent,
  onRetry,
  onCancel,
}: {
  step: SignInStep;
  /** Hands the code to the sign-in; rejects with the server's refusal. */
  sendCode: (code: string) => Promise<void>;
  onCodeSent: () => void;
  onRetry: () => void;
  onCancel: () => void;
}) {
  if (step.kind === "done") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm" role="status">
          <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0 text-success" />
          Signed in
        </p>
        <Button onClick={onCancel} size="compact" variant="outline">
          Close
        </Button>
      </div>
    );
  }
  if (step.kind === "failed") {
    return (
      <div className="flex flex-col gap-2">
        <p className="flex items-start gap-1.5 text-destructive-foreground text-sm" role="alert">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {step.message}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={onRetry} size="compact">
            Try again
          </Button>
          <Button onClick={onCancel} size="compact" variant="outline">
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  if (step.kind === "code") {
    return (
      <CodeStep onCancel={onCancel} onCodeSent={onCodeSent} sendCode={sendCode} url={step.url} />
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="flex items-center gap-2 text-sm" role="status">
        <Spinner aria-hidden="true" size="sm" tone="muted" />
        {STEP_TEXT[step.kind]}
      </p>
      <Button onClick={onCancel} size="compact" variant="outline">
        Cancel
      </Button>
    </div>
  );
}

/** Anthropic's sign-in page, then the code it shows. The code is checked here for its # first. */
function CodeStep({
  url,
  sendCode,
  onCodeSent,
  onCancel,
}: {
  /** Checked: Anthropic's claude.ai sign-in page. */
  url: string;
  sendCode: (code: string) => Promise<void>;
  onCodeSent: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const parsed = parseSignInCode({ code });
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setError(null);
    setPending(true);
    try {
      await sendCode(parsed.code);
      setCode("");
      onCodeSent();
    } catch (cause) {
      setError(machineErrorText(cause, "The code could not be sent. Try again."));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs" role="status">
        Sign in to Claude on Anthropic's page. It then shows a code: copy all of it.
      </p>
      <div>
        <Button render={<a href={url} rel="noopener noreferrer" target="_blank" />} size="compact">
          Open Anthropic's sign-in page
          <ExternalLinkIcon aria-hidden="true" />
        </Button>
      </div>
      <form className="flex flex-col gap-2" noValidate onSubmit={(event) => void submit(event)}>
        <FormField error={error} id={id} label="Paste the code Anthropic shows">
          <div className="flex min-w-0 items-center gap-2">
            <Input
              {...fieldAria(id, { error })}
              autoCapitalize="none"
              autoComplete="off"
              font="mono"
              id={id}
              onChange={(event) => {
                setCode(event.currentTarget.value);
                setError(null);
              }}
              size="sm"
              spellCheck={false}
              value={code}
            />
            <Button disabled={pending} size="compact" type="submit">
              {pending ? <Spinner /> : null}
              Submit
            </Button>
            <Button onClick={onCancel} size="compact" type="button" variant="outline">
              Cancel
            </Button>
          </div>
        </FormField>
      </form>
    </div>
  );
}
