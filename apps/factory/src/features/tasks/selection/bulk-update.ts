// Sends a change to many tasks at once (POST tasks/bulk through the board's rpc, ops.updateTasks):
// every task changes at once on the page, the server answers one result per task, and the tasks
// it refused go back to what they were while the notice names them. More than 100 tasks go in
// calls of 100, one after another (data/call.ts keeps writes in order), with one notice for all.
// The notice shows at once, with Undo, saying what the change does; the server's answer changes
// its words in place when some tasks did not change. The page then shows each task as the server
// answered it: the changed ones, and the refused ones as they are now (a task changed since) or
// as they were. The notice's Undo (or Mod+Z, also after its notice closed, and while the change is
// being saved) shows the tasks' earlier values at once, and sends each changed task's earlier
// values in one change, built from the server's answer, leaving alone a task someone changed
// since; it waits for the save, runs once, and "Undoing…" and its result show in the change's
// notice, in place (../undo.ts). After an Undo, focus goes back to the list's row.
import { useQueryClient } from "@tanstack/react-query";

import { cacheStore } from "~/data/local-store";
import { sendMutation } from "~/data/mutations";
import { holdOptimistic } from "~/data/writes";
import { type Actor, findMessages, setTasksEverywhere } from "~/data/optimistic";
import { useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { api } from "~/lib/api";
import { actorName, errorText, type MessageView } from "~/lib/board";

import {
  type BulkChange,
  type BulkFailure,
  type BulkItem,
  type BulkPlan,
  bulkToast,
  chunks,
  planBulk,
  undoFor,
  undoingToast,
  undoToast,
} from "./selection-model";
import { restoreFocusAfterUndo, trackFocusOutsideToasts } from "../task-keys";
import { createUndo, startTaskChange, type UndoOutcome } from "../undo";
import { focusedRowId, useSelectionStore } from "./selection";

type QueryClient = ReturnType<typeof useQueryClient>;

interface Sent {
  /** Each changed task as the server answered it. */
  ok: Map<string, MessageView>;
  failures: BulkFailure[];
}

/**
 * Sends `items` in calls of 100, showing `shown` (each task as the change makes it) at once.
 * Answers which tasks changed, as the server made them, and which failed. A failed task is shown
 * as the server says it is now (on task_changed), or else as in `rollback`. A call that fails as
 * a whole puts back what it showed and counts its tasks as failed. When `undoShown()` answers
 * true, an Undo already shows the changed tasks' earlier values, so they are left as shown.
 */
async function sendBulk(
  queryClient: QueryClient,
  board: string,
  items: readonly BulkItem[],
  shown: ReadonlyMap<string, MessageView>,
  rollback: ReadonlyMap<string, MessageView>,
  me: Actor,
  undoShown: () => boolean = () => false,
): Promise<Sent> {
  const ok = new Map<string, MessageView>();
  const failures: BulkFailure[] = [];
  const current: MessageView[] = [];
  // The selection keeps the tasks as the change shows them: a task it moves into a group not
  // loaded yet is in no loaded list for a moment, and still matches the view.
  const { remember } = useSelectionStore.getState();
  remember([...shown.values()]);
  const calls = chunks(items).map((updates) =>
    sendMutation(queryClient, api.board.updateTasks, { board, updates }, (store) =>
      setTasksEverywhere(
        store,
        board,
        updates.map((item) => shown.get(String(item.id))!).filter(Boolean),
        me,
        Date.now(),
      ),
    ).then(
      ({ results }) => results,
      (error: unknown) =>
        updates.map((item) => ({
          id: String(item.id),
          ok: false as const,
          error: { code: "failed", message: `#${String(item.id)}: ${errorText(error)}` },
        })),
    ),
  );
  const answers = await Promise.all(calls);
  const keepShown = undoShown();
  for (const results of answers) {
    for (const result of results) {
      if (result.ok) {
        ok.set(result.id, result.task);
        if (!keepShown) current.push(result.task);
        continue;
      }
      const { code, message } = result.error;
      failures.push({ id: result.id, code, message });
      const now = "task" in result.error ? result.error.task : undefined;
      const back = now ?? rollback.get(result.id);
      if (back) current.push(back);
    }
  }
  if (current.length > 0) {
    setTasksEverywhere(cacheStore(queryClient), board, current, me, Date.now());
    remember(current);
  }
  return { ok, failures };
}

/** The notice when an Undo of many tasks finds the server moved none of them. */
export const NOTHING_TO_UNDO = "Nothing to undo: no task was changed.";

/**
 * Changes every task in `roots` the same way (Status, Assignee, Priority or a label from the
 * bar), with one notice and one Undo. Tasks the change leaves as they are send nothing. Mod+Z
 * runs the Undo from the moment the change is made, while it is still being saved, until its
 * notice closes; the notice's Undo button works until the notice is gone, also while it fades
 * out.
 */
export function useBulkUpdate(): (
  board: string,
  roots: readonly MessageView[],
  change: BulkChange,
) => void {
  const queryClient = useQueryClient();
  const me = useMe();
  const names = useActorNames();
  const nameOf = (actor: string) => names.get(actor) ?? actorName(actor);

  /** Sends the Undo of the tasks the change moved, and answers what its notice says. */
  const undo = async (
    board: string,
    plans: readonly BulkPlan[],
    change: BulkChange,
    sent: Sent,
  ): Promise<UndoOutcome> => {
    const changed = plans.flatMap((plan) => {
      const server = sent.ok.get(plan.id);
      return server ? [{ plan, server }] : [];
    });
    // Nothing was saved, so nothing is undone: the notice says why the change failed, without
    // Retry (a retry would make the change the person undid).
    if (changed.length === 0) {
      const failed = bulkToast(change, 0, sent.failures, nameOf, me);
      return { notice: { type: "error", title: failed.title }, keep: true };
    }
    const undone = changed.flatMap(({ plan, server }) => {
      const item = undoFor(plan, server);
      return item ? [{ plan, server, item }] : [];
    });
    if (undone.length === 0)
      return { notice: { type: "info", title: NOTHING_TO_UNDO }, keep: true };
    const items = undone.map(({ item }) => item);
    const shown = new Map(undone.map(({ plan }) => [plan.id, plan.before]));
    const rollback = new Map(undone.map(({ plan, server }) => [plan.id, server]));
    // Each task then shows as the server answered the Undo, so what the press showed is kept.
    const { ok, failures } = await sendBulk(queryClient, board, items, shown, rollback, me);
    return {
      notice: {
        type: failures.length > 0 ? "info" : "success",
        title: undoToast(ok.size, failures),
      },
      keep: true,
    };
  };

  const run = async (
    board: string,
    roots: readonly MessageView[],
    change: BulkChange,
    now: number,
  ): Promise<void> => {
    const plans = planBulk(roots, change, me, now);
    if (plans.length === 0) return;
    const shown = new Map(plans.map((plan) => [plan.id, plan.after]));
    const rollback = new Map(plans.map((plan) => [plan.id, plan.before]));
    const items = plans.map((plan) => plan.item);
    // Whether Undo was pressed: then the earlier values show, and the answer leaves them.
    let pressed = false;
    const saving = sendBulk(queryClient, board, items, shown, rollback, me, () => pressed);
    let sent: Sent | null = null;
    void saving.then((answer) => (sent = answer));
    // Pressing Undo shows the earlier values at once: of every task while the change is being
    // saved, else of the tasks the server changed.
    const showBefore = () => {
      pressed = true;
      const saved = sent;
      const back = plans
        .filter((plan) => saved === null || saved.ok.has(plan.id))
        .map((plan) => plan.before);
      useSelectionStore.getState().remember(back);
      return holdOptimistic(queryClient, (store) =>
        setTasksEverywhere(store, board, back, me, Date.now()),
      );
    };
    // The row focus goes back to after Undo when nothing better is known: the focused row the
    // change moved, else the first task it changed (the bar sends them in the list's order).
    trackFocusOutsideToasts();
    const focusedId = focusedRowId();
    const fallbackId = plans.some((plan) => plan.id === focusedId) ? focusedId! : plans[0]!.id;
    // Mod+Z undoes this change at once, also before the server has answered: the Undo waits
    // for the save. Its notice takes the earlier change's place (undo.ts startTaskChange).
    const notice = startTaskChange((_by, before) => {
      if (undoing.started()) return;
      restoreFocusAfterUndo(before, board, fallbackId);
      void undoing.run();
    });
    const undoing = createUndo(saving, (answer) => undo(board, plans, change, answer), {
      show: showBefore,
      pending: undoingToast(plans.length),
      notices: notice,
    });
    // The notice says what the change does at once, as the page shows it, with its Undo; the
    // server's answer changes its words in place only when some tasks did not change.
    const expected = bulkToast(change, plans.length, [], nameOf, me);
    notice.show({ type: "success", title: expected.title });
    const { ok, failures } = await saving;
    // Undone while it was being saved: the Undo's notice is the only one.
    if (undoing.started()) return;
    const toast = bulkToast(change, ok.size, failures, nameOf, me);
    if (!toast.ok) {
      const retry = () => {
        // The tasks as the page shows them now, so a retry changes what is still to change.
        const ids = new Set(plans.map((plan) => plan.id));
        const fresh = findMessages(cacheStore(queryClient), board, ids);
        void run(
          board,
          plans.map((plan) => fresh.get(plan.id) ?? plan.before),
          change,
          Date.now(),
        );
      };
      notice.fail({
        type: "error",
        title: toast.title,
        // The retried change's notice takes this one's place.
        action: { children: "Retry", onClick: retry },
      });
      return;
    }
    if (toast.title !== expected.title) {
      notice.show({ type: failures.length > 0 ? "info" : "success", title: toast.title });
    }
  };

  return (board, roots, change) => void run(board, roots, change, Date.now());
}
