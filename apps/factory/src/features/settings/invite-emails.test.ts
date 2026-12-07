import { describe, expect, it } from "vitest";

import { emailsProblem, MAX_INVITES, parseEmails } from "./invite-emails";

describe("parseEmails", () => {
  it("splits on commas, semicolons, spaces and new lines", () => {
    expect(parseEmails("a@x.io, b@x.io;c@x.io d@x.io\ne@x.io")).toEqual([
      "a@x.io",
      "b@x.io",
      "c@x.io",
      "d@x.io",
      "e@x.io",
    ]);
  });

  it("reads a column or a row pasted from a sheet", () => {
    expect(parseEmails("a@x.io\r\nb@x.io\r\n")).toEqual(["a@x.io", "b@x.io"]);
    expect(parseEmails("a@x.io\tb@x.io")).toEqual(["a@x.io", "b@x.io"]);
  });

  it("lowercases, strips quotes and brackets, and keeps each address once", () => {
    expect(parseEmails('"Jane@X.io", <jane@x.io> (sam@x.io)')).toEqual(["jane@x.io", "sam@x.io"]);
  });

  it("gives nothing for blank text", () => {
    expect(parseEmails(" ,\n ; ")).toEqual([]);
  });
});

describe("emailsProblem", () => {
  it("asks for an address when there is none", () => {
    expect(emailsProblem([])).toMatch(/Enter an email address/);
  });

  it("names the addresses that are not emails", () => {
    expect(emailsProblem(["a@x.io", "jane"])).toBe("“jane” is not an email address.");
    expect(emailsProblem(["jane", "sam@"])).toBe("These are not email addresses: jane, sam@.");
  });

  it("caps one send", () => {
    const many = Array.from({ length: MAX_INVITES + 1 }, (_, i) => `p${i}@x.io`);
    expect(emailsProblem(many)).toMatch(/at most 50/);
    expect(emailsProblem(many.slice(0, MAX_INVITES))).toBeNull();
  });
});
