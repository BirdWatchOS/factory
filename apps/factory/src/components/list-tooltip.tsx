// The shared tooltip for things inside a scrolling list of messages, cards or files: the same as
// SharedTooltipTrigger, except that a trigger the list scrolled under a resting pointer opens
// nothing until the pointer moves, as in Slack (features/chat/message/scroll-hover.ts). Without it,
// a timestamp or "via" tooltip popped up over the replies while you scrolled with the wheel.
import {
  SharedTooltipTrigger,
  type SharedTooltipTriggerProps,
  useSharedTooltip,
  withSharedTooltip,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  createContext,
  isValidElement,
  type ComponentProps,
  type PointerEvent,
  use,
  useState,
} from "react";

import { enteredByScroll } from "~/features/chat/message/scroll-hover";

type TriggerProps = ComponentProps<typeof SharedTooltipTrigger>;

// As SharedTooltipTrigger: a disabled control opens nothing.
function renderedDisabled(element: TriggerProps["render"]): boolean {
  const props = element.props as { disabled?: unknown; render?: unknown };
  if (props.disabled === true) return true;
  return isValidElement(props.render) && renderedDisabled(props.render as TriggerProps["render"]);
}

/**
 * Where a list tooltip opens when its trigger names none: its side, and its alignment and offset
 * when set. A message row sets it away from the row's hover toolbar and off the message's text
 * (features/chat/message/toolbar-place.ts): a tooltip over the toolbar would take the pointer on
 * its way there, and the row would lose its hover and toolbar.
 */
export const ListTooltipPlacement = createContext<
  Pick<TriggerProps, "side" | "align" | "sideOffset">
>({ side: "top" });

/** SharedTooltipTrigger for a list's rows: no tooltip from the list scrolling under the pointer. */
export function ListTooltipTrigger(props: TriggerProps) {
  const fallback = use(ListTooltipPlacement);
  const {
    render,
    children,
    label,
    holdPositionOnExit = false,
    variant,
    className,
    disabled = false,
  } = props;
  const side = props.side ?? fallback.side ?? "top";
  const align = props.align ?? fallback.align;
  const sideOffset = props.sideOffset ?? fallback.sideOffset;
  const inactive = disabled === true || renderedDisabled(render);
  const tooltip = useSharedTooltip(
    {
      render: () => label,
      contentKey: label,
      side,
      holdPositionOnExit,
      ...(align ? { align } : {}),
      ...(sideOffset === undefined ? {} : { sideOffset }),
      ...(variant ? { variant } : {}),
      ...(className ? { className } : {}),
    },
    !inactive,
  );
  const [gate] = useState(scrollGate);
  if (!tooltip) {
    return (
      <SharedTooltipTrigger
        {...props}
        side={side}
        {...(align ? { align } : {})}
        {...(sideOffset === undefined ? {} : { sideOffset })}
      />
    );
  }
  return withSharedTooltip(render, gate(tooltip), children);
}

type Pointer = Pick<PointerEvent<HTMLElement>, "pointerType" | "movementX" | "movementY">;

/**
 * Wraps the shared tooltip's trigger handlers so that an entry that came from the list scrolling
 * under a resting pointer opens nothing until the pointer moves. One gate per trigger: it keeps
 * whether that trigger is waiting for a move.
 */
export function scrollGate() {
  // The list scrolled the trigger under the pointer: it opens on the pointer's first move.
  let waiting = false;
  const scrolled = (event: Pointer) => event.pointerType !== "touch" && enteredByScroll(event);
  return (
    tooltip: SharedTooltipTriggerProps,
  ): SharedTooltipTriggerProps & { onPointerMove: (event: PointerEvent<HTMLElement>) => void } => ({
    ...tooltip,
    onPointerEnter: (event) => {
      waiting = scrolled(event);
      if (!waiting) tooltip.onPointerEnter(event);
    },
    onPointerMove: (event) => {
      if (!waiting || scrolled(event)) return;
      waiting = false;
      tooltip.onPointerEnter(event);
    },
    onPointerLeave: (event) => {
      waiting = false;
      tooltip.onPointerLeave(event);
    },
  });
}
