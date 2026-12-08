/** The context strip covers this much of the scroll viewport, without changing its height. */
export const CONTEXT_STRIP_PX = 36;

/** The section is still useful context when its label is covered but its rows remain visible. */
export function sectionVisibleBelowStrip(
  section: { top: number; bottom: number },
  viewport: { top: number; bottom: number },
): boolean {
  return section.bottom > viewport.top + CONTEXT_STRIP_PX && section.top < viewport.bottom;
}

export interface SectionLabelGeometry {
  top: number;
  bottom: number;
  /** Room to leave above it once nudged. Labels get LABEL_GAP_PX; link rows sit flush (0). */
  gap?: number;
}

/** Coordinates are relative to the scroll content, rather than the window. */
export interface LabelNudgeGeometry {
  scrollTop: number;
  maxScroll: number;
  height: number;
  openingBottom: number;
  latestBottom: number;
  bottomInset?: number;
  edgeThreshold: number;
  labels: readonly SectionLabelGeometry[];
}

/** Room left between the top edge (or the strip's border) and a label that was nudged into view. */
export const LABEL_GAP_PX = 8;

/** Keep a label whole at the opening edge without losing the latest reply or bottom following. */
export function labelNudgeTop({
  scrollTop,
  maxScroll,
  height,
  openingBottom,
  latestBottom,
  bottomInset = 0,
  edgeThreshold,
  labels,
}: LabelNudgeGeometry): number {
  // Matches the strip: it shows once what is left of the opening post would sit under it.
  const inset = scrollTop + CONTEXT_STRIP_PX >= openingBottom ? CONTEXT_STRIP_PX : 0;
  const edge = scrollTop + inset;
  // A label or row sliced by the edge, or one pressed against it with less than its gap above it.
  const label = labels.find(
    ({ top, bottom, gap = LABEL_GAP_PX }) => top < edge + gap && bottom > edge,
  );
  if (!label) return scrollTop;
  const above = Math.max(0, label.top - inset - (label.gap ?? LABEL_GAP_PX));
  if (maxScroll - above <= edgeThreshold && latestBottom <= above + height - bottomInset)
    return above;
  // Whole but tight: leave it. Sliced: move the cut to just under the label.
  if (label.top >= edge) return scrollTop;
  return Math.min(maxScroll, label.bottom - inset);
}
