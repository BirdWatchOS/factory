// A stand-in for the toast manager in tests. Like Base UI's toast manager, it adds a toast, updates
// one in place (a toast that closed ignores updates) and closes one, running its onClose. It keeps
// every text each toast showed, in order, so a test reads what a person saw, and which toast is in
// front (the newest that shows), as the copied toast look hides the words of the ones behind it.
// It has no animation and no live region.
import { vi } from "vitest";

export interface FakeToast {
  id: string;
  type?: string | undefined;
  title?: string | undefined;
  timeout?: number | undefined;
  actionProps?: { children?: unknown; onClick?: ((event: never) => void) | undefined } | undefined;
  onClose?: (() => void) | undefined;
}

/** One text a toast showed: when it opened, or when an update changed it in place. */
export interface ShownText {
  id: string;
  type: string | undefined;
  title: string | undefined;
  /** It had a button (Undo, Retry). */
  action: boolean;
}

function createFakeToasts() {
  const open = new Map<string, FakeToast>();
  const shown: ShownText[] = [];
  let count = 0;
  const record = (toast: FakeToast) =>
    shown.push({
      id: toast.id,
      type: toast.type,
      title: toast.title,
      action: toast.actionProps !== undefined,
    });
  const manager = {
    add: vi.fn((options: Omit<FakeToast, "id"> & { id?: string | undefined }) => {
      count += 1;
      const id = options.id ?? `toast-${count}`;
      const toast: FakeToast = { ...options, id };
      open.set(id, toast);
      record(toast);
      return id;
    }),
    update: vi.fn((id: string, updates: Omit<FakeToast, "id">) => {
      const toast = open.get(id);
      if (!toast) return;
      Object.assign(toast, updates);
      record(toast);
    }),
    close: vi.fn((id: string) => {
      const toast = open.get(id);
      if (!toast) return;
      open.delete(id);
      toast.onClose?.();
    }),
  };
  return {
    manager,
    open,
    shown,
    /**
     * The id of the toast in front, as frontToastId answers it: the newest that shows (one added
     * with the id of a toast that shows changes that toast in place, keeping its place).
     */
    frontId: (): string | undefined => [...open.keys()].at(-1),
    /** The toast in front: the only one whose words can be read while the stack is collapsed. */
    front: (): FakeToast | undefined => [...open.values()].at(-1),
    /** The titles of the toasts that show now, oldest first. */
    titles: () => [...open.values()].map((toast) => toast.title),
    /** The toasts that show now, oldest first. */
    list: () => [...open.values()],
    /** Presses the button of the newest toast that shows one, and answers its toast. */
    press: () => {
      const toast = [...open.values()].findLast((each) => each.actionProps?.onClick);
      if (!toast) throw new Error("No toast with a button shows.");
      toast.actionProps!.onClick!(undefined as never);
      return toast;
    },
    /** Closes every toast, then forgets what they showed. */
    reset: () => {
      for (const id of open.keys()) manager.close(id);
      shown.length = 0;
      manager.add.mockClear();
      manager.update.mockClear();
      manager.close.mockClear();
    },
  };
}

export const fakeToasts = createFakeToasts();
