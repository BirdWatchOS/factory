// "New channel": a name such as "eng" or "eng/db" (a sub-channel of eng), Public or Private,
// and who to add. A plain name with nobody added makes a channel everyone on the board is in;
// Private, or adding people, makes a members-only channel. The channel shows in the sidebar at
// once, marked as being created, and opens when the server confirms it.
// After t3code@cba2f06 apps/web/src/components/ui/dialog.tsx and
// apps/web/src/components/settings/LinkAccessPicker.tsx (two choices as cards).
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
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
import { Label } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/label";
import {
  Radio,
  RadioGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/radio-group";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlertIcon, HashIcon, LockIcon } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";

import { useBoardMutation } from "~/data/mutations";
import { q, useMe } from "~/data/queries";
import { ChannelIcon } from "~/features/channels/channel-icon";
import { memberOptions, noAccessText } from "~/features/channels/channel-model";
import { sidebarWithChannelRow } from "~/features/channels/channel-optimistic";
import { MemberPicker } from "~/features/channels/member-picker";
import { api } from "~/lib/api";
import { errorText } from "~/lib/board";

import { createChannelKey } from "./pending-channels";
import { useShell } from "./shell-context";

// The board's channel path rules (packages/backend/convex/lib/validate.ts).
const SEGMENT = /^[a-z0-9][a-z0-9_-]*$/;
const MAX_LENGTH = 200;
const MAX_SEGMENTS = 8;

/** Lowercases and turns spaces into dashes as you type, as Slack does. */
export function normalizeChannelInput(value: string): string {
  return value.toLowerCase().replace(/^#/, "").replace(/\s+/g, "-");
}

/** Why a channel path would be refused, or null. */
export function channelPathProblem(path: string): string | null {
  if (path.length === 0) return "Enter a name.";
  if (path.length > MAX_LENGTH) return `A channel name is at most ${MAX_LENGTH} characters.`;
  const segments = path.split("/");
  if (segments.length > MAX_SEGMENTS)
    return `A channel can be at most ${MAX_SEGMENTS} levels deep.`;
  if (!segments.every((segment) => SEGMENT.test(segment))) {
    return "Use lowercase letters, digits, - and _, and start each part with a letter or digit.";
  }
  return null;
}

type Visibility = "public" | "private";

const VISIBILITY_CHOICES: readonly {
  value: Visibility;
  label: string;
  description: string;
  icon: typeof HashIcon;
}[] = [
  {
    value: "public",
    label: "Public",
    description: "Anyone on the board can find it and join.",
    icon: HashIcon,
  },
  {
    value: "private",
    label: "Private",
    description: "Only members can see it.",
    icon: LockIcon,
  },
];

export function CreateChannelDialog({
  open,
  parent,
  name,
  onOpenChange,
}: {
  open: boolean;
  /** A parent channel to start the name with, such as "eng". */
  parent: string;
  /** A full path to start with, such as "eng/db". Wins over parent. */
  name?: string | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup className="max-w-lg" closeButtonSize="icon-sm">
        <CreateChannelForm name={name} onDone={() => onOpenChange(false)} parent={parent} />
      </DialogPopup>
    </Dialog>
  );
}

function CreateChannelForm({
  parent,
  name,
  onDone,
}: {
  parent: string;
  name: string | undefined;
  onDone: () => void;
}) {
  const id = useId();
  const { board, sidebar } = useShell();
  const me = useMe();
  const navigate = useNavigate();
  const formRef = useRef<HTMLFormElement>(null);
  const { data: mentionables } = useQuery(q.mentionables());
  const [path, setPath] = useState(() =>
    name ? normalizeChannelInput(name) : parent ? `${parent}/` : "",
  );
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [members, setMembers] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const options = memberOptions(mentionables ?? [], new Set([me.principal]));

  const create = useBoardMutation(
    api.board.createChannel,
    (store, args) => {
      const membersOnly = args.visibility !== undefined || args.members !== undefined;
      for (const { args: key, value } of store.getAllQueries(api.board.sidebar)) {
        if (!value || key.board !== args.board) continue;
        // An existing channel keeps its row as it is; the server answers with it unchanged.
        if (value.channels.some((channel) => channel.path === args.path)) continue;
        store.setQuery(
          api.board.sidebar,
          key,
          sidebarWithChannelRow(value, args.path, {
            kind: membersOnly ? "members" : "everyone",
            visibility: args.visibility ?? "public",
          }),
        );
      }
    },
    {
      mutationKey: createChannelKey(board),
      errorToast: false,
      onSuccess: (created) => {
        // The form is gone when the dialog was closed while the create was on its way.
        if (formRef.current) onDone();
        const noAccess: readonly string[] =
          "noAccess" in created && Array.isArray(created.noAccess) ? created.noAccess : [];
        const warning = noAccessText(noAccess);
        if (warning) toastManager.add({ type: "warning", title: warning });
        void navigate({ to: "/board/$board/c/$", params: { board, _splat: created.path } });
      },
      onError: (failure) => {
        if (formRef.current) setError(errorText(failure));
        else toastManager.add({ type: "error", title: errorText(failure) });
      },
    },
  );
  const pending = create.isPending;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const value = path.trim().replace(/\/+$/, "");
    const problem =
      channelPathProblem(value) ??
      (sidebar.channels.some((channel) => channel.path === value)
        ? `#${value} already exists.`
        : null);
    setError(problem);
    if (problem) return;
    // A plain name stays a bare create: a channel everyone on the board is in.
    const membersOnly = visibility === "private" || members.length > 0;
    create.mutate(
      membersOnly ? { board, path: value, visibility, members } : { board, path: value },
    );
  };

  const membersHint =
    visibility === "private"
      ? "Only the people you add can see it."
      : members.length > 0
        ? "Only the people you add are members. Anyone on the board can still find it and join."
        : "Add no one, and everyone on the board is in this channel.";

  return (
    <form className="contents" onSubmit={submit} ref={formRef}>
      <DialogHeader>
        <DialogTitle>New channel</DialogTitle>
        <DialogDescription>
          Channels hold threads and tasks. Use / to put a channel under another, as in eng/db.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-path`}>Name</Label>
            <InputGroup>
              <InputGroupAddon>
                <ChannelIcon visibility={visibility} />
              </InputGroupAddon>
              <InputGroupInput
                aria-describedby={error ? `${id}-error` : `${id}-hint`}
                aria-invalid={error ? true : undefined}
                autoCapitalize="off"
                autoComplete="off"
                disabled={pending}
                id={`${id}-path`}
                maxLength={MAX_LENGTH}
                name="path"
                onChange={(event) => {
                  setPath(normalizeChannelInput(event.target.value));
                  if (error) setError(null);
                }}
                placeholder="eng/db"
                spellCheck={false}
                value={path}
                size="default"
              />
            </InputGroup>
            <p className="text-muted-foreground text-xs" id={`${id}-hint`}>
              Lowercase letters, digits, - and _.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <span className="font-medium text-sm" id={`${id}-visibility`}>
              Who can see it
            </span>
            <RadioGroup
              aria-labelledby={`${id}-visibility`}
              className="grid grid-cols-1 sm:grid-cols-2"
              disabled={pending}
              onValueChange={(next) => {
                if (next === "public" || next === "private") setVisibility(next);
              }}
              value={visibility}
            >
              {VISIBILITY_CHOICES.map((choice) => {
                const Icon = choice.icon;
                return (
                  <label
                    className="flex cursor-pointer items-start gap-3 rounded-lg border border-input p-3 transition-colors hover:bg-accent/30 has-data-checked:border-primary/40 has-data-checked:bg-primary/4 has-data-disabled:cursor-default has-data-disabled:opacity-64"
                    key={choice.value}
                  >
                    <Radio className="mt-0.5" value={choice.value} />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex items-center gap-1.5 font-medium text-sm">
                        <Icon aria-hidden className="size-3.5 text-muted-foreground" />
                        {choice.label}
                      </span>
                      <span className="text-muted-foreground text-xs">{choice.description}</span>
                    </span>
                  </label>
                );
              })}
            </RadioGroup>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="font-medium text-sm" id={`${id}-members`}>
              Members
            </span>
            <MemberPicker
              aria-describedby={`${id}-members-hint`}
              aria-labelledby={`${id}-members`}
              disabled={pending}
              me={{ actor: me.principal, name: me.name }}
              onChange={setMembers}
              options={options}
              value={members}
            />
            <p className="text-muted-foreground text-xs" id={`${id}-members-hint`}>
              {membersHint}
            </p>
          </div>
          {error ? (
            <Alert id={`${id}-error`} role="alert" variant="error">
              <CircleAlertIcon />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose disabled={pending} render={<Button variant="outline" size="default" />}>
          Cancel
        </DialogClose>
        <Button disabled={pending} type="submit" size="default">
          {pending ? <Spinner className="size-4" /> : null}
          Create channel
        </Button>
      </DialogFooter>
    </form>
  );
}
