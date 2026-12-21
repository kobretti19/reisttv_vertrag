import { describe, expect, it, vi } from "vitest";
import { emptyLabel, newLabelEntry } from "../src/lib/label";
import { imageKey, modelKey, modelKeys, onTvsRequest, searchQuery, type Env } from "./tvs";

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

const brave = (url: string, title = "Metz Blue MPE7000 mobiler Fernseher") =>
  vi.fn(async () =>
    new Response(
      JSON.stringify({
        results: [
          { title: "Irgendein anderer TV 55 Zoll", url: "https://shop.ch/x", properties: { url: "https://shop.ch/wrong.jpg", width: 900, height: 500 } },
          { title, url: "https://www.metz-ce.de/p", properties: { url, width: 800, height: 500 }, thumbnail: { src: "https://imgs.search.brave.com/t" } },
        ],
      }),
    ),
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

  it("never takes a picture of a different model", async () => {
    const { env } = setup([metz], "k");
    const f = brave("https://example.com/other.jpg", "Metz Blue MPE5000");
    const res = await onTvsRequest({ env, request: new Request("https://x/api/tvs"), fetchImpl: f as unknown as typeof fetch });
    expect(((await res.json()) as { bild: string }[])[0].bild).toBe("");
  });

  it("uses the picture set in the label and skips the search for it", async () => {
    const own = newLabelEntry({ ...metz.label, bild: "https://x/api/img/abc12345" }, null);
    const { env } = setup([own], "k");
    const f = brave("https://example.com/metz.jpg");
    const res = await onTvsRequest({ env, request: new Request("https://x/api/tvs"), fetchImpl: f as unknown as typeof fetch });
    expect(((await res.json()) as { bild: string }[])[0].bild).toBe("https://x/api/img/abc12345");
    expect(f).not.toHaveBeenCalled();
  });

  it("works without an API key (no pictures) and answers CORS preflight", async () => {
    const { env } = setup([metz]);
    const res = await onTvsRequest({ env, request: new Request("https://x/api/tvs") });
    expect(((await res.json()) as { bild: string }[])[0].bild).toBe("");
    const pre = await onTvsRequest({ env, request: new Request("https://x/api/tvs", { method: "OPTIONS" }) });
    expect(pre.status).toBe(204);
  });

  it("leaves out sold labels, also old ones with Verkauft in Zusatz", async () => {
    const sold = newLabelEntry({ ...metz.label, modell: "Cubus 50TY66", verkauft: true }, null);
    const old = { ...newLabelEntry({ ...metz.label, modell: "Lunis 42" }, null) };
    const oldRaw = { ...old, label: { ...old.label, zusatz: "TV 106cm Verkauft", verkauft: undefined } };
    const { env } = setup([metz, sold, oldRaw]);
    const res = await onTvsRequest({ env, request: new Request("https://x/api/tvs") });
    expect(((await res.json()) as { name: string }[]).map((d) => d.name)).toEqual(["Metz Blue MPE7000"]);
  });

  it("passes description and info link; info falls back to the picture's page", async () => {
    const own = newLabelEntry({ ...metz.label, beschreibung: "Mit Akku", link: "https://metz.de/mpe7000" }, null);
    const { env } = setup([own], "k");
    const res = await onTvsRequest({ env, request: new Request("https://x/api/tvs") });
    const d = ((await res.json()) as { beschreibung: string; info: string }[])[0];
    expect(d).toMatchObject({ beschreibung: "Mit Akku", info: "https://metz.de/mpe7000" });
    const { env: env2 } = setup([metz], "k");
    const f = brave("https://example.com/metz.jpg");
    const res2 = await onTvsRequest({ env: env2, request: new Request("https://x/api/tvs"), fetchImpl: f as unknown as typeof fetch });
    expect(((await res2.json()) as { info: string }[])[0].info).toBe("https://www.metz-ce.de/p");
  });

  it("matches on the model's digit words and does not repeat the brand", () => {
    expect(modelKey("Metz", "Metz Aurus 48FA 63 OLED")).toBe("48fa63");
    expect(modelKey("Metz Blue", "MPE7000")).toBe("mpe7000");
    expect(modelKeys("TCL", "32S5K/32S5KX1")).toEqual(["32s5k", "32s5kx1"]);
    expect(modelKeys("Philips", "77OLED807/12")).toEqual(["77oled807"]);
    expect(searchQuery("Metz", "Metz Aurus 48FA 63 OLED")).toBe("Metz Aurus 48FA 63");
    expect(modelKey("TCL", "4KHDR  TV 50 P755")).toBe("50p755");
    expect(searchQuery("TCL", "4KHDR  TV 50 P755")).toBe("TCL 50 P755");
  });

  it("finds a model written differently in the title and retries misses of the old search", async () => {
    const aurus = newLabelEntry({ ...emptyLabel(), marke: "Metz", modell: "Metz Aurus 48FA 63 OLED", preis: "2695" }, null);
    const { env, store } = setup([aurus], "k");
    store.set("images", JSON.stringify({ [imageKey("Metz Metz Aurus 48FA 63 OLED")]: { bild: "", thumb: "", checkedAt: new Date().toISOString() } }));
    const f = brave("https://example.com/aurus.jpg", "Metz Aurus 48 FA63 OLED twin 122 cm");
    const res = await onTvsRequest({ env, request: new Request("https://x/api/tvs"), fetchImpl: f as unknown as typeof fetch });
    expect(((await res.json()) as { bild: string }[])[0].bild).toBe("https://example.com/aurus.jpg");
  });

  it("refuses writes", async () => {
    const { env } = setup([]);
    expect((await onTvsRequest({ env, request: new Request("https://x/api/tvs", { method: "POST" }) })).status).toBe(405);
  });
});
