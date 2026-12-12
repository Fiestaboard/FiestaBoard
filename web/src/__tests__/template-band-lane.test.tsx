import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { TemplateBandLane } from "@/components/tiptap-template-editor/components/TemplateBandLane";
import { useTranslations } from "@/i18n/translations";
import { deriveRowBands } from "@/lib/complex-editing";

// FABLE-WALK-4 Y-4 (07c 445:69216, 445:72720): the data bands in the template
// card's gutter, labelled with room, a rail with a hover label without.

function Lane({ lines, lane, onChange }: { lines: string[]; lane: "wide" | "rail"; onChange: () => void }) {
  const t = useTranslations("complexEditing");
  return (
    <TemplateBandLane
      bands={deriveRowBands(lines, lines.length)}
      lane={lane}
      lineHeights={lines.map(() => 24)}
      state={{ lines, alignments: lines.map(() => "left"), wraps: lines.map(() => false) }}
      rows={lines.length}
      onChange={onChange}
      label={t}
    />
  );
}

describe("TemplateBandLane", () => {
  it("names each data band for its integration and moves it down from its menu", async () => {
    const onChange = vi.fn();
    const header = "HI {{weather.temp}}";
    render(<Lane lane="wide" onChange={onChange} lines={[header, "", "TONIGHT", "{{news.title}}", "", "", "", ""]} />);
    const list = screen.getByRole("list", { name: "Row bands" });
    expect(
      within(list)
        .getAllByTestId("row-band")
        .map((band) => band.getAttribute("title")),
    ).toEqual(["weather · line 1", "news · line 4"]);
    fireEvent.contextMenu(within(list).getByText("weather"));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Move down" }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ lines: ["{{news.title}}", "", "TONIGHT", header, "", "", "", ""] }),
    );
  });

  it("ends a band at its part's last line, never over the blank lines under it", () => {
    render(<Lane lane="wide" onChange={vi.fn()} lines={["{{a.b}}", "", "PLAIN", "", "{{c.d}}", "{{c.e}}"]} />);
    const [first, second] = screen.getAllByTestId("row-band");
    expect(first.style.height).toBe("24px");
    expect(second.style.height).toBe("48px");
  });

  // FABLE-2685 should-fix 3: the rail's name is the kit tooltip, reachable by
  // keyboard, not a slow native title.
  it("is a focusable rail whose tooltip says its integration and line when the card is narrow", async () => {
    render(<Lane lane="rail" onChange={vi.fn()} lines={["", "", "", "", "", "", "", "{{date_time.day}}"]} />);
    const [rail] = screen.getAllByTestId("row-band");
    expect(rail).not.toHaveAttribute("title");
    expect(rail).toHaveAccessibleName("date_time · line 8");
    expect(within(rail).queryByText("date_time")).toBeNull();
    act(() => rail.focus());
    expect(rail).toHaveFocus();
    await userEvent.hover(rail);
    // The name shows in the kit's tooltip (the rail itself only has its aria-label).
    expect(await screen.findByText("date_time · line 8", {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it("sets a labelled band's name small enough to read whole (FABLE-2685 should-fix 3)", () => {
    render(<Lane lane="wide" onChange={vi.fn()} lines={["{{date_time.day}}"]} />);
    expect(screen.getByTestId("row-band")).toHaveClass("[&_[data-slot=row-band-label]]:text-[10px]");
  });
});
