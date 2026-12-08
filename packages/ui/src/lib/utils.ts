// Class-name helper for our components and the vendored T3 Code primitives.
// Stands in for T3 Code's apps/web/src/lib/utils.ts, which the vendored files import as
// `~/lib/utils`. Only `cn` is used; the rest of that file is app code we do not take.
// After t3code@cba2f06 apps/web/src/lib/utils.ts
import { type CxOptions, cx } from "class-variance-authority";
import { extendTailwindMerge } from "tailwind-merge";

// Register T3's custom text sizes and composer seam images so tailwind-merge does not
// treat text-2xs or bg-composer-seam-below as colors.
// Keep this in step with the --text-* tokens in the host stylesheet.
const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: ["2xs", "3xs", "4xs", "5xs"] },
    classGroups: { "bg-image": [{ bg: ["composer-seam-below", "composer-seam-above"] }] },
  },
});

export function cn(...inputs: CxOptions): string {
  return twMerge(cx(inputs));
}
