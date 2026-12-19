// Public, read-only list of the saved labels for the shop website (reisttv.ch, section "Aktuelles").
// GET /api/tvs → [{ id, savedAt, marke, modell, name, zusatz, preis, occasion, neupreis, bild, thumb }]
// No password: it only shows what is on the price labels anyway. CORS is open so reisttv.ch can fetch it.
// Pictures: looked up once per model with the Brave Image Search API (secret BRAVE_API_KEY) and cached in KV
// under "images". Without the key the list still works, just without pictures.
import { labelName, labelPrice, parseLabelEntries, type LabelEntry } from "../src/lib/label";

type KV = { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> };
export type Env = { LABELS?: KV; BRAVE_API_KEY?: string };
type Ctx = { request: Request; env: Env; fetchImpl?: typeof fetch };

export type TvImage = { bild: string; thumb: string; checkedAt: string };
type ImageMap = Record<string, TvImage>;

const IMAGES_KEY = "images";
/** At most this many new image lookups per request (Brave free plan: 1 request per second). */
const LOOKUPS_PER_REQUEST = 3;
/** A model without a found picture is searched again after this many days. */
const RETRY_DAYS = 7;

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "content-type",
};

const json = (data: unknown, status = 200, cache = "public, max-age=300") =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": cache, ...cors },
  });

/** Key for the image cache: "Metz Blue 32MTB4001Y" → "metz blue 32mtb4001y". */
export function imageKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

async function readJson<T>(kv: KV, key: string, fallback: T): Promise<T> {
  const raw = await kv.get(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** First usable product picture for `query`, or empty strings. */
export async function searchImage(query: string, key: string, fetchImpl: typeof fetch = fetch): Promise<TvImage> {
  const empty: TvImage = { bild: "", thumb: "", checkedAt: new Date().toISOString() };
  const url = `https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(query)}&count=10&safesearch=strict&country=ch&search_lang=de`;
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { accept: "application/json", "x-subscription-token": key } });
  } catch {
    return empty;
  }
  if (!res.ok) return empty;
  try {
    const data = (await res.json()) as {
      results?: { properties?: { url?: string; width?: number; height?: number }; thumbnail?: { src?: string } }[];
    };
    const hits = (data.results ?? []).filter((r) => r.properties?.url?.startsWith("https://") || r.thumbnail?.src);
    // Prefer landscape pictures (a TV), then anything.
    const pick =
      hits.find((r) => (r.properties?.width ?? 0) >= (r.properties?.height ?? 1) && r.properties?.url?.startsWith("https://")) ??
      hits[0];
    if (!pick) return empty;
    const bild = pick.properties?.url?.startsWith("https://") ? pick.properties.url : "";
    return { bild, thumb: pick.thumbnail?.src ?? "", checkedAt: empty.checkedAt };
  } catch {
    return empty;
  }
}

function needsLookup(img: TvImage | undefined, now: number): boolean {
  if (!img) return true;
  if (img.bild || img.thumb) return false;
  return now - Date.parse(img.checkedAt) > RETRY_DAYS * 86_400_000;
}

export type PublicTv = {
  id: string;
  savedAt: string;
  marke: string;
  modell: string;
  name: string;
  zusatz: string;
  preis: string;
  occasion: boolean;
  neupreis: string;
  bild: string;
  thumb: string;
};

export function toPublic(e: LabelEntry, img: TvImage | undefined): PublicTv {
  const l = e.label;
  return {
    id: e.id,
    savedAt: e.savedAt,
    marke: l.marke.trim(),
    modell: l.modell.trim(),
    name: labelName(l),
    zusatz: l.zusatz.trim(),
    preis: l.preis.trim() ? labelPrice(l.preis) : "",
    occasion: l.occasion,
    neupreis: l.occasion && l.neupreis.trim() ? labelPrice(l.neupreis) : "",
    bild: img?.bild ?? "",
    thumb: img?.thumb ?? "",
  };
}

export async function onTvsRequest({ request, env, fetchImpl = fetch }: Ctx): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "GET") return json({ error: "method not allowed" }, 405, "no-store");
  const kv = env.LABELS;
  if (!kv) return json({ error: "not configured", missing: ["LABELS"] }, 500, "no-store");

  const entries = parseLabelEntries(await readJson<unknown>(kv, "labels", [])).filter((e) => labelName(e.label));
  const images = await readJson<ImageMap>(kv, IMAGES_KEY, {});

  if (env.BRAVE_API_KEY) {
    const now = Date.now();
    const todo = [...new Set(entries.map((e) => imageKey(labelName(e.label))))].filter((k) => needsLookup(images[k], now));
    let changed = false;
    for (const [i, k] of todo.slice(0, LOOKUPS_PER_REQUEST).entries()) {
      if (i > 0) await sleep(1100);
      const entry = entries.find((e) => imageKey(labelName(e.label)) === k)!;
      images[k] = await searchImage(`${labelName(entry.label)} TV`, env.BRAVE_API_KEY, fetchImpl);
      changed = true;
    }
    if (changed) await kv.put(IMAGES_KEY, JSON.stringify(images));
  }

  return json(entries.map((e) => toPublic(e, images[imageKey(labelName(e.label))])));
}
