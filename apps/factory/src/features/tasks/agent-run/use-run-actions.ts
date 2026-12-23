// Send and Stop (D150; docs/plans/board/04-tasks.md, "Send to agent"). Send shows the run chip
// "Claude · starting" and In Progress at once (data/optimistic.ts startRunEverywhere); a refused
// Send undoes both and says why in a toast, with "Open the run" when a run already works on the
// task and "Pick another machine" when the picked machine cannot run it (design 14). Stop asks the
// server to stop the run, and when the run had moved the task, offers "Stopped. Move #12 back to
// Todo?" with one button.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { useQueryClient } from "@tanstack/react-query";

import { noteBoardChange } from "~/data/board-change";
import { startRunEverywhere } from "~/data/optimistic";
import { useMe } from "~/data/queries";
import { runWrite } from "~/data/writes";
import { ChatApiError } from "~/features/harness-chat/api";
import { useOpenRoot } from "~/features/search/root-link";
import type { StartTaskRunResponse } from "~/harness/api-types";
import type { MessageView } from "~/lib/board";

import { useUpdateTask } from "../mutations";
import { openPanelTarget, taskTargetKey } from "../task-keys";
import { taskRunApi, taskRunKeys } from "./api";
import { refreshTaskRun } from "./run-hints";
import {
  moveBackStatus,
  moveBackTitle,
  PENDING_RUN,
  type RunSummary,
  sendRefusalText,
  startBody,
} from "./run-model";
import { openSendMenuFor } from "./send-menu";

/** The refusals where another of the sender's machines may still run the task. */
const MACHINE_REFUSALS = new Set(["machine_deleted", "signed_out", "supervisor_outdated"]);

/** Shows the task's run card: in the open task panel when it shows the task, else opens it. */
function showRunCard(root: MessageView, openRoot: ReturnType<typeof useOpenRoot>): void {
  if (openPanelTarget() !== taskTargetKey("panel", root.board, root.id)) {
    openRoot(root.board, { id: root.id, channel: null });
    return;
  }
  const card = document.querySelector<HTMLElement>("[data-task-target^='panel:'] [data-run-card]");
  card?.scrollIntoView({ block: "nearest" });
  card?.focus({ preventScroll: true });
}

/** What a person picked in the Send menu. */
export interface SendPicks {
  machineId: string;
  model: string;
  note: string;
}

function refusal(error: unknown): { code: string; message: string } {
  if (error instanceof ChatApiError) return { code: error.code, message: error.message };
  return { code: "internal", message: "Couldn't send the task. Try again." };
}

/** Sends a task to Claude Code on one of the sender's machines. Resolves null when refused. */
export function useSendRun(): (
  root: MessageView,
  picks: SendPicks,
) => Promise<StartTaskRunResponse | null> {
  const queryClient = useQueryClient();
  const me = useMe();
  const openRoot = useOpenRoot();
  return async (root, picks) => {
    const task = root.task;
    if (!task) return null;
    const now = Date.now();
    const pending: RunSummary = {
      id: PENDING_RUN,
      state: "starting",
      outcome: null,
      sender: me.principal,
      actor: `${me.principal}+task-run`,
      host: "machine",
      startedAt: now,
      endedAt: null,
      seenAt: null,
    };
    // A change of its own: Mod+Z no longer undoes the latest task change (data/board-change.ts).
    noteBoardChange();
    try {
      const started = await runWrite(
        queryClient,
        (store) => startRunEverywhere(store, root.board, root.id, pending, me, now),
        () => taskRunApi.start(startBody({ board: root.board, task: root.id, ...picks })),
      );
      refreshTaskRun(queryClient, root.id);
      return started;
    } catch (error) {
      const { code, message } = refusal(error);
      const action =
        code === "run_active"
          ? { children: "Open the run", onClick: () => showRunCard(root, openRoot) }
          : MACHINE_REFUSALS.has(code)
            ? {
                children: "Pick another machine",
                onClick: () => void openSendMenuFor(root.board, root.id),
              }
            : null;
      let toast: string | null = null;
      toast = toastManager.add({
        type: "error",
        title: sendRefusalText(code, message, { id: root.id }),
        ...(action
          ? {
              actionProps: {
                children: action.children,
                onClick: () => {
                  if (toast) toastManager.close(toast);
                  action.onClick();
                },
              },
            }
          : {}),
      });
      refreshTaskRun(queryClient, root.id);
      void queryClient.invalidateQueries({ queryKey: taskRunKeys.availability });
      return null;
    }
  };
}

/** Stops a run. Resolves when the server has answered; a refusal shows a toast and rethrows. */
export function useStopRun(): (root: MessageView, run: Pick<RunSummary, "id">) => Promise<void> {
  const queryClient = useQueryClient();
  const update = useUpdateTask();
  return async (root, run) => {
    noteBoardChange();
    try {
      const answer = await runWrite(queryClient, undefined, () => taskRunApi.stop(run.id));
      refreshTaskRun(queryClient, root.id);
      const back = moveBackStatus(answer.moveBack);
      if (!back) {
        toastManager.add({ type: "success", title: "Stopped." });
        return;
      }
      let toast: string | null = null;
      toast = toastManager.add({
        type: "success",
        title: moveBackTitle(root.id, back),
        timeout: 10_000,
        actionProps: {
          children: "Move back",
          onClick: () => {
            if (toast) toastManager.close(toast);
            update(root, { status: back }, { undo: false });
          },
        },
      });
    } catch (error) {
      const { message } = refusal(error);
      toastManager.add({ type: "error", title: `Couldn't stop the run: ${message}` });
      throw error;
    }
  };
}
