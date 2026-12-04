/**
 * GET /health — checks the four external dependencies the platform can't
 * function without: Groq (LLM), Supabase (data), the Google service
 * account (calendar), and ElevenLabs (voice). Each check is independent and
 * time-bounded, so one slow/down dependency can't hang the whole endpoint.
 */
import express from "express";
import type { Request, Response } from "express";
import { CALENDAR_SCOPES } from "../calendar/googleCalendarEngine.js";
import { getGoogleAccessToken, loadGoogleServiceAccountCredentials } from "../auth/googleServiceAccount.js";
import { getSupabaseClient } from "../db/supabase.js";
import { describeElevenLabsStatus } from "../telephony/elevenLabsTts.js";

export const healthRouter: express.Router = express.Router();

type CheckStatus = "ok" | "down" | "not_configured";

interface CheckResult {
  status: CheckStatus;
  detail?: string;
}

const CHECK_TIMEOUT_MS = 3000;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        controller.signal.addEventListener("abort", () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)));
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function checkGroq(): Promise<CheckResult> {
  const apiKey = process.env["GROQ_API_KEY"];
  if (!apiKey) {
    return { status: "not_configured", detail: "GROQ_API_KEY not set." };
  }
  try {
    const response = await withTimeout(
      fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${apiKey}` } }),
      CHECK_TIMEOUT_MS,
      "Groq connectivity check",
    );
    if (!response.ok) {
      return { status: "down", detail: `Groq responded ${response.status}.` };
    }
    return { status: "ok" };
  } catch (error) {
    return { status: "down", detail: error instanceof Error ? error.message : "Unknown error." };
  }
}

async function checkSupabase(): Promise<CheckResult> {
  if (!process.env["SUPABASE_URL"] || !process.env["SUPABASE_SERVICE_ROLE_KEY"]) {
    return { status: "not_configured", detail: "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set." };
  }
  try {
    const runQuery = async (): Promise<string | null> => {
      const { error } = await getSupabaseClient().from("tenants").select("id", { count: "exact", head: true }).limit(1);
      return error ? error.message : null;
    };
    const errorMessage = await withTimeout(runQuery(), CHECK_TIMEOUT_MS, "Supabase connectivity check");
    if (errorMessage) {
      return { status: "down", detail: errorMessage };
    }
    return { status: "ok" };
  } catch (error) {
    return { status: "down", detail: error instanceof Error ? error.message : "Unknown error." };
  }
}

async function checkGoogleCalendar(): Promise<CheckResult> {
  if (!process.env["GOOGLE_SERVICE_ACCOUNT_EMAIL"] || !process.env["GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY"]) {
    return { status: "not_configured", detail: "Google service account credentials not set." };
  }
  try {
    const credentials = loadGoogleServiceAccountCredentials();
    await withTimeout(getGoogleAccessToken(credentials, CALENDAR_SCOPES), CHECK_TIMEOUT_MS, "Google Calendar token check");
    return { status: "ok" };
  } catch (error) {
    return { status: "down", detail: error instanceof Error ? error.message : "Unknown error." };
  }
}

const ELEVENLABS_OK_CACHE_TTL_MS = 5 * 60 * 1000;
// A failure is cached far shorter than a success so recovery shows up
// quickly, while a 1-minute external uptime monitor still can't hit the
// ElevenLabs API more than a couple of times a minute.
const ELEVENLABS_FAILURE_CACHE_TTL_MS = 30 * 1000;

let elevenLabsCache: { at: number; result: CheckResult } | null = null;

/** Test hook — clears the cached ElevenLabs check result. */
export function resetElevenLabsHealthCache(): void {
  elevenLabsCache = null;
}

async function runElevenLabsCheck(apiKey: string): Promise<CheckResult> {
  try {
    // GET /v1/user/subscription costs no credits. It proves the key is
    // accepted AND exposes character usage, so a quota that has run out —
    // the failure that makes the voice stop mid-use — is caught here
    // instead of only on a live call.
    const response = await withTimeout(
      fetch("https://api.elevenlabs.io/v1/user/subscription", { headers: { "xi-api-key": apiKey } }),
      CHECK_TIMEOUT_MS,
      "ElevenLabs connectivity check",
    );
    if (response.ok) {
      const body = (await response.json().catch(() => null)) as { character_count?: unknown; character_limit?: unknown } | null;
      const used = typeof body?.character_count === "number" ? body.character_count : null;
      const limit = typeof body?.character_limit === "number" ? body.character_limit : null;
      if (used !== null && limit !== null && limit > 0 && used >= limit) {
        return { status: "down", detail: "ElevenLabs character quota is exhausted — voice will fail until it resets or the plan is upgraded." };
      }
      return { status: "ok" };
    }
    if (response.status === 401) {
      const errorBody = await response.text().catch(() => "");
      // A restricted key that can synthesize speech but lacks the user_read
      // scope answers 401 "missing_permissions" here — the key itself is
      // fine, we just can't read quota with it.
      if (/missing_permissions/i.test(errorBody)) {
        return { status: "ok", detail: "API key is valid but lacks the user_read permission, so quota cannot be checked." };
      }
    }
    return { status: "down", detail: `ElevenLabs responded ${response.status}: ${describeElevenLabsStatus(response.status)}` };
  } catch (error) {
    return { status: "down", detail: error instanceof Error ? error.message : "Unknown error." };
  }
}

export async function checkElevenLabs(now: number = Date.now()): Promise<CheckResult> {
  const apiKey = process.env["ELEVENLABS_API_KEY"];
  if (!apiKey) {
    return { status: "not_configured", detail: "ELEVENLABS_API_KEY not set." };
  }
  if (elevenLabsCache) {
    const ttl = elevenLabsCache.result.status === "ok" ? ELEVENLABS_OK_CACHE_TTL_MS : ELEVENLABS_FAILURE_CACHE_TTL_MS;
    if (now - elevenLabsCache.at < ttl) {
      return elevenLabsCache.result;
    }
  }
  const result = await runElevenLabsCheck(apiKey);
  elevenLabsCache = { at: now, result };
  return result;
}

function overallStatus(checks: CheckResult[]): "ok" | "degraded" | "down" {
  if (checks.some((check) => check.status === "down")) {
    return "down";
  }
  if (checks.some((check) => check.status === "not_configured")) {
    return "degraded";
  }
  return "ok";
}

// Lightweight liveness check for the deploy platform's health check.
// Deliberately does NOT call Groq/Supabase/Google — a transient
// third-party outage must never fail the deploy. See /health above
// for the full dependency status report.
healthRouter.get("/healthz", (_req: Request, res: Response) => {
  res.status(200).json({ status: "ok" });
});

healthRouter.get("/health", async (_req: Request, res: Response) => {
  const [groq, supabase, googleCalendar, elevenLabs] = await Promise.all([checkGroq(), checkSupabase(), checkGoogleCalendar(), checkElevenLabs()]);
  const status = overallStatus([groq, supabase, googleCalendar, elevenLabs]);

  res.status(status === "down" ? 503 : 200).json({
    status,
    checks: { groq, supabase, googleCalendar, elevenLabs },
    timestamp: new Date().toISOString(),
  });
});
