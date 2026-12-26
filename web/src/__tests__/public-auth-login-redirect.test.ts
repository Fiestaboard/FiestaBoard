/**
 * A signed-out visitor on a public auth page (resetting a password, or
 * approving a TV sign-in) must never be bounced to /login by a background
 * 401: the redirect threw away the reset code they were typing (A3).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { redirectToLoginIfNeeded } from "@/lib/api/core";

function stubLocation(pathname: string) {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, pathname, search: "", assign });
  return assign;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("redirectToLoginIfNeeded on public auth routes", () => {
  it.each(["/login", "/reset-password", "/activate"])("does not redirect a 401 on %s", (pathname) => {
    const assign = stubLocation(pathname);
    expect(redirectToLoginIfNeeded(new Response("{}", { status: 401 }))).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("still redirects a 401 on an app page", () => {
    const assign = stubLocation("/settings");
    expect(redirectToLoginIfNeeded(new Response("{}", { status: 401 }))).toBe(true);
    expect(assign).toHaveBeenCalledWith("/login?redirect=%2Fsettings&signed_out=1");
  });
});
