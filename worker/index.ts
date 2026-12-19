// Cloudflare Worker: serves the static export (out/), the label API and the public TV list for reisttv.ch.
// Deployed by `npx wrangler deploy` with wrangler.jsonc. Only /api/* reaches this code (run_worker_first),
// everything else is served straight from the static assets.
import { onImageRequest, onRequest, type Env as LabelsEnv } from "./labels";
import { onTvsRequest, type Env as TvsEnv } from "./tvs";

type Env = LabelsEnv & TvsEnv & { ASSETS: { fetch(request: Request): Promise<Response> } };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/api/labels") return onRequest({ request, env });
    if (path === "/api/tvs") return onTvsRequest({ request, env });
    if (path.startsWith("/api/img/")) return onImageRequest({ request, env });
    return env.ASSETS.fetch(request);
  },
};
