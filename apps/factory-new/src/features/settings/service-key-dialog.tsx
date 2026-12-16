// Makes a service key (owners only): it acts as service:<name>, with only the access listed.
// The access is the same text the board has always taken: one line per channel, then the
// permissions (grants.ts). A preview under the field shows how it reads.
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input-group";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { CircleAlertIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { Chip } from "~/components/chip";
import { fieldAria, FormField } from "~/features/auth/form-field";
import { errorText } from "~/lib/board";

import { channelScopeText, DEFAULT_GRANTS_TEXT, type GrantEntry, parseGrants } from "./grants";
import { useCreateToken } from "./mutations";
import type { CreatedToken } from "./token-reveal-dialog";

const SERVICE_NAME = /^[a-z][a-z0-9-]{0,31}$/;

function serviceNameProblem(name: string): string | null {
  if (name.length === 0) return "Give the service a name, such as ci.";
  if (!SERVICE_NAME.test(name)) {
    return "Use lowercase letters, digits and hyphens, starting with a letter (32 at most).";
  }
  return null;
}

function readGrants(text: string): { grants: GrantEntry[] | null; problem: string | null } {
  try {
    return { grants: parseGrants(text), problem: null };
  } catch (cause) {
    return { grants: null, problem: cause instanceof Error ? cause.message : String(cause) };
  }
}

/** How the access text reads, one line per channel. */
export function GrantList({
  grants,
}: {
  grants: readonly { channel: string; can: readonly string[] }[];
}) {
  return (
    <ul className="flex flex-col gap-1">
      {grants.map((grant) => (
        <li className="flex flex-wrap items-center gap-1" key={grant.channel}>
          <span className="me-1 text-foreground">{channelScopeText(grant.channel)}</span>
          {grant.can.map((permission) => (
            <Chip key={permission} tone="neutral">
              {permission}
            </Chip>
          ))}
        </li>
      ))}
    </ul>
  );
}

export function ServiceKeyDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (created: CreatedToken) => void;
}) {
  const create = useCreateToken();
  const [name, setName] = useState("");
  const [access, setAccess] = useState(DEFAULT_GRANTS_TEXT);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = name.trim();
  const nameError = submitted ? serviceNameProblem(trimmed) : null;
  const { grants, problem } = readGrants(access);
  const accessError = submitted ? problem : null;

  const reset = () => {
    setName("");
    setAccess(DEFAULT_GRANTS_TEXT);
    setSubmitted(false);
    setError(null);
  };

  const changeOpen = (next: boolean) => {
    if (create.isPending) return;
    if (!next) reset();
    onOpenChange(next);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (create.isPending || serviceNameProblem(trimmed) || !grants) return;
    setError(null);
    try {
      const result = await create.mutateAsync({ kind: "service", name: trimmed, can: grants });
      onCreated({ ...result, kind: "service", name: trimmed });
      reset();
      onOpenChange(false);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  return (
    <Dialog onOpenChange={changeOpen} open={open}>
      <DialogPopup className="max-w-lg" closeButtonSize="icon-sm">
        <form className="contents" noValidate onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>New service key</DialogTitle>
            <DialogDescription>
              A service key acts as a service, such as CI or a bot, with only the access you list
              here. Each service has one live key.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <FormField
                error={nameError}
                hint="Its messages show as service:name."
                id="service-name"
                label="Service name"
              >
                <InputGroup>
                  <InputGroupAddon>
                    <span className="font-mono text-muted-foreground text-sm">service:</span>
                  </InputGroupAddon>
                  <InputGroupInput
                    {...fieldAria("service-name", { error: nameError, hint: true })}
                    autoCapitalize="none"
                    autoComplete="off"
                    // The dialog's first field takes the keyboard when it opens.
                    autoFocus
                    font="mono"
                    id="service-name"
                    maxLength={32}
                    onChange={(event) => setName(event.currentTarget.value.toLowerCase())}
                    placeholder="ci"
                    spellCheck={false}
                    value={name}
                    size="default"
                  />
                </InputGroup>
              </FormField>
              <FormField
                error={accessError}
                hint={
                  <>
                    One line per channel: <code className="font-mono">*</code> for every channel,{" "}
                    <code className="font-mono">eng</code> for one channel, or{" "}
                    <code className="font-mono">eng/</code> for it and its subchannels. Then any of
                    read, post, react, label and manage.
                  </>
                }
                id="service-access"
                label="Access"
              >
                <div className="font-mono">
                  <Textarea
                    {...fieldAria("service-access", { error: accessError, hint: true })}
                    id="service-access"
                    onChange={(event) => setAccess(event.currentTarget.value)}
                    rows={3}
                    spellCheck={false}
                    value={access}
                    size="default"
                  />
                </div>
              </FormField>
              {grants ? (
                <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5 text-xs">
                  <p className="mb-1.5 text-muted-foreground">This key can:</p>
                  <GrantList grants={grants} />
                </div>
              ) : null}
              {error ? (
                <Alert role="alert" variant="error">
                  <CircleAlertIcon />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose
              disabled={create.isPending}
              render={<Button variant="outline" size="default" />}
            >
              Cancel
            </DialogClose>
            <Button disabled={create.isPending} type="submit" size="default">
              {create.isPending ? <Spinner /> : null}
              Make key
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
