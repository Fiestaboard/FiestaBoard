/**
 * A21: before the first admin account exists, the hub answers 409 to every
 * settings read. The app-wide providers asked anyway (/settings/all,
 * /settings/board) and filled the console with 409s; they now wait until
 * the unauthenticated auth status says setup is done.
 */
import { render, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { Providers } from "@/components/providers";
import { ReduceMotionApplier } from "@/components/reduce-motion-applier";

import { server } from "./mocks/server";

function serve(setupRequired: boolean) {
  const reads: string[] = [];
  let statusReads = 0;
  server.use(
    http.get("/api/auth/status", () => {
      statusReads += 1;
      return HttpResponse.json({
        enabled: true,
        setup_required: setupRequired,
        authenticated: !setupRequired,
        username: setupRequired ? null : "admin",
        mode: "enabled",
        first_run: setupRequired,
      });
    }),
    http.get("/api/settings/all", () => {
      reads.push("all");
      return HttpResponse.json({ detail: "Setup required", setup_required: true }, { status: 409 });
    }),
    http.get("/api/settings/board", () => {
      reads.push("board");
      return HttpResponse.json({ detail: "Setup required", setup_required: true }, { status: 409 });
    }),
  );
  return { reads, statusReads: () => statusReads };
}

describe("app-wide providers before setup", () => {
  it("read no settings while the hub still needs its first account", async () => {
    const { reads, statusReads } = serve(true);
    render(
      <Providers>
        <ReduceMotionApplier />
      </Providers>,
    );
    await waitFor(() => expect(statusReads()).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reads).toEqual([]);
  });

  it("read the settings once setup is done", async () => {
    const { reads } = serve(false);
    render(
      <Providers>
        <ReduceMotionApplier />
      </Providers>,
    );
    await waitFor(() => expect(reads).toEqual(expect.arrayContaining(["all", "board"])));
  });
});
