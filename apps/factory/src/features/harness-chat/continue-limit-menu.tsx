// The session's continue limit, in the composer's footer: how many times in a row auto-continue
// starts the next chat turn with "Continue where you left off." after a chat turn reaches the
// chat turn time limit. Off is 0.
// The menu is drawn like the Tasks page's sort menu (features/tasks/task-toolbar.tsx).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { RefreshCwIcon } from "lucide-react";

import { useBoardMutation } from "~/data/mutations";
import { api } from "~/lib/api";

/** The limits a person may pick: 0 (off) to 10, as packages/backend/src/harnessSessions.ts allows. */
const LIMITS = Array.from({ length: 11 }, (_, limit) => limit);

const TOOLTIP =
  'When a chat turn reaches its time limit, auto-continue sends "Continue where you left off." up to this many times in a row.';

function limitText(limit: number): string {
  if (limit === 0) return "Off";
  if (limit === 1) return "Once";
  return `Up to ${limit} times`;
}

/** The session's continue limit: shows it, and sets it from a menu of 0 (off) to 10. */
export function ContinueLimitMenu({ sessionId, limit }: { sessionId: string; limit: number }) {
  const setLimit = useBoardMutation(api.harnessSessions.setContinueLimit, (store, args) => {
    const session = store.getQuery(api.harnessSessions.get, { sessionId: args.sessionId });
    if (session) {
      store.setQuery(
        api.harnessSessions.get,
        { sessionId: args.sessionId },
        { ...session, continueLimit: args.limit },
      );
    }
  });
  return (
    <Menu>
      <SharedTooltipTrigger
        label={TOOLTIP}
        render={<MenuTrigger render={<Button size="xs" type="button" variant="ghost-muted" />} />}
      >
        <RefreshCwIcon aria-hidden="true" />
        Auto-continue: {limit === 0 ? "off" : limit}
      </SharedTooltipTrigger>
      <MenuPopup align="start" className="w-56" side="top">
        <MenuGroup>
          <MenuGroupLabel>Continue after a chat turn's time limit</MenuGroupLabel>
          <MenuRadioGroup
            onValueChange={(next: number) => {
              if (next !== limit) setLimit.mutate({ sessionId, limit: next });
            }}
            value={limit}
          >
            {LIMITS.map((each) => (
              <MenuRadioItem closeOnClick key={each} value={each}>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{limitText(each)}</span>
                  <MenuRadioItemIndicator className="ms-auto" />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
