// The task scope: the reserved channel value that standalone tasks live in (D82, P106). It has
// no channels row, no read marks and never shows in a view: views show channel null instead.
export const TASK_SCOPE = "~tasks";

export function isTaskScope(channel: string): boolean {
  return channel === TASK_SCOPE;
}

export function viewChannel(channel: string): string | null {
  return isTaskScope(channel) ? null : channel;
}
