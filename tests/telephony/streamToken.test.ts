import { describe, expect, it } from "vitest";
import { createStreamToken, verifyStreamToken } from "../../src/telephony/streamToken.js";

describe("stream token", () => {
  const token = createStreamToken("secret", "tenant", "+40700000000", 1000);

  it("accepts the values it was signed for", () => {
    expect(verifyStreamToken(token, "secret", "tenant", "+40700000000", 2000)).toBe(true);
  });

  it("rejects other values, secrets and expired tokens", () => {
    expect(verifyStreamToken(token, "secret", "other", "+40700000000", 2000)).toBe(false);
    expect(verifyStreamToken(token, "secret", "tenant", "+40700000001", 2000)).toBe(false);
    expect(verifyStreamToken(token, "wrong", "tenant", "+40700000000", 2000)).toBe(false);
    expect(verifyStreamToken(token, "secret", "tenant", "+40700000000", 1000 + 6 * 60_000)).toBe(false);
  });
});
