import { describe, expect, it } from "vitest";
import { changedUrls } from "./indexnow.server";

describe("changedUrls", () => {
  it("keeps pages changed since the cutoff, as absolute URLs", () => {
    const since = new Date("2026-12-20T00:00:00Z");
    const entries = [
      { path: "/amsterdam" },
      { path: "/amsterdam/p/old", lastmod: new Date("2026-12-19T23:59:59Z") },
      { path: "/amsterdam/p/new", lastmod: new Date("2026-12-20T08:00:00Z") },
    ];
    expect(changedUrls(entries, "https://deepcities.org", since)).toEqual([
      "https://deepcities.org/amsterdam/p/new",
    ]);
  });
});
