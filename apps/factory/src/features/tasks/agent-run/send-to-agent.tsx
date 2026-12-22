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
// aria-disabled, not disabled, so a click still opens the menu with the reason and its link. Its
// tooltip does not open again when focus comes back to it as the menu closes. At phone width the
// header's button is its icon alone, and the menu is a bottom sheet with a full-width Send.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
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
import {
  SharedTooltipTrigger,
  useSharedTooltip,
  withSharedTooltip,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";
import { useQuery } from "@tanstack/react-query";
import { BotIcon, KeyRoundIcon, ServerIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from "react";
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
import { useSession } from "~/lib/session";
import { isOverlayOpen, SEND_TO_AGENT_SHORTCUT, shortcutText, useIsMac } from "~/shell/shortcuts";

import { useMenuFocus } from "../menu-focus";
import { rowLink, taskTargetKey } from "../task-keys";
import { availabilityQuery, optionsQuery } from "./api";
import { BlockLine } from "./block-line";
import { RunChip } from "./run-chip";
import "./run-hints";
import {
  footerLine,
  isOpenRun,
  machineNote,
  machineProblem,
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
  // When the menu closes, focus stays where the person put it, or goes back to what had it before
  // Mod+Shift+Enter opened the menu, else to this button, also from the sheet at phone width,
  // which has no trigger (menu-focus.ts). Once Send has started a run the button is gone, and the
  // run's Stop (or the task's row) takes focus a frame later (RunControls, focusRow); until then
  // nothing else is focused, where Base UI would pick whatever had focus last on the page, such
  // as the top bar's Back.
  const {
    triggerRef,
    popupRef,
    pressed,
    finalFocus: returnFocus,
  } = useMenuFocus(open, { fallback: false });
  // The menu just closed, so the focus that comes back to the button is not a fresh one.
  const [closing, setClosing] = useState(false);
  const changeOpen = (next: boolean) => {
    if (next) pressed();
    if (!next && open) setClosing(true);
    setOpen(next);
  };
  const phone = useMediaQuery("max-sm");
  const mac = useIsMac();
  const reasonId = useId();
  // Whether the button comes at all is known at first paint: the deployment's switch arrives with
  // the session, before the page draws. The availability (the person's machines, slower) only
  // says whether it is disabled, so the header and the rows have their final size from the start.
  const runsOn = useSession().taskRuns;
  const comes = sendShown(runsOn, task, canPost);
  const availability = useQuery({ ...availabilityQuery(), enabled: comes });
  // The availability's own switch is the same setting, so it says off only in a deployment that
  // changed it since the page loaded.
  const shown = comes && availability.data?.enabled !== false;
  // The menu can open once the button is drawn, not while its place is held.
  const ready = shown && !availability.isPending;
  const header = place === "header";
  const key = taskTargetKey(header ? "panel" : "row", root.board, root.id);
  useEffect(() => {
    if (!ready) return;
    return registerSendMenu(key, () => setOpen(true));
  }, [ready, key]);
  useHotkeys(
    SEND_TO_AGENT_SHORTCUT.hotkey,
    (event) => {
      if (isOverlayOpen({ ignorePanels: true })) return;
      event.preventDefault();
      setOpen(true);
    },
    { enabled: header && ready, enableOnFormTags: true, enableOnContentEditable: true },
  );
  // At phone width the header's button is its icon alone, so it shares a line with Labels and
  // the task's number (task-header-controls.tsx); its aria-label still names it.
  const triggerProps = header
    ? ({ className: "shrink-0", size: "xs", variant: "outline" } as const)
    : ({
        className:
          "relative z-10 opacity-0 group-hover/task:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 max-sm:hidden",
        size: "icon-xs",
        variant: "ghost-muted",
      } as const);
  if (!shown) return null;
  // Until the availability answers, the button's place is kept, unseen: in a narrow panel it
  // starts the header's second line, and the description below would move when it came. If the
  // availability cannot be read, the button shows without a reason; its menu asks again.
  if (availability.isPending) {
    return (
      <span
        aria-hidden="true"
        className={cn("invisible flex shrink-0", !header && "max-sm:hidden")}
        data-send-placeholder=""
        inert
      >
        <Button tabIndex={-1} type="button" {...triggerProps}>
          <BotIcon aria-hidden="true" />
          {header ? <span className="max-sm:hidden">Send to agent</span> : null}
        </Button>
      </span>
    );
  }
  const block = availability.data ? sendBlock(availability.data) : null;
  const tooltip = block
    ? block.text
    : `Send to agent (${shortcutText(SEND_TO_AGENT_SHORTCUT.keys, mac)})`;
  // Starts with the visible words, so a voice command "click Send to agent" finds it.
  const label = `Send to agent: #${root.id}`;
  const content = (
    <span className={header ? "contents" : "sr-only"}>
      <span className={cn("max-sm:hidden", block && "text-muted-foreground")}>Send to agent</span>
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
  const menu = (
    <SendMenu onDone={() => changeOpen(false)} phone={phone} place={place} root={root} />
  );
  if (phone) {
    return (
      <>
        <SendTooltip
          closing={closing}
          onReturn={() => setClosing(false)}
          label={tooltip}
          render={
            <Button
              aria-label={label}
              onClick={() => {
                pressed();
                setOpen(true);
              }}
              ref={triggerRef}
              type="button"
              {...blockedProps}
              {...triggerProps}
            />
          }
        >
          <BotIcon aria-hidden="true" />
          {content}
        </SendTooltip>
        <Sheet onOpenChange={changeOpen} open={open}>
          <SheetPopup
            className="max-h-[90dvh]"
            data-send-menu=""
            finalFocus={returnFocus}
            ref={popupRef}
            side="bottom"
          >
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
    <Popover onOpenChange={changeOpen} open={open}>
      <SendTooltip
        closing={closing}
        onReturn={() => setClosing(false)}
        label={tooltip}
        render={
          <PopoverTrigger
            render={
              <Button
                aria-label={label}
                ref={triggerRef}
                type="button"
                {...blockedProps}
                {...triggerProps}
              />
            }
          />
        }
      >
        <BotIcon aria-hidden="true" />
        {content}
      </SendTooltip>
      <PopoverPopup
        align="start"
        className="w-[min(24rem,calc(100vw-2rem))]"
        data-send-menu=""
        finalFocus={returnFocus}
        ref={popupRef}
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

/**
 * The button's tooltip (its shortcut, or why it is disabled). Hover and a fresh keyboard focus
 * open it, but not the focus that comes back to the button when its menu closes: the tooltip
 * would then cover the task's title and controls until focus moved on.
 */
function SendTooltip({
  label,
  render,
  closing,
  onReturn,
  children,
}: {
  label: string;
  render: ReactElement;
  /** The menu has closed and the button has not had focus since. */
  closing: boolean;
  /** The button has had focus since the menu closed. */
  onReturn: () => void;
  children: ReactNode;
}) {
  const tooltip = useSharedTooltip({ render: () => label, contentKey: label, side: "top" });
  if (!tooltip) {
    return (
      <SharedTooltipTrigger label={label} render={render}>
        {children}
      </SharedTooltipTrigger>
    );
  }
  return withSharedTooltip(
    render,
    {
      ...tooltip,
      onFocus: (event) => {
        if (closing) onReturn();
        const from = event.relatedTarget;
        // From the menu, or from nothing (the menu was gone first): focus coming back.
        if (
          closing &&
          (!(from instanceof Element) || !from.isConnected || from.closest("[data-send-menu]"))
        ) {
          return;
        }
        tooltip.onFocus(event);
      },
    },
    children,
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
  const problem = machine ? machineProblem(machine) : null;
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
      {problem && !block ? (
        <p className="text-warning-foreground text-xs" role="status">
          {problem.text}{" "}
          {problem.settings ? (
            <Link className="underline underline-offset-2" to="/settings/machines">
              Open Settings → Machines
            </Link>
          ) : null}
        </p>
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
