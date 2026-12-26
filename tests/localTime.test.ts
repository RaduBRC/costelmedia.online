import { describe, expect, it } from "vitest";
import { fromLocalWallTime, toLocalWallTime } from "../src/agent/localTime.js";

const zone = "Europe/Bucharest";

describe("local time", () => {
  it("reads wall-clock time in winter and summer, ignoring a stray Z", () => {
    expect(fromLocalWallTime("2026-12-28T10:00", zone)?.toISOString()).toBe("2026-12-28T08:00:00.000Z");
    expect(fromLocalWallTime("2027-07-01T10:00:00Z", zone)?.toISOString()).toBe("2027-07-01T07:00:00.000Z");
    expect(fromLocalWallTime("maine la 10", zone)).toBeNull();
  });

  it("formats a UTC instant back to local time", () => {
    expect(toLocalWallTime("2026-12-28T08:00:00.000Z", zone)).toBe("2026-12-28T10:00");
  });
});
