// What you may do to a task right now, as one list the task rows and task panel share.
// Exactly one main action is picked by
// state (ready: Claim, yours: Complete, waiting for approval: Approve, waiting for an answer:
// Answer, failed: Reopen), one secondary, and the rest go in a menu with destructive ones last.
// The rules mirror the server's (packages/backend/src/lib/tasks.ts); the server stays the
// judge, and an optimistic change is rolled back when it refuses (data/writes.ts).
// After t3code@cba2f06 apps/web/src/components/issue/IssueDetailPanel.tsx (state menu) and
// apps/web/src/components/workflows/WorkflowInbox.tsx (one main decision per item).
import {
  CheckIcon,
  CircleCheckIcon,
  CirclePauseIcon,
  CirclePlayIcon,
  CircleSlashIcon,
  CircleXIcon,
  ZapIcon,
  type LucideIcon,
  MessageSquareReplyIcon,
  RotateCcwIcon,
  TimerResetIcon,
  UndoIcon,
  XIcon,
} from "lucide-react";
import { createElement, type ReactNode, useState } from "react";

import { type Me, useMe } from "~/data/queries";
import {
  type HeldClaim,
  type MessageView,
  newClaimToken,
  type TaskView,
  useHeldClaim,
} from "~/lib/board";

import { type TaskCommand, useTaskCommand } from "./mutations";
import { TaskActionDialog } from "./task-action-dialog";

/**
 * The caller's rights on the task. The thread query's rights fit (they carry
 * `owner`); a channel's rights fit too, and then `owner` is worked out from the task.
 */
export interface TaskRights {
  post: boolean;
  label: boolean;
  manage: boolean;
  react?: boolean;
  /** May act as the task's owner (the owner, or anyone with manage). */
  owner?: boolean;
}

/** Person permissions in the task scope, after can() in packages/backend/src/lib/caller.ts. */
export function taskScopeRights(me: Pick<Me, "role">): TaskRights {
  return { post: true, react: true, label: true, manage: me.role === "owner" };
}

export type TaskActionId =
  | "claim"
  | "complete"
  | "release"
  | "renew"
  | "pause"
  | "hold"
  | "unblock"
  | "approve"
  | "reject"
  | "answer"
  | "reopen"
  | "fail"
  | "cancel";

export interface TaskAction {
  id: TaskActionId;
  /** The button's words: "Claim", "Complete", … */
  label: string;
  /** One line on what it does, for tooltips and menus. */
  hint: string;
  icon: LucideIcon;
  destructive: boolean;
  /** Opens a dialog first, for a reason, a result, an answer or a confirmation. */
  asks: boolean;
  run: () => void;
}

export interface TaskActions {
  board: string;
  id: string;
  task: TaskView | null;
  /** You may act as the task's owner. */
  owner: boolean;
  /** This tab holds the task's live claim. */
  mine: boolean;
  /** The claim is yours, but another tab or session holds its token. */
  claimedElsewhere: boolean;
  /** The claim token this tab holds, if any. */
  held: HeldClaim | null;
  canAssign: boolean;
  canChangeNeeds: boolean;
  /** You may answer a needs_input hold in place (owner, and you may post). */
  canAnswer: boolean;
  primary: TaskAction | null;
  secondary: TaskAction | null;
  /** Other changes, for a "More" menu. */
  more: TaskAction[];
  /** Fail and cancel: last in menus, in red. */
  destructive: TaskAction[];
  /** Every allowed change in the order above, for the state menu. */
  all: TaskAction[];
  /** A change is on its way to the server. */
  pending: boolean;
  assign: (actor: string | null) => void;
  /** Sets what the task needs. needsMet: whether every need is completed, when known. */
  setNeeds: (ids: string[], needsMet?: boolean) => void;
  /** Answers a needs_input hold: posts the answer in the task's chat, then unblocks. */
  answer: (text: string) => void;
  /** The dialog the asking actions open. Render it once, anywhere under the actions. */
  dialog: ReactNode;
}

const OPEN = new Set(["waiting", "ready", "claimed", "blocked"]);

interface ActionInfo {
  label: string;
  hint: string;
  icon: LucideIcon;
  destructive?: boolean;
  asks?: boolean;
}

