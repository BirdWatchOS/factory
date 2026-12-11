// The pages of this app's Settings that Factory leaves out.
//
// SnapShots captures windows through upstream's desktop app. Factory serves only the web app, so
// in a browser the page can only say that capture is not available. It is left out of the
// settings menu, the settings search and the command palette, and its address opens General.
//
// This file has no React and no app imports, so its rules can be tested alone.

const HIDDEN_SETTINGS_PAGES: ReadonlySet<string> = new Set(["/settings/snap-shot"]);

// The settings menu's groups without the hidden pages. A group left with no page is dropped.
export function withoutHiddenPages<G extends { readonly paths: ReadonlyArray<string> }>(
  groups: ReadonlyArray<G>,
): G[] {
  return groups.flatMap((group) => {
    const paths = group.paths.filter((path) => !HIDDEN_SETTINGS_PAGES.has(path));
    return paths.length === 0 ? [] : [{ ...group, paths }];
  });
}

// False for a settings search entry that leads to a hidden page.
export function isShownInFactory(item: { readonly to: string }): boolean {
  return !HIDDEN_SETTINGS_PAGES.has(item.to);
}

// Where the address of a hidden page goes instead, or null for a page that is shown.
export function hiddenSettingsRedirect(pathname: string): "/settings/general" | null {
  return HIDDEN_SETTINGS_PAGES.has(pathname) ? "/settings/general" : null;
}
