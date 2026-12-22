// A person's change to the board starts: a post, an edit, a description save, a link, a new
// task, Send to agent and the like (useBoardMutation calls noteBoardChange for every mutation
// but a read mark). The latest task change's Undo listens (features/tasks/undo.ts), so Mod+Z
// never undoes a change older than the person's latest one. A task change with an Undo of its
// own (useUpdateTask, the change to many tasks) and its Undo are no such change: they send with
// sendMutation, which notes nothing.

const listeners = new Set<() => void>();

/** Calls `listener` whenever a person's change to the board starts. Answers how to stop. */
export function onBoardChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A person's change to the board starts (see onBoardChange). */
export function noteBoardChange(): void {
  for (const listener of listeners) listener();
}
