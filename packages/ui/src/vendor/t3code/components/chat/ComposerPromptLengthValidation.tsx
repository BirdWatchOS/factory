// Vendored from t3code: apps/web/src/components/chat/ComposerPromptLengthValidation.tsx
// MIT License, Copyright (c) 2026 T3 Tools Inc. See vendor/t3code/LICENSE.
// Edit freely. The upstream commit is in vendor/t3code/lock.json; `node scripts/upstream/sync.ts status` shows upstream changes.
export function ComposerPromptLengthValidation({ message }: { message: string | null }) {
  if (!message) return null;

  return (
    <p
      role="alert"
      className="px-3 pb-2 text-xs text-destructive sm:px-4"
      data-chat-composer-validation="prompt-length"
    >
      {message}
    </p>
  );
}
