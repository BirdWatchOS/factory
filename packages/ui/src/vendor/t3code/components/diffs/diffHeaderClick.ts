// Vendored from t3code: apps/web/src/components/diffs/diffHeaderClick.ts
// MIT License, Copyright (c) 2026 T3 Tools Inc. See vendor/t3code/LICENSE.
// Edit freely. The upstream commit is in vendor/t3code/lock.json; `node scripts/upstream/sync.ts status` shows upstream changes.
export function getDiffHeaderClickAction(event: MouseEvent) {
  const path = event.composedPath();
  // Controls own their actions; handling the chevron here too would toggle twice.
  for (const node of path) {
    if (node instanceof HTMLButtonElement || node instanceof HTMLAnchorElement) return null;
  }
  const title = path.find(
    (node): node is HTMLElement => node instanceof HTMLElement && node.hasAttribute("data-title"),
  );
  if (title?.textContent) return { type: "open" as const, filePath: title.textContent };

  const header = path.find(
    (node): node is HTMLElement =>
      node instanceof HTMLElement && node.hasAttribute("data-diffs-header"),
  );
  const fileKey = header ? getDiffHeaderFileKey(header) : null;
  return fileKey ? { type: "toggle" as const, fileKey } : null;
}

export function getDiffHeaderFileKey(header: HTMLElement) {
  const root = header.getRootNode();
  // Pierre renders the prefix through a slot; its React controls live on the shadow host.
  return root instanceof ShadowRoot
    ? (root.host.querySelector("[data-diff-file-key]")?.getAttribute("data-diff-file-key") ?? null)
    : null;
}
