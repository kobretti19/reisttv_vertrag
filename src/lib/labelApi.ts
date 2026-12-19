import { parseLabelEntries, type LabelEntry } from "./label";

// Client for the shared label archive (functions/api/labels.ts on Cloudflare Pages).

const PASSWORD_KEY = "reist-etiketten-passwort";

export function getPassword(): string | null {
  try {
    return localStorage.getItem(PASSWORD_KEY);
  } catch {
    return null;
  }
}

export function setPassword(pw: string | null): void {
  try {
    if (pw === null) localStorage.removeItem(PASSWORD_KEY);
    else localStorage.setItem(PASSWORD_KEY, pw);
  } catch {
    // Ignore: then the user has to log in again next time.
  }
}

/** "auth": wrong password. "offline": no connection, or no server (e.g. `npm run dev`). */
export class LabelApiError extends Error {
  constructor(readonly kind: "auth" | "offline" | "server") {
    super(kind);
  }
}

export type LabelOp =
  | { op: "save"; entry: LabelEntry }
  | { op: "delete"; id: string }
  | { op: "import"; entries: LabelEntry[] };

/** Without `op`: fetch the list. With `op`: apply it on the server and get the new list. */
export async function labelApi(password: string, op?: LabelOp): Promise<LabelEntry[]> {
  let res: Response;
  try {
    res = await fetch("/api/labels", {
      method: op ? "POST" : "GET",
      headers: { authorization: `Bearer ${password}`, ...(op ? { "content-type": "application/json" } : {}) },
      body: op ? JSON.stringify(op) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new LabelApiError("offline");
  }
  if (res.status === 401) throw new LabelApiError("auth");
  if (res.status === 404) throw new LabelApiError("offline");
  if (!res.ok) throw new LabelApiError("server");
  try {
    return parseLabelEntries(await res.json());
  } catch {
    throw new LabelApiError("server");
  }
}

/** Uploads a picture (data URL) to the server; resolves to its public https URL. */
export async function uploadImage(password: string, data: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch("/api/labels", {
      method: "POST",
      headers: { authorization: `Bearer ${password}`, "content-type": "application/json" },
      body: JSON.stringify({ op: "upload", data }),
      cache: "no-store",
    });
  } catch {
    throw new LabelApiError("offline");
  }
  if (res.status === 401) throw new LabelApiError("auth");
  if (res.status === 404) throw new LabelApiError("offline");
  if (!res.ok) throw new LabelApiError("server");
  const out = (await res.json().catch(() => null)) as { url?: unknown } | null;
  if (typeof out?.url !== "string") throw new LabelApiError("server");
  return out.url;
}

/** Shrinks a photo to at most `max` px on the long side and returns it as a JPEG data URL. */
export async function shrinkImage(file: File, max = 1000): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}
