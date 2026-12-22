// Changing many tasks at once, as in Linear (docs/plans/board/04-tasks.md#changing-many-tasks-at-once):
// which rows are selected, the bar's values, what one change sends for each task, its Undo, and
// what the toast says. Pure, so it is tested; selection.tsx keeps the state and the keys, and
// bulk-update.ts sends the change.
import { applyTaskUpdate, type Actor } from "~/data/optimistic";
import { undoArgs } from "~/features/tasks/mutations";
import { labelText } from "~/components/label-chips";
import { taskPriorityLabel } from "~/components/task-priority";
import { taskStatusLabel } from "~/components/task-status";
import type { FunctionArgs } from "~/lib/api";
import type { api } from "~/lib/api";
import {
  type MessageView,
  parseLabels,
  type TaskPriority,
  type TaskStatus,
  type TaskView,
} from "~/lib/board";

import { NO_SELECTION } from "./empty";

// ---------- selecting ----------

/**
 * The selected rows: their IDs in the order they were selected, the row a range starts from
 * (the last row clicked or toggled), and the row a Shift+arrow range ends at.
 */
export interface Selection {
  ids: readonly string[];
  anchor: string | null;
  head: string | null;
}

export { NO_SELECTION };

/** x on a row, or a click on its checkbox: selects or unselects it, and starts ranges there. */
export function toggleRow(selection: Selection, id: string): Selection {
  const has = selection.ids.includes(id);
  return {
    ids: has ? selection.ids.filter((x) => x !== id) : [...selection.ids, id],
    anchor: id,
    head: id,
  };
}

/** The rows from `a` to `b` in list order, both included; [] when either is not listed. */
export function rowsBetween(order: readonly string[], a: string, b: string): string[] {
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i < 0 || j < 0) return [];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

function union(ids: readonly string[], more: readonly string[]): string[] {
  const out = [...ids];
  for (const id of more) if (!out.includes(id)) out.push(id);
  return out;
}

/**
 * Shift+click: selects the rows from the last row clicked to this one, keeping what was
 * selected. With no earlier row (or one no longer listed), it selects this row alone.
 */
export function selectRange(selection: Selection, order: readonly string[], id: string): Selection {
  const anchor =
    selection.anchor !== null && order.includes(selection.anchor) ? selection.anchor : id;
  return { ids: union(selection.ids, rowsBetween(order, anchor, id)), anchor, head: id };
}

/**
 * Shift+Up and Shift+Down (and Shift+k, Shift+j): extend or shrink the range from the focused
 * row by one row. A focused row inside the selection becomes the range's end (focus moved with
 * j or k, or a Shift+click that left focus where it was), keeping its start; an unselected one
 * starts a new range. Answers the selection and the row to focus, or null when nothing changes.
 */
export function extendRange(
  selection: Selection,
  order: readonly string[],
  focused: string,
  step: 1 | -1,
): { selection: Selection; focus: string } | null {
  const inRange = (id: string | null): id is string => id !== null && order.includes(id);
  const fresh = !selection.ids.includes(focused) || !inRange(selection.head);
  const anchor = !fresh && inRange(selection.anchor) ? selection.anchor : focused;
  const end = order[order.indexOf(focused) + step] ?? focused;
  if (!fresh && end === focused && selection.head === focused) return null;
  // The range as it was is replaced by the one from its start to the new end.
  const old = new Set(fresh ? [] : rowsBetween(order, anchor, selection.head!));
  const kept = selection.ids.filter((id) => !old.has(id) || id === anchor);
  return {
    selection: { ids: union(kept, rowsBetween(order, anchor, end)), anchor, head: end },
    focus: end,
  };
}

/** Mod+A: every loaded row in the view. */
export function selectAll(selection: Selection, order: readonly string[]): Selection {
  return { ids: union(selection.ids, order), anchor: selection.anchor, head: selection.head };
}

/** The selection with only the rows that are still listed, after a row left the list. */
export function keepListed(selection: Selection, known: (id: string) => boolean): Selection {
  const ids = selection.ids.filter(known);
  return ids.length === selection.ids.length ? selection : { ...selection, ids };
}

// ---------- the bar ----------

export const MIXED = Symbol("mixed");
export type Mixed = typeof MIXED;

/** The one value every task has, or MIXED when they differ (the bar then says "Mixed"). */
export function commonValue<T>(values: readonly T[]): T | Mixed | null {
  if (values.length === 0) return null;
  const first = values[0]!;
  return values.every((value) => value === first) ? first : MIXED;
}

