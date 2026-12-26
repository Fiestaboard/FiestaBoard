/**
 * A7: the app-wide QueryClient retried every failed mutation once, so a
 * refused backup import (or any other write) was POSTed twice per click.
 * Writes are not idempotent: a failed mutation must surface, not repeat.
 */
import { useMutation } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Providers } from "@/components/providers";

function FailingWrite({ write }: { write: () => Promise<unknown> }) {
  const mutation = useMutation({ mutationFn: write });
  return (
    <>
      <button type="button" onClick={() => mutation.mutate()}>
        Import
      </button>
      <span>{mutation.status}</span>
    </>
  );
}

describe("Providers' QueryClient", () => {
  it("sends a failed write once, without a retry", async () => {
    const write = vi.fn().mockRejectedValue(new Error("400 invalid backup"));
    render(
      <Providers>
        <FailingWrite write={write} />
      </Providers>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    // Past the default 1 s mutation retry delay.
    await act(() => new Promise((resolve) => setTimeout(resolve, 1500)));
    expect(write).toHaveBeenCalledTimes(1);
    expect(screen.getByText("error")).toBeInTheDocument();
  });
});
