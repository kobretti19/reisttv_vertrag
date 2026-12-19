import { describe, expect, it, vi } from "vitest";
import { emptyLabel, newLabelEntry } from "../src/lib/label";
import { imageKey, onTvsRequest, type Env } from "./tvs";

function setup(labels: unknown[], key?: string) {
  const store = new Map<string, string>([["labels", JSON.stringify(labels)]]);
  const env: Env = {
    LABELS: { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) },
    BRAVE_API_KEY: key,
  };
  return { env, store };
}

const metz = newLabelEntry({ ...emptyLabel(), marke: "Metz", modell: "Blue MPE7000", preis: "399" }, null);
const occ = newLabelEntry({ ...emptyLabel(), marke: "B&O", modell: "Beovision", preis: "900", occasion: true, neupreis: "4000" }, null);
const blank = newLabelEntry({ ...emptyLabel(), preis: "10" }, null);

const brave = (url: string) =>
  vi.fn(async () =>
    new Response(JSON.stringify({ results: [{ properties: { url, width: 800, height: 500 }, thumbnail: { src: "https://imgs.search.brave.com/t" } }] })),
  );

describe("/api/tvs", () => {
  it("lists saved labels publicly with Swiss prices and open CORS, skipping labels without a name", async () => {
    const { env } = setup([metz, occ, blank]);
    const res = await onTvsRequest({ env, request: new Request("https://x/api/tvs") });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const data = (await res.json()) as { name: string; preis: string; neupreis: string; occasion: boolean }[];
    expect(data.map((d) => d.name).sort()).toEqual(["B&O Beovision", "Metz Blue MPE7000"]);
    const o = data.find((d) => d.occasion)!;
    expect(o.preis).toBe("900.–");
    expect(o.neupreis).toBe("4'000.–");
  });

  it("looks up a picture once per model and caches it", async () => {
    const { env, store } = setup([metz], "k");
    const f = brave("https://example.com/metz.jpg");
    const first = await onTvsRequest({ env, request: new Request("https://x/api/tvs"), fetchImpl: f as unknown as typeof fetch });
    expect(((await first.json()) as { bild: string }[])[0].bild).toBe("https://example.com/metz.jpg");
    expect(JSON.parse(store.get("images")!)[imageKey("Metz Blue MPE7000")].bild).toBe("https://example.com/metz.jpg");
    await onTvsRequest({ env, request: new Request("https://x/api/tvs"), fetchImpl: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("works without an API key (no pictures) and answers CORS preflight", async () => {
    const { env } = setup([metz]);
    const res = await onTvsRequest({ env, request: new Request("https://x/api/tvs") });
    expect(((await res.json()) as { bild: string }[])[0].bild).toBe("");
    const pre = await onTvsRequest({ env, request: new Request("https://x/api/tvs", { method: "OPTIONS" }) });
    expect(pre.status).toBe(204);
  });

  it("refuses writes", async () => {
    const { env } = setup([]);
    expect((await onTvsRequest({ env, request: new Request("https://x/api/tvs", { method: "POST" }) })).status).toBe(405);
  });
});
