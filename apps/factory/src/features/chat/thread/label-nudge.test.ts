import { describe, expect, it } from "vitest";

import { labelNudgeTop, sectionVisibleBelowStrip, type LabelNudgeGeometry } from "./label-nudge";

describe("Linked label visibility below the context strip", () => {
  const viewport = { top: 61, bottom: 802 };
  it("keeps the jump hidden while at least part of the label is visible", () => {
    expect(sectionVisibleBelowStrip({ top: 77, bottom: 105 }, viewport)).toBe(true);
    expect(sectionVisibleBelowStrip({ top: 70, bottom: 98 }, viewport)).toBe(true);
  });
  it("offers the jump when the label is covered even while its rows remain visible", () => {
    expect(sectionVisibleBelowStrip({ top: 69, bottom: 97 }, viewport)).toBe(false);
    expect(sectionVisibleBelowStrip({ top: 69, bottom: 240 }, viewport)).toBe(true);
  });
  it("offers the jump when the whole label is above the strip or below the viewport", () => {
    expect(sectionVisibleBelowStrip({ top: -80, bottom: 97 }, viewport)).toBe(false);
    expect(sectionVisibleBelowStrip({ top: 802, bottom: 966 }, viewport)).toBe(false);
  });
});

const geometry: LabelNudgeGeometry = {
  scrollTop: 500,
  maxScroll: 500,
  height: 600,
  openingBottom: 200,
  latestBottom: 1068,
  edgeThreshold: 40,
  labels: [{ top: 528, bottom: 544 }],
};

describe("panel opening section labels", () => {
  it("reveals the whole label under the strip, with room above it, keeping the latest reply", () => {
    expect(labelNudgeTop(geometry)).toBe(484);
  });

  it("skips past the label if revealing it would stop following the end", () => {
    expect(
      labelNudgeTop({
        ...geometry,
        scrollTop: 480,
        labels: [{ top: 486, bottom: 528 }],
      }),
    ).toBe(492);
  });

  it("skips past the label if scrolling up would clip the latest reply", () => {
    expect(
      labelNudgeTop({
        ...geometry,
        scrollTop: 480,
        latestBottom: 1078,
        labels: [{ top: 508, bottom: 524 }],
      }),
    ).toBe(488);
  });

  it("allows exactly the following threshold, but never crosses it", () => {
    expect(
      labelNudgeTop({ ...geometry, labels: [{ top: 504, bottom: 548 }], latestBottom: 1000 }),
    ).toBe(460);
    expect(
      labelNudgeTop({ ...geometry, labels: [{ top: 503, bottom: 548 }], latestBottom: 1000 }),
    ).toBe(500);
  });

  it("uses the viewport edge while the opening post is still in view", () => {
    expect(
      labelNudgeTop({
        ...geometry,
        openingBottom: 550,
        labels: [{ top: 496, bottom: 512 }],
      }),
    ).toBe(488);
  });

  it("counts a sliver of the opening post that the strip covers as hidden", () => {
    expect(
      labelNudgeTop({
        ...geometry,
        openingBottom: 520,
        labels: [{ top: 532, bottom: 548 }],
      }),
    ).toBe(488);
  });

  it("gives a label pressed against the strip some room", () => {
    expect(labelNudgeTop({ ...geometry, labels: [{ top: 536, bottom: 552 }] })).toBe(492);
  });

  it("leaves a whole but tight label alone when it cannot move", () => {
    expect(
      labelNudgeTop({ ...geometry, scrollTop: 400, labels: [{ top: 438, bottom: 454 }] }),
    ).toBe(400);
  });

  it("never reveals a label at the expense of putting the final line under the bottom mask", () => {
    expect(
      labelNudgeTop({
        ...geometry,
        bottomInset: 12,
        latestBottom: 1052,
        edgeThreshold: 48,
        labels: [{ top: 504, bottom: 548 }],
      }),
    ).toBe(500);
  });

  it("preserves latest, unread and linked positions when no label is near the edge", () => {
    for (const scrollTop of [0, 240, 500]) {
      expect(labelNudgeTop({ ...geometry, scrollTop, labels: [{ top: 300, bottom: 316 }] })).toBe(
        scrollTop,
      );
    }
  });

  it("shows a link row sliced by the context row flush under it, hiding its section label", () => {
    expect(
      labelNudgeTop({
        ...geometry,
        labels: [
          { top: 505, bottom: 521 },
          { top: 525, bottom: 557, gap: 0 },
          { top: 557, bottom: 589, gap: 0 },
        ],
      }),
    ).toBe(489);
  });

  it("leaves a link row that already sits flush under the context row alone", () => {
    expect(labelNudgeTop({ ...geometry, labels: [{ top: 536, bottom: 568, gap: 0 }] })).toBe(500);
  });

  it("leaves labels that already have room, or sit wholly above the edge, alone", () => {
    for (const labels of [[{ top: 544, bottom: 560 }], [{ top: 520, bottom: 536 }]]) {
      expect(labelNudgeTop({ ...geometry, labels })).toBe(500);
    }
  });
});
