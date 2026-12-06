// Vendored from t3code: apps/web/src/hooks/useDelayedStatus.ts
// MIT License, Copyright (c) 2026 T3 Tools Inc. See vendor/t3code/LICENSE.
// Edit freely. The upstream commit is in vendor/t3code/lock.json; `node scripts/upstream/sync.ts status` shows upstream changes.
import {
  delayedStatusDeadline,
  shownDelayedStatus,
  stepDelayedStatus,
} from "../client-runtime/delayedStatus";
import { useState } from "react";

import { useDeadlinePassed } from "./useDeadline";

export function useDelayedStatus<A>(key: string, value: A | null, showDelayMs?: number): A | null {
  const [state, setState] = useState(() =>
    stepDelayedStatus<A>(null, { key, value, deadlinePassed: false, showDelayMs }, Date.now),
  );
  const deadlinePassed = useDeadlinePassed(delayedStatusDeadline(state));
  const next = stepDelayedStatus(state, { key, value, deadlinePassed, showDelayMs }, Date.now);
  if (next !== state) setState(next);
  return shownDelayedStatus(next, key);
}
