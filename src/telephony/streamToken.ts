/**
 * The media-stream WebSocket is a public URL. This token proves that the
 * tenantId/callerPhone in its "start" message came from our own signed
 * Twilio webhook, not from whoever opened the socket.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const TOKEN_TTL_MS = 5 * 60_000;

function sign(secret: string, tenantId: string, callerPhone: string, expiresAt: number): string {
  return createHmac("sha256", secret).update(JSON.stringify([tenantId, callerPhone, expiresAt])).digest("hex");
}

export function createStreamToken(secret: string, tenantId: string, callerPhone: string, now = Date.now()): string {
  const expiresAt = now + TOKEN_TTL_MS;
  return `${expiresAt}.${sign(secret, tenantId, callerPhone, expiresAt)}`;
}

export function verifyStreamToken(token: string, secret: string, tenantId: string, callerPhone: string, now = Date.now()): boolean {
  const [rawExpiry, mac] = token.split(".");
  const expiresAt = Number(rawExpiry);
  if (!mac || !Number.isFinite(expiresAt) || expiresAt < now) return false;
  const expected = Buffer.from(sign(secret, tenantId, callerPhone, expiresAt));
  const received = Buffer.from(mac);
  return expected.length === received.length && timingSafeEqual(expected, received);
}
