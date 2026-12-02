import {
  clearSessionCookie,
  createSessionCookie,
  getAuthEmail,
  getPasswordHash,
  json,
  sha256Hex,
  timingSafeEqual,
  verifySession,
} from "../_lib/auth.js";

export async function onRequest({ request, env }) {
  if (request.method === "GET") {
    return json({ ok: true, authenticated: await verifySession(request, env) });
  }
  if (request.method === "DELETE") {
    return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie() });
  }
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }

  const expectedEmail = getAuthEmail(env);
  const expectedHash = getPasswordHash(env);
  if (!expectedEmail || !expectedHash) {
    return json({ ok: false, error: "auth_not_configured" }, 500);
  }

  try {
    const body = await request.json();
    const email = String(body.email || "").trim().toLowerCase();
    const hash = await sha256Hex(String(body.password || ""));
    if (email !== expectedEmail || !timingSafeEqual(hash, expectedHash)) {
      return json({ ok: false, error: "invalid_credentials" }, 401);
    }
    return json({ ok: true, email }, 200, { "Set-Cookie": await createSessionCookie(request, env, email) });
  } catch (error) {
    return json({ ok: false, error: "invalid_request" }, 400);
  }
}