/** "3 selected". */
export function selectedText(count: number): string {
  return `${count} selected`;
}

/** A label's value in the labels menu, one per label: "area=db". It shows as "area: db". */
export function labelPair(key: string, value: string): string {
  return `${key}=${value}`;
}

/**
 * The one label typed in the bar's Labels menu, "area: db" or "area=db", read as every other
 * label box reads it (lib/board.ts parseLabels); or why it is no label the board takes, to show
 * in the menu instead of dropping what was typed.
 */
export function labelToAdd(text: string): { key: string; value: string } | { error: string } {
  let labels: Record<string, string>;
  try {
    labels = parseLabels(text);
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : "Write labels as key: value." };
  }
  const entries = Object.entries(labels);
  const [first] = entries;
  if (!first) return { error: "Write labels as key: value." };
  if (entries.length > 1) return { error: "Add one label at a time." };
  return { key: first[0], value: first[1] };
}

/** How many of the tasks have the label: all, some or none. */
export function labelState(
  roots: readonly MessageView[],
  key: string,
  value: string,
): "all" | "some" | "none" {
  const count = roots.filter((root) => root.labels[key] === value).length;
  return count === 0 ? "none" : count === roots.length ? "all" : "some";
}

// ---------- one change, and its Undo ----------

/** What the bar changes on every selected task: one field, or one label added or removed. */
export type BulkChange =
  | { status: TaskStatus }
  | { assignee: string | null }
  | { priority: TaskPriority }
  | { label: { key: string; value: string; remove: boolean } };

export type BulkItem = FunctionArgs<typeof api.board.updateTasks>["updates"][number];

/** One task in a change: what it was, what the page shows it becomes, and what is sent. */
export interface BulkPlan {
  id: string;
  change: BulkChange;
  before: MessageView;
  /** The task and its labels after the change, as the page expects the server to make them. */
  after: MessageView;
  item: BulkItem;
}

function withLabels(
  labels: Record<string, string>,
  add: Record<string, string>,
  remove: readonly string[],
): Record<string, string> {
  const next = { ...labels, ...add };
  for (const key of remove) delete next[key];
  return next;
}

/**
 * What a change sends for each task it changes: tasks it leaves as they are (already Done, the
 * label already there) are left out. Its Undo is built from the server's answer (undoFor).
 */
export function planBulk(
  roots: readonly MessageView[],
  change: BulkChange,
  me: Actor,
  now: number,
): BulkPlan[] {
  const plans: BulkPlan[] = [];
  for (const root of roots) {
    const before = root.task;
    if (!before || root.deleted) continue;
    if ("label" in change) {
      const { key, value, remove } = change.label;
      const current = root.labels[key];
      if (remove ? current !== value : current === value) continue;
      const add = remove ? {} : { [key]: value };
      const unset = remove ? [key] : [];
      const after = { ...root, labels: withLabels(root.labels, add, unset) };
      plans.push({
        id: root.id,
        change,
        before: root,
        after,
        item: { id: root.id, labels: remove ? { remove: unset } : { add } },
      });
      continue;
    }
    const task = applyTaskUpdate(before, change, me, now);
    if (task === before) continue;
    plans.push({
      id: root.id,
      change,
      before: root,
      after: { ...root, task },
      item: { id: root.id, ...change },
    });
  }
  return plans;
}

/**
 * The Undo of one task's change, from the task as the server answered it (`server`): each field
 * the change moved goes back to its earlier value, expecting what the server set (409
 * task_changed when someone changed it since). A field the page expected to move but the server
 * left alone (it assigns the mover only when nobody was assigned) is not undone. A label goes
 * back to its earlier value only if it still holds what the change set (`if`, 409
 * label_conflict). null: nothing to undo.
 */
