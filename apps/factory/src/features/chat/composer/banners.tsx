// Notices stacked above the composer: task mode, and @handles that did not mention anyone in
// the last send. A dropped connection shows once, in the banner under the page's top bar
// (shell/connection-status.tsx), not here too.
import type { ComposerBannerStackItem } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerBannerStack";
import { AtSignIcon, ListChecksIcon } from "lucide-react";

import type { ComposerMode, ComposerTarget } from "./drafts-store";
import { dismissMentionWarnings, type MentionWarning, useMentionWarnings } from "./send";

function warningDescription(warnings: MentionWarning[]): string {
  const parts = warnings.map((w) =>
    w.candidates.length === 0
      ? `Nobody is called @${w.handle}.`
      : `@${w.handle} matches ${w.candidates.length} people.`,
  );
  return `${parts.join(" ")} Type @ and pick from the list to mention someone.`;
}

export function useComposerBanners({
  target,
  draftKey,
  mode,
}: {
  target: ComposerTarget;
  draftKey: string;
  mode: ComposerMode;
}): ComposerBannerStackItem[] {
  const warnings = useMentionWarnings(draftKey);
  const items: ComposerBannerStackItem[] = [];
  if (mode === "task" && "channel" in target) {
    items.push({
      id: "task-mode",
      variant: "info",
      icon: <ListChecksIcon />,
      title: `New task in #${target.channel}`,
      description: "The first line becomes its title.",
    });
  }
  if (warnings.length > 0) {
    items.push({
      id: "mention-warnings",
      variant: "info",
      icon: <AtSignIcon />,
      title: `Not mentioned: ${warnings.map((w) => `@${w.handle}`).join(", ")}`,
      description: warningDescription(warnings),
      dismissLabel: "Dismiss",
      onDismiss: () => dismissMentionWarnings(draftKey),
    });
  }
  return items;
}
