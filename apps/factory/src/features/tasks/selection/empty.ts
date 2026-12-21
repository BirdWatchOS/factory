import type { Selection } from "./selection-model";

/**
 * No task selected. It lives in a module of its own because the selection store starts from it
 * while selection-model.ts may still be loading: selection-model imports mutations, which imports
 * task-keys, which imports the store.
 */
export const NO_SELECTION: Selection = { ids: [], anchor: null, head: null };
