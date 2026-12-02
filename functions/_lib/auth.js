// Session helpers for Cloudflare Pages Functions (Web Crypto, no Node APIs).
const COOKIE_NAME = "mindmap_cloud_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const encoder = new TextEncoder();

function readEnv(env, name) {
  return String(env[name] || "")
    .trim()
    .replace(/^["']|["']$/g, "");
}

export function getAuthEmail(env) {
  return readEnv(env, "MINDMAP_AUTH_EMAIL").toLowerCase();
}

export function getPasswordHash(env) {
  return readEnv(env, "MINDMAP_AUTH_PASSWORD_SHA256").toLowerCase();
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export async function sha256Hex(value) {
  return toHex(await crypto.subtle.digest("SHA-256", encoder.encode(String(value))));
}

export function timingSafeEqual(a, b) {
  const left = encoder.encode(String(a));
  const right = encoder.encode(String(b));
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

async function signSession(env, email, issuedAt) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(readEnv(env, "MINDMAP_SESSION_SECRET")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(`${email}.${issuedAt}`));
  return toBase64Url(new Uint8Array(sig));
}

function parseCookies(request) {
  const cookies = {};
  for (const part of String(request.headers.get("Cookie") || "").split(";")) {
    const trimmed = part.trim();
    const i = trimmed.indexOf("=");
    if (i === -1) continue;
    try {
      cookies[trimmed.slice(0, i)] = decodeURIComponent(trimmed.slice(i + 1));
    } catch (error) {
      // ignore malformed cookie
    }
  }
  return cookies;
}

export async function verifySession(request, env) {
  const expectedEmail = getAuthEmail(env);
  if (!expectedEmail || !readEnv(env, "MINDMAP_SESSION_SECRET")) return false;
  const token = parseCookies(request)[COOKIE_NAME];
  if (!token) return false;
  try {
    const payload = JSON.parse(fromBase64Url(token));
    const email = String(payload.email || "").toLowerCase();
    const issuedAt = Number(payload.issuedAt);
    const expired = !Number.isFinite(issuedAt) || Date.now() - issuedAt > SESSION_TTL_SECONDS * 1000;
    if (email !== expectedEmail || expired) return false;
    return timingSafeEqual(String(payload.signature || ""), await signSession(env, email, issuedAt));
  } catch (error) {
    return false;
  }
}

export async function createSessionCookie(request, env, email) {
  const issuedAt = Date.now();
  const payload = { email, issuedAt, signature: await signSession(env, email, issuedAt) };
  const token = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure}`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

export const unauthorized = () => json({ ok: false, error: "unauthorized" }, 401);
