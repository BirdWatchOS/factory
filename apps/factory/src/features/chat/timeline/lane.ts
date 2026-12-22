// The channel's centered lane and its side gutter, shared by the channel bar, the timeline and
// the board's loading frame, so the frame's shapes sit where the real ones land.

/** The column every card and divider line up in. */
export const TIMELINE_LANE = "mx-auto w-full min-w-0 max-w-(--chat-content-max-width)";

/**
 * The side gutter outside the lane. It follows the channel column's own width (the page root is
 * the container), not the window's, so a narrow column next to an open thread keeps a small
 * gutter. Header and cards share these sizes and this threshold.
 */
export const TIMELINE_GUTTER = "px-3 @min-[40rem]:px-6 @min-[52rem]:px-12";
