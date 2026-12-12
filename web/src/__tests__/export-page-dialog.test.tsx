/** X-17 (FABLE-WALK-3): Export speaks of a page code, not a share string. */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ExportPageDialog } from "@/components/pages/export-page-dialog";

describe("ExportPageDialog words (X-17)", () => {
  it("tells you to copy the page code", () => {
    render(<ExportPageDialog shareString="abc" onOpenChange={() => {}} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("Copy the page code");
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/share string/i);
  });

  it("names the code field and its copy button for the page code", () => {
    render(<ExportPageDialog shareString="abc" onOpenChange={() => {}} />);
    expect(screen.getByRole("textbox", { name: "Page code" })).toHaveValue("abc");
    expect(screen.getByRole("button", { name: "Copy page code" })).toBeInTheDocument();
  });
});
