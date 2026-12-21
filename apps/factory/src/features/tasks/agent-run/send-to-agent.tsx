// Send to agent (D150, D155; docs/plans/board/04-tasks.md, "Send to agent"): the button in the
// task panel's header and on a Tasks page row, and its menu, "Send #12 to Claude". The button
// shows for everyone who may post in an open task while the server has task runs on; it is
// disabled, with the reason on hover and in the menu, for a person with no machine of their own,
// or none signed in to their Claude subscription. Opening the menu asks the server what it offers
// for this task: the sender's own machines (O80 is Open: no sandbox), the model, who steers the
// run and what it can read, and a note for the agent. The last machine and model are remembered
// in this browser (factory.taskRun.picks), and each machine shows its power word (host-menu.tsx).
// The note outlives the menu until a Send succeeds (send-menu.ts), so a refused Send keeps it.
// While a run is open, the header shows the run chip with Stop instead, and Send moves focus there.
// Mod+Shift+Enter and Mod+K's "Send to agent…" open the open task's menu; the note takes focus once
// the menu has loaded (Mod+Enter sends), and Enter on the menu itself sends. A disabled button is
// aria-disabled, not disabled, so a click still opens the menu with the reason and its link. At
// phone width the menu is a bottom sheet with a full-width Send.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import {
  Popover,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import {
  Sheet,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sheet";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";
import { useQuery } from "@tanstack/react-query";
import { BotIcon, KeyRoundIcon, ServerIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { ErrorState } from "~/components/error-state";
import { useActorNames } from "~/features/chat/queries";
import { chatMachinesQuery, powerWord } from "~/features/harness-chat/host-menu";
import { CHAT_HARNESS, ModelMenu } from "~/features/harness-chat/model-menu";
import { TASK_RUN_PICKS_KEY, useStoredPicks } from "~/features/harness-chat/picks";
import type { TaskRunMachine, TaskRunOptionsResponse } from "~/harness/api-types";
import type { MachineView } from "~/harness/machine-api-types";
import { actorName, type MessageView } from "~/lib/board";
import { Link } from "~/lib/router";
import { isOverlayOpen, SEND_TO_AGENT_SHORTCUT, shortcutText, useIsMac } from "~/shell/shortcuts";

import { rowLink, taskTargetKey } from "../task-keys";
import { availabilityQuery, optionsQuery } from "./api";
import { RunChip } from "./run-chip";
import "./run-hints";
import {
  apiKeyWarning,
  footerLine,
  isOpenRun,
  machineNote,
  NOTE_MAX,
  pickMachine,
  powerLine,
  readsLine,
  sendBlock,
  type SendBlock,
  sendShown,
  steersLine,
} from "./run-model";
import {
  dropRunControlsFocus,
  focusRunControlsNext,
  noteDraft,
  registerSendMenu,
  setNoteDraft,
  takeRunControlsFocus,
} from "./send-menu";
import { StopRunButton } from "./stop-run";
import { useSendRun } from "./use-run-actions";

export {
  openSendMenu,
  openSendMenuFor,
  sendMenuAvailable,
  useSendMenuAvailable,
} from "./send-menu";

type Place = "header" | "row";
type MachinePower = MachineView["power"];

// ---------- the button ----------

/**
 * Send to agent for one task: in the panel header (`header`, with the run chip and Stop while a
 * run is open) or as a Tasks page row's action (`row`, hidden while a run is open: the row's chip
 * says it).
 */
export function SendToAgent({
  root,
  canPost,
  place,
}: {
  root: MessageView;
  /** You may post in the task (and so send it). */
  canPost: boolean;
  place: Place;
}) {
  const task = root.task;
  const run = task?.run ?? null;
  const open = run !== null && isOpenRun(run);
  if (!task || root.deleted) return null;
  if (open) {
    return place === "header" ? <RunControls canPost={canPost} root={root} run={run} /> : null;
  }
  return <SendButton canPost={canPost} place={place} root={root} />;
}

/** The header's run chip and Stop; right after Send from this header they take focus. */
function RunControls({
  root,
  run,
  canPost,
}: {
  root: MessageView;
  run: NonNullable<NonNullable<MessageView["task"]>["run"]>;
  canPost: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const { board, id } = root;
  useEffect(() => {
    // After the menu has closed and given focus back to a trigger that is gone.
    const frame = requestAnimationFrame(() => {
      if (!takeRunControlsFocus(board, id)) return;
      const span = ref.current;
      const stop = span?.querySelector<HTMLButtonElement>("button:not(:disabled)");
      (stop ?? span)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [board, id]);
  return (
    <span
      className="flex items-center gap-1 outline-none"
      data-run-controls=""
      ref={ref}
      tabIndex={-1}
    >
      <RunChip run={run} />
      {canPost ? <StopRunButton root={root} run={run} /> : null}
    </span>
  );
}

function SendButton({
  root,
  canPost,
  place,
}: {
  root: MessageView;
  canPost: boolean;
  place: Place;
}) {
  const task = root.task!;
  const [open, setOpen] = useState(false);
  const phone = useMediaQuery("max-sm");
  const mac = useIsMac();
  const reasonId = useId();
  const availability = useQuery({ ...availabilityQuery(), enabled: canPost });
  const shown =
    availability.data !== undefined && sendShown(availability.data.enabled, task, canPost);
  const header = place === "header";
  const key = taskTargetKey(header ? "panel" : "row", root.board, root.id);
  useEffect(() => {
    if (!shown) return;
    return registerSendMenu(key, () => setOpen(true));
  }, [shown, key]);
  useHotkeys(
    SEND_TO_AGENT_SHORTCUT.hotkey,
    (event) => {
      if (isOverlayOpen({ ignorePanels: true })) return;
      event.preventDefault();
      setOpen(true);
    },
    { enabled: header && shown, enableOnFormTags: true, enableOnContentEditable: true },
  );
  if (!shown) return null;
  const block = sendBlock(availability.data!);
  const tooltip = block
    ? block.text
    : `Send to agent (${shortcutText(SEND_TO_AGENT_SHORTCUT.keys, mac)})`;
  // Starts with the visible words, so a voice command "click Send to agent" finds it.
  const label = `Send to agent: #${root.id}`;
  const triggerProps = header
    ? ({ size: "xs", variant: "outline" } as const)
    : ({
        className:
          "relative z-10 opacity-0 group-hover/task:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 max-sm:hidden",
        size: "icon-xs",
        variant: "ghost-muted",
      } as const);
  const content = (
    <span className={header ? "contents" : "sr-only"}>
      <span className={block ? "text-muted-foreground" : undefined}>Send to agent</span>
      {block ? (
        <span hidden id={reasonId}>
          {block.text}
        </span>
      ) : null}
    </span>
  );
  // Disabled for sending, but a click still opens the menu, which says why and links to Settings.
  const blockedProps = block
    ? ({ "aria-disabled": true, "aria-describedby": reasonId } as const)
    : {};
  const menu = <SendMenu onDone={() => setOpen(false)} phone={phone} place={place} root={root} />;
  if (phone) {
    return (
      <>
        <SharedTooltipTrigger
          label={tooltip}
          render={
            <Button
              aria-label={label}
              onClick={() => setOpen(true)}
              type="button"
              {...blockedProps}
              {...triggerProps}
            />
          }
        >
          <BotIcon aria-hidden="true" />
          {content}
        </SharedTooltipTrigger>
        <Sheet onOpenChange={setOpen} open={open}>
          <SheetPopup className="max-h-[90dvh]" side="bottom">
            <SheetHeader>
              <SheetTitle>Send #{root.id} to Claude</SheetTitle>
            </SheetHeader>
            <div className="min-h-0 overflow-y-auto px-6 pb-[max(--spacing(4),env(safe-area-inset-bottom))]">
              {menu}
            </div>
          </SheetPopup>
        </Sheet>
      </>
    );
  }
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <SharedTooltipTrigger
        label={tooltip}
        render={
          <PopoverTrigger
            render={<Button aria-label={label} type="button" {...blockedProps} {...triggerProps} />}
          />
        }
      >
        <BotIcon aria-hidden="true" />
        {content}
      </SharedTooltipTrigger>
      <PopoverPopup
        align="start"
        className="w-[min(24rem,calc(100vw-2rem))]"
        onKeyDown={(event) => {
          // Enter on the menu itself (it has focus while the options load): Send.
          if (event.key !== "Enter" || event.target !== event.currentTarget) return;
          event.preventDefault();
          event.currentTarget.querySelector<HTMLButtonElement>("button[type=submit]")?.click();
        }}
      >
        <PopoverTitle className="mb-3">Send #{root.id} to Claude</PopoverTitle>
        {menu}
      </PopoverPopup>
    </Popover>
  );
}

// ---------- the menu ----------

function SendMenu({
  root,
  phone,
  place,
  onDone,
}: {
  root: MessageView;
  phone: boolean;
  place: Place;
  onDone: () => void;
}) {
  const options = useQuery(optionsQuery(root.board, root.id));
  if (options.isPending) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading what the agent can use"
        className="flex flex-col gap-2"
      >
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-4 w-full" />
      </div>
    );
  }
  if (options.isError) {
    return (
      <ErrorState
        error={options.error}
        onRetry={() => void options.refetch()}
        title="Couldn't load what the agent can use"
      />
    );
  }
  return (
    <SendForm onDone={onDone} options={options.data} phone={phone} place={place} root={root} />
  );
}

/** Why the menu cannot send, from the task's own options; null when it may. */
function menuBlock(options: TaskRunOptionsResponse): SendBlock | null {
  if (!options.enabled)
    return { text: "Sending tasks to an agent is turned off.", settings: false };
  if (!options.mayPost) return { text: "You can't post in this task.", settings: false };
  if (options.finished) {
    return { text: `#${options.task.id} is finished. Move it to Todo first.`, settings: false };
  }
  if (options.openRun) return { text: "A run is already working on this task.", settings: false };
  return sendBlock(options);
}

/** Moves focus to the task's row link once the menu has closed (the row's Send button is gone). */
function focusRow(board: string, id: string): void {
  requestAnimationFrame(() => rowLink(taskTargetKey("row", board, id))?.focus());
}

function SendForm({
  root,
  options,
  phone,
  place,
  onDone,
}: {
  root: MessageView;
  options: TaskRunOptionsResponse;
  phone: boolean;
  place: Place;
  onDone: () => void;
}) {
  const names = useActorNames();
  const nameOf = (actor: string) => names.get(actor) ?? actorName(actor);
  const send = useSendRun();
  const noteId = useId();
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const machinesList = useQuery(chatMachinesQuery());
  const powers = new Map<string, MachinePower>(
    (machinesList.data?.machines ?? []).map((m) => [m.machineId, m.power]),
  );
  // Once the options have loaded, the note takes focus (not at phone width: no keyboard pops up).
  useEffect(() => {
    if (phone) return;
    const frame = requestAnimationFrame(() => noteRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [phone]);
  // Until a machine is picked the stored host names none; the menu offers machines only (O80).
  const [stored, pick] = useStoredPicks(TASK_RUN_PICKS_KEY, {
    host: { kind: "sandbox" },
    model: options.last?.model ?? CHAT_HARNESS.defaultModel,
    authMethod: "subscription",
  });
  const [note, setNote] = useState(() => noteDraft(root.board, root.id));
  const remembered = stored.host.kind === "machine" ? stored.host.machineId : null;
  const machine = pickMachine(options.machines, remembered, options.last?.machineId ?? null);
  const block = menuBlock(options);
  const canSend = block === null && machine !== null && machine.ready;
  const warning = apiKeyWarning(machine);
  const task = root.task!;

  const power = machine ? (powers.get(machine.machineId) ?? null) : null;

  const submit = () => {
    if (!canSend || !machine) return;
    const { board, id } = root;
    pick({ host: { kind: "machine", machineId: machine.machineId }, authMethod: "subscription" });
    if (place === "header") focusRunControlsNext(board, id);
    else focusRow(board, id);
    onDone();
    void send(root, { machineId: machine.machineId, model: stored.model, note }).then((started) => {
      // The note stays until the server took it, so a refused Send can be sent again.
      if (started) setNoteDraft(board, id, "");
      else dropRunControlsFocus(board, id);
    });
  };

  return (
    <form
      className="flex flex-col gap-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {block ? <BlockLine block={block} /> : null}
      {options.machines.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          <MachineMenu
            machines={options.machines}
            onChange={(machineId) => pick({ host: { kind: "machine", machineId } })}
            powers={powers}
            value={machine}
          />
          <ModelMenu onChange={(model) => pick({ model })} value={stored.model} />
          <span className="inline-flex h-7 items-center gap-1.5 px-2 text-muted-foreground text-xs">
            <KeyRoundIcon aria-hidden="true" className="size-3.5" />
            Claude subscription
          </span>
        </div>
      ) : null}
      {machine && !block ? (
        machineNote(machine) ? (
          <p className="text-warning-foreground text-xs">
            {machine.signedIn
              ? `Restart ${machine.name} to run tasks on it.`
              : `Sign in to your Claude subscription on ${machine.name} in Settings → Machines.`}{" "}
            <Link className="underline underline-offset-2" to="/settings/machines">
              Open Settings → Machines
            </Link>
          </p>
        ) : null
      ) : null}
      <label className="flex flex-col gap-1" htmlFor={noteId}>
        <span className="font-medium text-xs">Note for the agent</span>
        <Textarea
          id={noteId}
          maxLength={NOTE_MAX}
          onChange={(event) => {
            setNote(event.target.value);
            setNoteDraft(root.board, root.id, event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder="Anything to add? Everyone on the task sees this note."
          ref={noteRef}
          rows={phone ? 4 : 2}
          value={note}
        />
      </label>
      <div className="flex flex-col gap-1.5 text-muted-foreground text-xs">
        <p>{steersLine(options.authors, nameOf)}</p>
        <p>{readsLine(options.task.id, options.links)}</p>
        {warning ? (
          <p className="flex items-start gap-1.5 text-warning-foreground">
            <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            {warning}
          </p>
        ) : null}
        <p>{footerLine(machine, task)}</p>
        {machine && power ? <PowerLine name={machine.name} power={power} /> : null}
      </div>
      <Button
        className={phone ? "w-full" : "self-end"}
        disabled={!canSend}
        size={phone ? "default" : "sm"}
        type="submit"
      >
        Send
      </Button>
    </form>
  );
}

function BlockLine({ block }: { block: SendBlock }): ReactNode {
  return (
    <p
      className="rounded-md bg-warning/10 px-2 py-1.5 text-warning-foreground text-xs"
      role="status"
    >
      {block.text}{" "}
      {block.settings ? (
        <Link className="font-medium underline underline-offset-2" to="/settings/machines">
          Open Settings → Machines
        </Link>
      ) : null}
    </p>
  );
}

function PowerLine({ name, power }: { name: string; power: MachinePower }) {
  const line = powerLine(name, power);
  return line ? <p>{line}</p> : null;
}

/**
 * The machine a run works on: one of the sender's own, each with its power word (as the new
 * chat's host menu says it) and why it can't be picked.
 */
function MachineMenu({
  machines,
  value,
  powers,
  onChange,
}: {
  machines: readonly TaskRunMachine[];
  value: TaskRunMachine | null;
  /** Each machine's power state, from GET /api/machines; missing while that loads. */
  powers: ReadonlyMap<string, MachinePower>;
  onChange: (machineId: string) => void;
}) {
  return (
    <Menu>
      <SharedTooltipTrigger
        label="Where Claude Code works on this task: one of your machines, with your Claude subscription."
        render={<MenuTrigger render={<Button size="xs" type="button" variant="ghost-muted" />} />}
      >
        <ServerIcon aria-hidden="true" />
        <span className="max-w-40 truncate">{value?.name ?? "Pick a machine"}</span>
      </SharedTooltipTrigger>
      <MenuPopup align="start" className="w-64">
        <MenuGroup>
          <MenuGroupLabel>Runs on</MenuGroupLabel>
          <MenuRadioGroup
            onValueChange={(next: string) => {
              if (next !== value?.machineId) onChange(next);
            }}
            value={value?.machineId ?? ""}
          >
            {machines.map((machine) => {
              const note = machineNote(machine);
              const power = powers.get(machine.machineId);
              const detail = [power ? powerWord(power) : null, note].filter(Boolean).join(" · ");
              return (
                <MenuRadioItem
                  closeOnClick
                  disabled={note !== null}
                  key={machine.machineId}
                  value={machine.machineId}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{machine.name}</span>
                    {detail ? <MenuItemDetail>{detail}</MenuItemDetail> : null}
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
              );
            })}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
