import { json, unauthorized, verifySession } from "../_lib/auth.js";

const DATA_KEY = "accounts/lkf9888/maps.json";
const BACKUP_PREFIX = "accounts/lkf9888/backups/";
const CLOUD_BACKUP_LIMIT = 40;
const MAX_BODY_BYTES = 4 * 1024 * 1024;

function isStorageEnvelope(value) {
  return (
    value &&
    typeof value === "object" &&
    Number.isFinite(value.version) &&
    Array.isArray(value.maps) &&
    typeof value.activeMapId === "string"
  );
}

async function pruneBackups(bucket) {
  const listed = await bucket.list({ prefix: BACKUP_PREFIX });
  // Keys embed an ISO timestamp, so lexical order is chronological.
  const keys = listed.objects.map((o) => o.key).sort().reverse();
  const stale = keys.slice(CLOUD_BACKUP_LIMIT);
  if (stale.length) await bucket.delete(stale);
}

export async function onRequest({ request, env }) {
  if (!(await verifySession(request, env))) return unauthorized();
  const bucket = env.MAPS_BUCKET;

  if (request.method === "GET") {
    try {
      const object = await bucket.get(DATA_KEY);
      return json({ ok: true, storage: object ? await object.json() : null });
    } catch (error) {
      return json({ ok: false, error: "cloud_read_failed" }, 500);
    }
  }
  if (request.method !== "PUT") return json({ ok: false, error: "method_not_allowed" }, 405);

  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json({ ok: false, error: "payload_too_large" }, 413);
    const storage = JSON.parse(raw).storage;
    if (!isStorageEnvelope(storage)) return json({ ok: false, error: "invalid_storage_payload" }, 400);

    const next = JSON.stringify({ ...storage, cloudSavedAt: new Date().toISOString() });
    const current = await bucket.get(DATA_KEY);
    if (current) {
      const currentText = await current.text();
      if (currentText !== next) {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        await bucket.put(`${BACKUP_PREFIX}maps-${stamp}.json`, currentText, {
          httpMetadata: { contentType: "application/json" },
        });
        await pruneBackups(bucket);
      }
    }
    const saved = await bucket.put(DATA_KEY, next, { httpMetadata: { contentType: "application/json" } });
    return json({ ok: true, savedAt: new Date().toISOString(), etag: saved.etag });
  } catch (error) {
    return json({ ok: false, error: "cloud_write_failed" }, 500);
  }
}