const ACTIONS: Record<TaskActionId, ActionInfo> = {
  claim: { label: "Claim", hint: "Take this task and start on it.", icon: ZapIcon },
  complete: {
    label: "Mark done",
    hint: "Mark it done, with an optional result.",
    icon: CircleCheckIcon,
    asks: true,
  },
  release: {
    label: "Release",
    hint: "Give the claim back so someone else can take it.",
    icon: UndoIcon,
    asks: true,
  },
  renew: {
    label: "Renew lease",
    hint: "Keep the claim for another 15 minutes.",
    icon: TimerResetIcon,
  },
  pause: {
    label: "Ask for input",
    hint: "Pause and ask the owner a question.",
    icon: CirclePauseIcon,
    asks: true,
  },
  hold: {
    label: "Put on hold",
    hint: "Nobody can claim it until it comes off hold.",
    icon: CirclePauseIcon,
    asks: true,
  },
  unblock: {
    label: "Unblock",
    hint: "Take it off hold so it can be claimed.",
    icon: CirclePlayIcon,
  },
  approve: { label: "Approve", hint: "Let the work go ahead.", icon: CheckIcon },
  reject: {
    label: "Reject",
    hint: "Say no: the task is canceled.",
    icon: XIcon,
    destructive: true,
    asks: true,
  },
  answer: {
    label: "Answer",
    hint: "Reply in the task's chat and unblock it.",
    icon: MessageSquareReplyIcon,
    asks: true,
  },
  reopen: { label: "Reopen", hint: "Try it again.", icon: RotateCcwIcon },
  fail: {
    label: "Fail",
    hint: "End your claim and mark it failed.",
    icon: CircleXIcon,
    destructive: true,
    asks: true,
  },
  cancel: {
    label: "Cancel task",
    hint: "Call it off for good.",
    icon: CircleSlashIcon,
    destructive: true,
    asks: true,
  },
};

// Changes on their way, per task and kind, across this tab, so a double click
// (or the same button in the panel and the list) sends once.
const inFlight = new Set<string>();

/** May this person act as the task's owner? Mirrors ownerOf on the server, for a person. */
function ownsTask(task: TaskView, rights: TaskRights, principal: string): boolean {
  if (rights.owner !== undefined) return rights.owner;
  if (rights.manage) return true;
  return task.owner === principal && (rights.post || rights.label);
}

/**
 * The changes you may make to a task root right now, ready to render. `root` is the task's
 * root message (its `task` must be set); `rights` are yours on the task. Render
 * `actions.dialog` once below the buttons.
 */
