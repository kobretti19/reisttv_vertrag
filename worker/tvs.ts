// Public, read-only list of the saved labels for the shop website (reisttv.ch, section "Aktuelles").
// Sold labels (verkauft) are left out.
// GET /api/tvs → [{ id, savedAt, marke, modell, name, zusatz, preis, occasion, neupreis, bild, thumb }]
// No password: it only shows what is on the price labels anyway. CORS is open so reisttv.ch can fetch it.
// Pictures: the label's own picture (bild) if set, otherwise looked up once per exact model with the Brave Image Search API (secret BRAVE_API_KEY) and cached in KV
// under "images". Without the key the list still works, just without pictures.
import { labelName, labelPrice, parseLabelEntries, type LabelEntry } from "../src/lib/label";

type KV = { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> };
export type Env = { LABELS?: KV; BRAVE_API_KEY?: string };
type Ctx = { request: Request; env: Env; fetchImpl?: typeof fetch };

/** quelle: the page the picture was found on (often the maker's or a shop's product page). */
export type TvImage = { bild: string; thumb: string; checkedAt: string; quelle?: string; v?: number };
type ImageMap = Record<string, TvImage>;

const IMAGES_KEY = "images";
/** At most this many new image lookups per request (Brave free plan: 1 request per second). */
const LOOKUPS_PER_REQUEST = 3;
/** A model without a found picture is searched again after this many days. */
const RETRY_DAYS = 3;
/** Bumped when the search changes, so misses of an older search are tried again at once. */
const SEARCH_VERSION = 3;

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

