// The shared label archive, kept as one JSON list in Workers KV. Called by worker/index.ts for /api/labels.
// Setup: KV binding LABELS (wrangler.jsonc, created automatically on deploy) and the secret LABELS_PASSWORD (see CLAUDE.md).
import { mergeLabels, parseLabelEntries, removeLabel, upsertLabel, type LabelEntry } from "../src/lib/label";

type KV = { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> };
export type Env = { LABELS?: KV; LABELS_PASSWORD?: string };
type Ctx = { request: Request; env: Env };

const KEY = "labels";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

/** Constant-time string compare, so the password can't be guessed by timing. */
function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) | 0) ^ (b.charCodeAt(i) | 0);
  return diff === 0;
}

async function read(kv: KV): Promise<LabelEntry[]> {
  const raw = await kv.get(KEY);
  if (!raw) return [];
  try {
    return parseLabelEntries(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Uploaded pictures: data URL of a JPEG/PNG/WebP, at most this long (the editor shrinks photos first). */
const MAX_UPLOAD = 1_500_000;
const UPLOAD_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

/** GET /api/img/<id> → an uploaded picture, public (it is shown on reisttv.ch). */
export async function onImageRequest({ request, env }: Ctx): Promise<Response> {
  const id = new URL(request.url).pathname.split("/").pop() ?? "";
  const kv = env.LABELS;
  if (!kv || !/^[a-z0-9-]{8,64}$/.test(id)) return new Response("not found", { status: 404 });
  const data = await kv.get(`img:${id}`);
  const m = data?.match(/^data:(image\/[a-z]+);base64,(.+)$/);
  if (!m) return new Response("not found", { status: 404 });
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  return new Response(bytes, {
    headers: { "content-type": m[1], "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*" },
  });
}

/** GET → the list. POST {op:"save",entry} | {op:"delete",id} | {op:"import",entries} → the new list. POST {op:"upload",data} → {url}. */
export async function onRequest({ request, env }: Ctx): Promise<Response> {
  // Names only, never values: tells whoever sets up the Worker what is still missing.
  const missing = [!env.LABELS && "LABELS", !env.LABELS_PASSWORD && "LABELS_PASSWORD"].filter(Boolean);
  const kv = env.LABELS;
  const password = env.LABELS_PASSWORD;
  if (!kv || !password) return json({ error: "not configured", missing }, 500);
  const auth = request.headers.get("authorization") ?? "";
  if (!same(auth, `Bearer ${password}`)) return json({ error: "unauthorized" }, 401);

  if (request.method === "GET") return json(await read(kv));
  if (request.method !== "POST") return json({ error: "method not allowed" }, 405);

  let body: Record<string, unknown>;
  try {
    const data: unknown = await request.json();
    if (!data || typeof data !== "object") throw new Error();
    body = data as Record<string, unknown>;
  } catch {
    return json({ error: "bad request" }, 400);
  }

  if (body.op === "upload") {
    const data = typeof body.data === "string" ? body.data : "";
    if (data.length > MAX_UPLOAD || !UPLOAD_RE.test(data)) return json({ error: "bad image" }, 400);
    const id = crypto.randomUUID();
    await kv.put(`img:${id}`, data);
    return json({ url: `${new URL(request.url).origin}/api/img/${id}` });
  }

  const list = await read(kv);
  let next: LabelEntry[];
  if (body.op === "save") {
    const [entry] = parseLabelEntries([body.entry]);
    if (!entry) return json({ error: "bad entry" }, 400);
    next = upsertLabel(list, entry);
  } else if (body.op === "delete" && typeof body.id === "string") {
    next = removeLabel(list, body.id);
  } else if (body.op === "import" && Array.isArray(body.entries)) {
    next = mergeLabels(list, parseLabelEntries(body.entries));
  } else {
    return json({ error: "bad request" }, 400);
  }
  await kv.put(KEY, JSON.stringify(next));
  return json(next);
}
