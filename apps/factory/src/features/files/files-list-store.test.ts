import { beforeEach, describe, expect, it } from "vitest";

import {
  clearFilesFilters,
  hasFilters,
  NO_FILTERS,
  rememberFilesOpener,
  rememberFilesScroll,
  resetFilesScroll,
  resetFilesView,
  setFilesFilters,
  useFilesListView,
} from "./files-list-store";

beforeEach(() => resetFilesView());

describe("the Files list's filters and scroll", () => {
  it("keeps filters and scroll while the list is away (Open in thread, then Back)", () => {
    setFilesFilters({ kind: "pdf", q: "report", by: "user:maya", sort: "name" });
    rememberFilesScroll(640);
    rememberFilesOpener("f1:m9");
    // Nothing touches the store while the thread shows; Back renders the list from it.
    expect(useFilesListView.getState()).toEqual({
      filters: { kind: "pdf", q: "report", by: "user:maya", sort: "name" },
      scrollTop: 640,
      opened: "f1:m9",
    });
  });

  it("a filter change or a fresh list forgets the opened row", () => {
    rememberFilesOpener("f1:m9");
    setFilesFilters({ kind: "pdf" });
    expect(useFilesListView.getState().opened).toBeNull();
    rememberFilesOpener("f1:m9");
    resetFilesScroll();
    expect(useFilesListView.getState().opened).toBeNull();
  });

  it("a filter change starts at the top", () => {
    rememberFilesScroll(640);
    setFilesFilters({ kind: "image" });
    expect(useFilesListView.getState().scrollTop).toBe(0);
  });

  it("the scope switch keeps the filters but starts at the top", () => {
    setFilesFilters({ q: "log" });
    rememberFilesScroll(300);
    resetFilesScroll();
    expect(useFilesListView.getState()).toEqual({
      filters: { ...NO_FILTERS, q: "log" },
      scrollTop: 0,
      opened: null,
    });
  });

  it("opening the list from a button starts fresh", () => {
    setFilesFilters({ kind: "text", sort: "oldest" });
    rememberFilesScroll(120);
    resetFilesView();
    expect(useFilesListView.getState()).toEqual({
      filters: NO_FILTERS,
      scrollTop: 0,
      opened: null,
    });
  });

  it("Clear filters keeps the sort", () => {
    setFilesFilters({ kind: "text", by: "user:maya", q: "a", sort: "name" });
    expect(hasFilters(useFilesListView.getState().filters)).toBe(true);
    clearFilesFilters();
    expect(useFilesListView.getState().filters).toEqual({ ...NO_FILTERS, sort: "name" });
    expect(hasFilters(useFilesListView.getState().filters)).toBe(false);
  });

  it("a name of only spaces is no filter", () => {
    expect(hasFilters({ ...NO_FILTERS, q: "   " })).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, sort: "oldest" })).toBe(false);
  });
});