/** "Blue 32MTB4001Y" → "blue32mtb4001y": letters and digits only, for comparing model names. */
export function squash(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * The part of a model name that identifies it: the words with digits, squashed.
 * "Metz Aurus 48FA 63 OLED" with brand "Metz" → "48fa63"; "Blue MPE7000" → "mpe7000".
 * Without digits, all words except the brand.
 */
/** Sales words that are not part of a model number: "4KHDR TV 50 P755" → "50 P755". */
const GENERIC = new Set(
  "tv fernseher smart smarttv led lcd qled oled miniled mini uhd fhd hd hdr hdr10 hdr10+ 4k 8k 4khdr 4kuhd 8kuhd ultra full android google webos tizen dvb dvb-t2 dvb-s2 ci ci+ zoll cm inch neu new".split(" "),
);

function cleanWords(marke: string, modell: string): string[] {
  const brandWords = new Set(marke.toLowerCase().split(/\s+/).filter(Boolean));
  return modell
    .split(/[\s,]+/)
    .filter((w) => w && !brandWords.has(w.toLowerCase()) && !GENERIC.has(w.toLowerCase()) && !/^\d+(cm|"|zoll)$/i.test(w));
}

export function modelKey(marke: string, modell: string): string {
  const words = cleanWords(marke, modell);
  const withDigits = words.filter((w) => /\d/.test(w));
  return squash((withDigits.length ? withDigits : words).join(""));
}

/** Every way of writing the model that counts as a hit: "32S5K/32S5KX1" → ["32s5k", "32s5kx1"]. At least 3 characters each. */
export function modelKeys(marke: string, modell: string): string[] {
  const parts = modell.split("/").map((p) => modelKey(marke, p)).filter((k) => k.length >= 3);
  return parts.length ? [...new Set(parts)] : [];
}

/** Search words: brand once, then the model without the brand repeated. */
export function searchQuery(marke: string, modell: string): string {
  return [marke.trim(), ...cleanWords(marke, modell)].filter(Boolean).join(" ");
}

type BraveHit = {
  title?: string;
  url?: string;
  source?: string;
  properties?: { url?: string; width?: number; height?: number };
  thumbnail?: { src?: string };
};

/**
 * Picture of exactly this model, or empty strings. A hit counts only if its title, page or image address
 * contains the model name (letters and digits compared), so a wrong TV is never taken. Among those, the
 * maker's own website and landscape pictures win.
 */
export async function searchImage(
  marke: string,
  modell: string,
  key: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TvImage> {
  const empty: TvImage = { bild: "", thumb: "", checkedAt: new Date().toISOString(), v: SEARCH_VERSION };
  const keys = modelKeys(marke, modell);
  const brand = squash(marke.split(/\s+/)[0] ?? "");
  if (!keys.length) return empty;
  const q = searchQuery(marke, modell.split("/")[0]);
  const url = `https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(q)}&count=50&safesearch=strict`;
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { accept: "application/json", "x-subscription-token": key } });
  } catch {
    return empty;
  }
  if (!res.ok) return empty;
  let hits: BraveHit[];
  try {
    hits = ((await res.json()) as { results?: BraveHit[] }).results ?? [];
  } catch {
    return empty;
  }
  let best: { hit: BraveHit; score: number } | null = null;
  for (const hit of hits) {
    const img = hit.properties?.url ?? "";
    if (!img.startsWith("https://") && !hit.thumbnail?.src) continue;
    const text = squash(`${hit.title ?? ""} ${hit.url ?? ""} ${img}`);
    if (!keys.some((k) => text.includes(k))) continue;
    let score = 10;
    let host = "";
    try {
      host = new URL(hit.url ?? "").hostname;
    } catch {
      // no page address
    }
    if (brand && squash(host).includes(brand)) score += 5;
    const w = hit.properties?.width ?? 0;
    const h = hit.properties?.height ?? 0;
    if (w >= h && w > 0) score += 2;
    if (w >= 600) score += 1;
    if (!best || score > best.score) best = { hit, score };
  }
  if (!best) return empty;
  const img = best.hit.properties?.url ?? "";
  const page = best.hit.url ?? "";
  return {
    bild: img.startsWith("https://") ? img : "",
    thumb: best.hit.thumbnail?.src ?? "",
    checkedAt: empty.checkedAt,
    v: SEARCH_VERSION,
    quelle: page.startsWith("https://") ? page : "",
  };
}

function needsLookup(img: TvImage | undefined, now: number): boolean {
  if (!img) return true;
  if (img.bild || img.thumb) return false;
  if ((img.v ?? 1) < SEARCH_VERSION) return true;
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
  beschreibung: string;
  /** More information: the label's own link, otherwise the page the picture was found on. */
  info: string;
};

export function toPublic(e: LabelEntry, img: TvImage | undefined): PublicTv {
  const l = e.label;
  // A picture set in the label editor always wins over the one found automatically.
  const quelle = img?.quelle ?? "";
  if (l.bild) img = { bild: l.bild, thumb: img?.thumb ?? "", checkedAt: "" };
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
    beschreibung: l.beschreibung.trim(),
    info: l.link || quelle,
  };
}

export async function onTvsRequest({ request, env, fetchImpl = fetch }: Ctx): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "GET") return json({ error: "method not allowed" }, 405, "no-store");
  const kv = env.LABELS;
  if (!kv) return json({ error: "not configured", missing: ["LABELS"] }, 500, "no-store");

  const entries = parseLabelEntries(await readJson<unknown>(kv, "labels", [])).filter((e) => labelName(e.label) && !e.label.verkauft);
  const images = await readJson<ImageMap>(kv, IMAGES_KEY, {});

  if (env.BRAVE_API_KEY) {
    const now = Date.now();
    const auto = entries.filter((e) => !e.label.bild && e.label.modell.trim());
    const todo = [...new Set(auto.map((e) => imageKey(labelName(e.label))))].filter((k) => needsLookup(images[k], now));
    let changed = false;
    for (const [i, k] of todo.slice(0, LOOKUPS_PER_REQUEST).entries()) {
      if (i > 0) await sleep(1100);
      const entry = auto.find((e) => imageKey(labelName(e.label)) === k)!;
      images[k] = await searchImage(entry.label.marke, entry.label.modell, env.BRAVE_API_KEY, fetchImpl);
      changed = true;
    }
    if (changed) await kv.put(IMAGES_KEY, JSON.stringify(images));
  }

  return json(entries.map((e) => toPublic(e, images[imageKey(labelName(e.label))])));
}
