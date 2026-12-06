// Vendored from t3code: apps/web/src/components/ui/draft-input.tsx
// MIT License, Copyright (c) 2026 T3 Tools Inc. See vendor/t3code/LICENSE.
// Edit freely. The upstream commit is in vendor/t3code/lock.json; `node scripts/upstream/sync.ts status` shows upstream changes.
import { useCommitOnBlur } from "../../hooks/useCommitOnBlur";
import { Input, type InputProps } from "./input";

export type DraftInputProps = Omit<InputProps, "value" | "onChange" | "defaultValue"> & {
  readonly value: string;
  readonly onCommit: (next: string) => void;
  readonly normalizeDraft?: (previous: string, next: string) => string;
};

/** Commit drafts without settings-wide rerenders or server round trips per keystroke. */
export function DraftInput({ value, onCommit, normalizeDraft, ...rest }: DraftInputProps) {
  const bag = useCommitOnBlur(value, onCommit, normalizeDraft);
  return <Input {...rest} {...bag} />;
}
