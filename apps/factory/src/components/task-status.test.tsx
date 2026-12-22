import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  comparePriority,
  PRIORITY_LIST_ORDER,
  TASK_PRIORITIES,
  TaskPriorityIcon,
  taskPriorityLabel,
} from "./task-priority";
import { isOpenStatus, TASK_STATUSES, TaskStatusGlyph, taskStatusLabel } from "./task-status";

describe("task statuses", () => {
  it("lists Linear's six statuses with their names and keys", () => {
    expect(TASK_STATUSES.map((s) => [s.id, s.label, s.key])).toEqual([
      ["backlog", "Backlog", "1"],
      ["todo", "Todo", "2"],
      ["in_progress", "In Progress", "3"],
      ["in_review", "In Review", "4"],
      ["done", "Done", "5"],
      ["canceled", "Canceled", "6"],
    ]);
    expect(taskStatusLabel("in_review")).toBe("In Review");
    expect(isOpenStatus("backlog")).toBe(true);
    expect(isOpenStatus("done")).toBe(false);
  });

  it("draws a named glyph for each status", () => {
    for (const { id, label } of TASK_STATUSES) {
      const html = renderToStaticMarkup(<TaskStatusGlyph status={id} tooltip={false} />);
      expect(html).toContain(`data-status="${id}"`);
      expect(html).toContain(`aria-label="${label}"`);
      expect(html).toContain('role="img"');
    }
    // Backlog is a dashed ring; Done and Canceled are filled discs.
    expect(renderToStaticMarkup(<TaskStatusGlyph status="backlog" tooltip={false} />)).toContain(
      "stroke-dasharray",
    );
  });
});

describe("task priorities", () => {
  it("numbers No priority 0 and Urgent to Low 1 to 4, and sorts Urgent first", () => {
    expect(TASK_PRIORITIES.map((p) => [p.id, p.label, p.key])).toEqual([
      ["none", "No priority", "0"],
      ["urgent", "Urgent", "1"],
      ["high", "High", "2"],
      ["medium", "Medium", "3"],
      ["low", "Low", "4"],
    ]);
    expect(PRIORITY_LIST_ORDER).toEqual(["urgent", "high", "medium", "low", "none"]);
    expect([...PRIORITY_LIST_ORDER].reverse().sort(comparePriority)).toEqual(PRIORITY_LIST_ORDER);
    expect(taskPriorityLabel("none")).toBe("No priority");
  });

  it("draws Urgent in the destructive color and the bars muted", () => {
    expect(renderToStaticMarkup(<TaskPriorityIcon priority="urgent" tooltip={false} />)).toContain(
      "text-destructive",
    );
    const high = renderToStaticMarkup(<TaskPriorityIcon priority="high" tooltip={false} />);
    expect(high).toContain("text-muted-foreground");
    expect(high).toContain('aria-label="High"');
  });
});