export function undoFor(plan: BulkPlan, server: MessageView): BulkItem | null {
  const { change, before } = plan;
  if ("label" in change) {
    const { key } = change.label;
    const was = before.labels[key];
    return {
      id: plan.id,
      labels: {
        ...(was === undefined ? { remove: [key] } : { add: { [key]: was } }),
        if: { [key]: server.labels[key] ?? null },
      },
    };
  }
  const was = before.task;
  const expected = plan.after.task;
  const actual = server.task;
  if (!was || !expected || !actual) return null;
  const moved: TaskView = { ...was };
  if (expected.status !== was.status && actual.status === expected.status) {
    moved.status = actual.status;
  }
  if (expected.assignee !== was.assignee && actual.assignee === expected.assignee) {
    moved.assignee = actual.assignee;
  }
  if (expected.priority !== was.priority && actual.priority === expected.priority) {
    moved.priority = actual.priority;
  }
  const args = undoArgs(before.board, plan.id, was, moved);
  if (!args) return null;
  const { board: _board, ...item } = args;
  // updateTask's args type statuses and priorities as strings; these came from TaskViews.
  return { ...item, id: plan.id } as BulkItem;
}

/** Splits a change into calls of at most 100 tasks, sent one after another. */
export function chunks<T>(items: readonly T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ---------- what the toast says ----------

export interface BulkFailure {
  id: string;
  code: string;
  message: string;
}

function tasks(count: number): string {
  return count === 1 ? "1 task" : `${count} tasks`;
}

/**
 * The toast's first words: "Moved 9 tasks to Done", "Assigned 9 tasks to Maya", "Set the
 * priority of 9 tasks to High", "Added the label area: db to 9 tasks".
 */
export function bulkTitle(
  change: BulkChange,
  count: number,
  nameOf: (actor: string) => string,
  me: Actor,
): string {
  if ("status" in change) return `Moved ${tasks(count)} to ${taskStatusLabel(change.status)}`;
  if ("assignee" in change) {
    if (change.assignee === null) return `Removed the assignee of ${tasks(count)}`;
    const who = change.assignee === me.principal ? "you" : nameOf(change.assignee);
    return `Assigned ${tasks(count)} to ${who}`;
  }
  if ("priority" in change) {
    return change.priority === "none"
      ? `Removed the priority of ${tasks(count)}`
      : `Set the priority of ${tasks(count)} to ${taskPriorityLabel(change.priority)}`;
  }
  const pair = labelText(change.label.key, change.label.value);
  return change.label.remove
    ? `Removed the label ${pair} from ${tasks(count)}`
    : `Added the label ${pair} to ${tasks(count)}`;
}

/** A failed task's reason, as the server wrote it, with its number: "#14 was deleted." */
function failureText(failure: BulkFailure): string {
  const text = failure.message.trim() || `#${failure.id} was not changed.`;
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/**
 * The failed tasks, named up to 3 with their reasons: "#14 was deleted." With more:
 * "#14 was deleted. #15 changed since. #16 was deleted. 2 more were not changed."
 */
export function failureLine(failures: readonly BulkFailure[]): string {
  const named = failures.slice(0, 3).map(failureText);
  const rest = failures.length - named.length;
  if (rest > 0) named.push(`${rest} more ${rest === 1 ? "was" : "were"} not changed.`);
  return named.join(" ");
}

/**
 * What the toast says after a change: "Moved 9 tasks to Done. #14 was deleted." With every task
 * failed: "Nothing changed: <first reason>".
 */
export function bulkToast(
  change: BulkChange,
  okCount: number,
  failures: readonly BulkFailure[],
  nameOf: (actor: string) => string,
  me: Actor,
): { title: string; ok: boolean } {
  if (okCount === 0) {
    const first = failures[0];
    return {
      title: `Nothing changed: ${first ? failureText(first) : "no task could change."}`,
      ok: false,
    };
  }
  const title = bulkTitle(change, okCount, nameOf, me);
  return { title: failures.length > 0 ? `${title}. ${failureLine(failures)}` : title, ok: true };
}

/** A task, or one of its labels, that someone changed since the change it would undo. */
function changedSince(failure: BulkFailure): boolean {
  return failure.code === "task_changed" || failure.code === "label_conflict";
}

/** What the toast says after Undo: "Undone for 8 tasks. #16 changed since." */
export function undoToast(okCount: number, failures: readonly BulkFailure[]): string {
  const changed = failures.filter(changedSince).map((f) => `#${f.id}`);
  const other = failures.filter((f) => !changedSince(f));
  const parts = [okCount === 0 ? "Nothing was undone." : `Undone for ${tasks(okCount)}.`];
  if (changed.length > 0) {
    const named = changed.slice(0, 3).join(", ");
    const more = changed.length > 3 ? ` and ${changed.length - 3} more` : "";
    parts.push(`${named}${more} changed since.`);
  }
  if (other.length > 0) parts.push(failureLine(other));
  return parts.join(" ");
}
