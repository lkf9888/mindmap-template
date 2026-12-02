import { json, unauthorized, verifySession } from "../_lib/auth.js";

const SHARE_PREFIX = "accounts/lkf9888/shares/";
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const SHARE_ID_PATTERN = /^[a-zA-Z0-9_-]{8,32}$/;

function createShareId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const isShareMap = (v) => v && typeof v === "object" && Array.isArray(v.nodes) && Array.isArray(v.edges);

export async function onRequest({ request, env }) {
  const bucket = env.MAPS_BUCKET;

  if (request.method === "GET") {
    const params = new URL(request.url).searchParams;
    const id = String(params.get("id") || params.get("s") || "").trim();
    if (!SHARE_ID_PATTERN.test(id)) return json({ ok: false, error: "invalid_share_id" }, 400);
    try {
      const object = await bucket.get(`${SHARE_PREFIX}${id}.json`);
      const share = object ? await object.json() : null;
      if (!share?.map) return json({ ok: false, error: "share_not_found" }, 404);
      return json({ ok: true, id, map: share.map });
    } catch (error) {
      return json({ ok: false, error: "share_read_failed" }, 500);
    }
  }
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!(await verifySession(request, env))) return unauthorized();

  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json({ ok: false, error: "payload_too_large" }, 413);
    const body = JSON.parse(raw);
    if (!isShareMap(body.map)) return json({ ok: false, error: "invalid_share_payload" }, 400);
    const id = createShareId();
    await bucket.put(
      `${SHARE_PREFIX}${id}.json`,
      JSON.stringify({ id, createdAt: new Date().toISOString(), map: body.map }),
      { httpMetadata: { contentType: "application/json" } },
    );
    return json({ ok: true, id });
  } catch (error) {
    return json({ ok: false, error: "share_write_failed" }, 500);
  }
}
