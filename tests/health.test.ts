/**
 * Unit tests for the ElevenLabs check behind GET /health
 * (src/api/health.ts). fetch is stubbed — no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkElevenLabs, resetElevenLabsHealthCache } from "../src/api/health.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("checkElevenLabs", () => {
  beforeEach(() => {
    resetElevenLabsHealthCache();
    process.env["ELEVENLABS_API_KEY"] = "test-key";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env["ELEVENLABS_API_KEY"];
  });

  it("reports not_configured without calling the network when the key is missing", async () => {
    delete process.env["ELEVENLABS_API_KEY"];
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await checkElevenLabs()).status).toBe("not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports ok when the key is accepted and quota remains", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ character_count: 100, character_limit: 10000 })));
    expect(await checkElevenLabs()).toEqual({ status: "ok" });
  });

  it("reports down when the character quota is exhausted", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ character_count: 10000, character_limit: 10000 })));
    const result = await checkElevenLabs();
    expect(result.status).toBe("down");
    expect(result.detail).toMatch(/quota/i);
  });

  it("reports down with a diagnosis when the key is invalid", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ detail: { status: "invalid_api_key" } }, 401)));
    const result = await checkElevenLabs();
    expect(result.status).toBe("down");
    expect(result.detail).toMatch(/401/);
  });

  it("treats a restricted key missing user_read as ok, not down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ detail: { status: "missing_permissions" } }, 401)));
    const result = await checkElevenLabs();
    expect(result.status).toBe("ok");
    expect(result.detail).toMatch(/user_read/);
  });

  it("reports down when the request fails outright", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    const result = await checkElevenLabs();
    expect(result).toEqual({ status: "down", detail: "network down" });
  });

  it("caches a success for minutes, so a 1-minute monitor does not hammer ElevenLabs", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ character_count: 1, character_limit: 100 }));
    vi.stubGlobal("fetch", fetchMock);
    const t0 = 1_000_000;
    await checkElevenLabs(t0);
    await checkElevenLabs(t0 + 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await checkElevenLabs(t0 + 6 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("re-checks a failure after 30 seconds so recovery shows up quickly", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 500));
    vi.stubGlobal("fetch", fetchMock);
    const t0 = 2_000_000;
    await checkElevenLabs(t0);
    await checkElevenLabs(t0 + 10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await checkElevenLabs(t0 + 31_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
