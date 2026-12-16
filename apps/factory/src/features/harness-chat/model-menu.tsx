// The new chat's model menu, in the composer's footer: the model Claude Code uses for the whole
// session. Drawn like continue-limit-menu.tsx.
import { CLAUDE_CODE, type HarnessInfo } from "@birdwatch/factory-harness-provider";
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
import { SparklesIcon } from "lucide-react";

/**
 * The harness a new chat runs: the only entry of HARNESSES, since a harness picker is not built
 * (the server checks the model against the same list).
 */
export const CHAT_HARNESS: HarnessInfo = CLAUDE_CODE;

const TOOLTIP = "The model Claude Code uses in this chat. It can't be changed later.";

/** What a person sees for a session's model: "Claude Opus". Null is the harness's own default. */
export function modelLabel(model: string | null): string {
  if (model === null) return "Default model";
  return CHAT_HARNESS.models.find((entry) => entry.id === model)?.label ?? model;
}

/** Picks one of the harness's models. */
export function ModelMenu({
  value,
  onChange,
}: {
  value: string;
  onChange: (model: string) => void;
}) {
  return (
    <Menu>
      <SharedTooltipTrigger
        label={TOOLTIP}
        render={<MenuTrigger render={<Button size="xs" type="button" variant="ghost-muted" />} />}
      >
        <SparklesIcon aria-hidden="true" />
        {modelLabel(value)}
      </SharedTooltipTrigger>
      <MenuPopup align="start" className="w-48" side="top">
        <MenuGroup>
          <MenuGroupLabel>Model</MenuGroupLabel>
          <MenuRadioGroup
            onValueChange={(next: string) => {
              if (next !== value) onChange(next);
            }}
            value={value}
          >
            {CHAT_HARNESS.models.map((model) => (
              <MenuRadioItem closeOnClick key={model.id} value={model.id}>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{model.label}</span>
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
