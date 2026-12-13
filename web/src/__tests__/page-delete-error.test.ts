/**
 * F6-4 (FABLE-WALK-6): deleting a page the hub still uses answers 409 with the
 * references to change first. The toast says which, with the board named,
 * instead of `Failed to delete page`.
 */
import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api";
import { pageDeleteErrorToast, parsePageDeleteConflict } from "@/lib/page-delete-error";

import en from "../../messages/en.json";

const boards = [
  { id: "kitchen", name: "Kitchen" },
  { id: "den", name: "Den TV" },
];

/** The `pages` namespace, as useTranslations("pages") resolves it. */
function t(key: string, params: Record<string, string | number> = {}): string {
  const template = (en.pages as Record<string, string>)[key];
  if (typeof template !== "string") throw new Error(`missing pages.${key}`);
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`));
}

const conflict = (references: string[]) =>
  new ApiError(
    `Cannot delete p1; remove or change these references first: ${references.join("; ")}`,
    409,
    `Cannot delete p1; remove or change these references first: ${references.join("; ")}`,
  );

const toastFor = (error: unknown) => pageDeleteErrorToast(error, { boards, t, pageName: "Lunch" });
/** Every failed delete names the page, then the reason (Figma 475:78227). */
const D = "Couldn’t delete “Lunch” · ";

describe("page delete 409 reason", () => {
  it("names the board that is showing the page", () => {
    expect(toastFor(conflict(["temporary override on board kitchen (page or revert page)"]))).toEqual({
      title: D + "Kitchen is showing this page · stop it first",
    });
  });

  it("names the board whose schedule shows the page", () => {
    expect(toastFor(conflict(["schedule s1 (board den)"]))).toEqual({
      title: D + "Den TV’s schedule shows this page · take it off first",
    });
  });

  it("names the board whose default page it is", () => {
    expect(toastFor(conflict(["schedule default for board kitchen"]))?.title).toBe(
      D + "It’s Kitchen’s default page for gaps · pick another first",
    );
  });

  it("names the collection that holds the page", () => {
    expect(toastFor(conflict(["collection c1 (Morning loop)"]))?.title).toBe(
      D + "It’s in the collection Morning loop · take it out first",
    );
  });

  it("names the board whose Silence Schedule shows the page", () => {
    expect(toastFor(conflict(["silence settings for board den"]))?.title).toBe(
      D + "Den TV’s Silence Schedule shows it · pick another page first",
    );
    expect(toastFor(conflict(["silence settings for board default"]))?.title).toBe(
      D + "The Silence Schedule shows it · pick another page first",
    );
  });

  it("leads with the first reason and lists the rest, once each", () => {
    expect(
      toastFor(
        conflict([
          "temporary override on board kitchen (page or revert page)",
          "schedule s1 (board den)",
          "schedule s2 (board den)",
          "collection c1 (Morning loop)",
        ]),
      ),
    ).toEqual({
      title: D + "Kitchen is showing this page · stop it first",
      description:
        "Also: Den TV’s schedule shows this page · take it off first; It’s in the collection Morning loop · take it out first",
    });
  });

  it("falls back to the board's id when the hub's board list does not name it", () => {
    expect(toastFor(conflict(["temporary override on board b9 (page or revert page)"]))?.title).toBe(
      D + "b9 is showing this page · stop it first",
    );
  });

  it("prints a reference it does not know as the hub wrote it", () => {
    expect(toastFor(conflict(["active selection for board primary"]))?.title).toBe(
      D + "active selection for board primary",
    );
  });

  it("prints any other 409 as the hub's reason", () => {
    expect(toastFor(new ApiError("Page is locked by an import", 409, "Page is locked by an import"))).toEqual({
      title: D + "Page is locked by an import",
    });
  });

  it("names the page, and no reason it does not have, for any other failure", () => {
    expect(toastFor(new ApiError("API error: 500", 500))).toEqual({ title: "Couldn’t delete “Lunch”" });
    expect(toastFor(new Error("offline"))).toEqual({ title: "Couldn’t delete “Lunch”" });
  });

  it("parses the hub's reference list", () => {
    expect(
      parsePageDeleteConflict(
        "Cannot delete p1; remove or change these references first: schedule s1 (board kitchen); collection c1 (A (b))",
      ),
    ).toEqual([
      { kind: "schedule", boardId: "kitchen" },
      { kind: "collection", name: "A (b)" },
    ]);
    expect(parsePageDeleteConflict("something else")).toBeNull();
  });
});