export function useTaskActions(
  root: MessageView,
  rights: TaskRights,
  options: { needsMet?: boolean } = {},
): TaskActions {
  const me = useMe();
  const board = root.board;
  const id = root.id;
  const task = root.task ?? null;
  const held = useHeldClaim(board, id);
  const command = useTaskCommand();
  const [asking, setAsking] = useState<TaskActionId | null>(null);

  const send = (cmd: TaskCommand) => {
    const key = `${cmd.board}/${cmd.id}/${cmd.kind}`;
    if (inFlight.has(key)) return;
    inFlight.add(key);
    command
      .mutateAsync(cmd)
      .catch(() => {
        // The mutation's onError already showed the error.
      })
      .finally(() => inFlight.delete(key));
  };

  const empty: TaskActions = {
    board,
    id,
    task,
    owner: false,
    mine: false,
    claimedElsewhere: false,
    held,
    canAssign: false,
    canChangeNeeds: false,
    canAnswer: false,
    primary: null,
    secondary: null,
    more: [],
    destructive: [],
    all: [],
    pending: command.isPending,
    assign: () => {},
    setNeeds: () => {},
    answer: () => {},
    dialog: null,
  };
  if (!task || root.deleted) return empty;

  const owner = ownsTask(task, rights, me.principal);
  const claim = task.claim;
  const mine = Boolean(claim && held && claim.actor === me.actor && held.epoch === claim.epoch);
  const claimedElsewhere = Boolean(claim && claim.actor === me.actor && !mine);
  const proof = mine && held ? { epoch: held.epoch, token: held.token } : null;
  const holdKind = task.state === "blocked" ? (task.hold?.kind ?? null) : null;
  const needsMet = options.needsMet === undefined ? {} : { needsMet: options.needsMet };
  const ref = { board, id };

  const runNow = (actionId: TaskActionId) => {
    switch (actionId) {
      case "claim":
        send({ ...ref, kind: "claim", token: newClaimToken(), expectEpoch: task.epoch + 1 });
        return;
      case "renew":
        if (proof) send({ ...ref, kind: "renew", ...proof });
        return;
      case "unblock":
      case "approve":
        send({ ...ref, kind: "unblock", ...needsMet });
        return;
      case "reopen":
        send({ ...ref, kind: "reopen", ...needsMet });
        return;
      default:
        setAsking(actionId);
    }
  };

  /** What the dialog sends once it has its text. */
  const submit = (actionId: TaskActionId, value: string) => {
    switch (actionId) {
      case "complete":
        if (proof) send({ ...ref, kind: "complete", ...proof, result: value });
        return;
      case "release":
        if (proof) send({ ...ref, kind: "release", ...proof });
        return;
      case "pause":
        if (proof)
          send({ ...ref, kind: "pause", ...proof, reason: value, holdKind: "needs_input" });
        return;
      case "fail":
        if (proof) send({ ...ref, kind: "fail", ...proof, reason: value });
        return;
      case "hold":
        send({ ...ref, kind: "hold", reason: value });
        return;
      case "reject":
      case "cancel":
        send({ ...ref, kind: "cancel", reason: value });
        return;
      case "answer":
        send({ ...ref, kind: "answer", channel: root.channel, text: value, ...needsMet });
        return;
      default:
        return;
    }
  };

  const action = (actionId: TaskActionId): TaskAction => {
    const info = ACTIONS[actionId];
    return {
      id: actionId,
      label: info.label,
      hint: info.hint,
      icon: info.icon,
      destructive: info.destructive ?? false,
      asks: info.asks ?? false,
      run: () => runNow(actionId),
    };
  };

  const canClaim =
    rights.label && task.state === "ready" && (task.for === null || task.for === me.actor);
  const canAnswer = owner && rights.post && holdKind === "needs_input";
  let primary: TaskAction | null = null;
  let secondary: TaskAction | null = null;
  const more: TaskAction[] = [];
  const destructive: TaskAction[] = [];

  if (mine) {
    primary = action("complete");
    secondary = action("release");
    more.push(action("renew"), action("pause"));
    destructive.push(action("fail"));
  } else if (canClaim) {
    primary = action("claim");
  }

  if (owner) {
    if (task.state === "blocked") {
      if (holdKind === "awaiting_approval") {
        primary ??= action("approve");
        secondary ??= action("reject");
      } else if (canAnswer) {
        primary ??= action("answer");
        secondary ??= action("unblock");
      } else {
        primary ??= action("unblock");
      }
    }
    if (task.state === "failed") primary ??= action("reopen");
    if ((task.state === "waiting" || task.state === "ready") && !claim) {
      more.push(action("hold"));
    }
    if ((OPEN.has(task.state) || task.state === "failed") && holdKind !== "awaiting_approval") {
      destructive.push(action("cancel"));
    }
  }
  if (!primary && secondary) {
    primary = secondary;
    secondary = null;
  }
  const all = [primary, secondary, ...more, ...destructive].filter(
    (a): a is TaskAction => a !== null,
  );

  const editable = owner && OPEN.has(task.state);
  const dialog = createElement(TaskActionDialog, {
    action: asking,
    id,
    hold: task.hold,
    onClose: () => setAsking(null),
    onSubmit: (value: string) => {
      if (asking) submit(asking, value);
      setAsking(null);
    },
  });

  return {
    board,
    id,
    task,
    owner,
    mine,
    claimedElsewhere,
    held,
    canAssign: editable,
    canChangeNeeds: editable && !claim,
    canAnswer,
    primary,
    secondary,
    more,
    destructive,
    all,
    pending: command.isPending,
    assign: (actor) => {
      if (editable && actor !== task.for) send({ ...ref, kind: "assign", for: actor });
    },
    setNeeds: (ids, met) => {
      if (!editable) return;
      const same =
        ids.length === task.needs.length && ids.every((need) => task.needs.includes(need));
      if (same) return;
      send({ ...ref, kind: "needs", needs: ids, ...(met === undefined ? {} : { needsMet: met }) });
    },
    answer: (text) => {
      if (canAnswer && text.trim()) {
        send({ ...ref, kind: "answer", channel: root.channel, text: text.trim(), ...needsMet });
      }
    },
    dialog,
  };
}
