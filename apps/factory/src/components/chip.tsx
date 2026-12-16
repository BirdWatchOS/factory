// One chip for every small token on the board: task state, labels, the lease timer, dependencies.
// After t3code@cba2f06 apps/web/src/components/ui/badge.tsx (Badge tones and sizing).
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import type { ComponentProps, CSSProperties } from "react";

export type ChipTone = "neutral" | "success" | "warning" | "error" | "info" | "violet";
export type ChipSize = "default" | "sm";
export type ChipProps = Omit<ComponentProps<typeof Badge>, "variant" | "size"> & {
  tone?: ChipTone;
  size?: ChipSize;
};

const TONE_VARIANT = {
  neutral: "secondary",
  success: "success",
  warning: "warning",
  error: "error",
  info: "info",
  violet: "label",
} as const;

export function Chip({ tone = "neutral", size = "default", style, ...props }: ChipProps) {
  const variant = TONE_VARIANT[tone];
  return (
    <Badge
      {...props}
      size={size}
      style={
        tone === "violet"
          ? ({ "--label": "var(--color-violet-500)", ...style } as CSSProperties)
          : style
      }
      data-size={size}
      data-tone={tone}
      variant={variant}
    />
  );
}
