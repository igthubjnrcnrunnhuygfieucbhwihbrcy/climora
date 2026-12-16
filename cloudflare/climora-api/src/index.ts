/* Climora API Worker — twee functies voor ClimoraWeather:
 *  1. GET /warn?feed=<slug> — MeteoAlarm legacy-atom-feed proxyën mét
 *     CORS-header en 5 minuten Cache API. Vervangt de publieke
 *     allorigins.win-proxy (SPOF + extra partij die het IP ziet).
 *  2. GET /brain/snapshot + POST /brain/donate — collectief brein op KV,
 *     lopend gemiddelde per klimaatcel, opt-in, geen IP-opslag.
 */
const UPSTREAM = "https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-";
const FEED_RE = /^[a-z]{2,16}$/;
const CACHE_TTL = 300; // seconden

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS, ...extra },
  });
}

/* Cel-sleutel: "52.2_5.0" (lat/lon op 0,1°). Vangt rotzooi-input af. */
const CELL_RE = /^[+-]?\d{1,2}\.\d_[+-]?\d{1,3}\.\d$/;

/* Vormcontrole gewichten: klimaatnet [3,24,24,2] → W/B-afmetingen vast. */
function validWeights(body: any): boolean {
  if (!Array.isArray(body.W) || body.W.length !== 3) return false;
  const dims = [[24, 3], [24, 24], [2, 24]];
  if (!Array.isArray(body.B) || body.B.length !== 3) return false;
  const bDims = [24, 24, 2];
  for (let l = 0; l < 3; l++) {
    const [rows, cols] = dims[l];
    if (!Array.isArray(body.W[l]) || body.W[l].length !== rows) return false;
    for (const row of body.W[l]) {
      if (!Array.isArray(row) || row.length !== cols) return false;
      for (const v of row) if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 100) return false;
    }
    if (!Array.isArray(body.B[l]) || body.B[l].length !== bDims[l]) return false;
    for (const v of body.B[l]) if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 100) return false;
  }
  return true;
}

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url);

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    /* ── MeteoAlarm-proxy ── */
    if (req.method === "GET" && url.pathname === "/warn") {
      const feed = (url.searchParams.get("feed") || "").toLowerCase();
      if (!FEED_RE.test(feed)) return json({ error: "invalid feed" }, 400);
      const target = UPSTREAM + feed;
      const cache = caches.default;
      const cacheKey = new Request(target, { method: "GET" });
      let res = await cache.match(cacheKey);
      if (!res) {
        res = await fetch(target, { headers: { "user-agent": "ClimoraWeather/1.0" } });
        const ctype = res.headers.get("content-type") || "";
        if (res.ok && ctype.includes("xml")) {
          const copy = new Response(res.body, res);
          copy.headers.set("cache-control", `public, max-age=${CACHE_TTL}`);
          await cache.put(cacheKey, copy.clone());
        }
      }
      return new Response(res.body, {
        status: res.status,
        headers: { "content-type": res.headers.get("content-type") || "application/atom+xml", ...CORS },
      });
    }

    /* ── Collectief brein: snapshot ── */
    if (req.method === "GET" && url.pathname === "/brain/snapshot") {
      try {
        const cells: Record<string, any> = {};
        let cursor: string | undefined;
        /* KV-list limiet is 1000 per call: pagineer met de cursor. */
        do {
          const page = await env.BRAIN.list(cursor ? { cursor, limit: 1000 } : { limit: 1000 });
          await Promise.all(page.keys.map(async k => {
            const v = await env.BRAIN.get(k.name);
            if (v) { try { cells[k.name] = JSON.parse(v); } catch { /* negeer */ } }
          }));
          cursor = page.list_complete ? undefined : (page as any).cursor;
        } while (cursor);
        return json({ cells, updated: new Date().toISOString() },
          200, { "cache-control": "public, max-age=60" });
      } catch {
        return json({ cells: {}, updated: null });
      }
    }

    /* ── Collectief brein: doneren (opt-in aan clientzijde) ── */
    if (req.method === "POST" && url.pathname === "/brain/donate") {
      let body: any;
      try { body = await req.json(); } catch { return json({ error: "invalid json" }, 400); }
      const cell = String(body.cell || "");
      if (!CELL_RE.test(cell)) return json({ error: "invalid cell" }, 400);
      if (body.brainVersion !== "v11") return json({ error: "unsupported brainVersion" }, 400);
      const count = Number(body.count);
      const sessions = Number(body.sessions);
      if (!Number.isFinite(count) || count < 1 || count > 10000) return json({ error: "invalid count" }, 400);
      if (!Number.isFinite(sessions) || sessions < 1 || sessions > 100000) return json({ error: "invalid sessions" }, 400);
      if (!validWeights(body)) return json({ error: "invalid weights" }, 400);

      try {
        const key = `cell_${cell}_v11`;
        const curRaw = await env.BRAIN.get(key);
        const cur = curRaw ? JSON.parse(curRaw) : null;
        /* Server zijdt het lopend gemiddelde opnieuw op basis van de
           binnenkomende cell-gewichten en de bestaande donaties. */
        const merged = { W: [], B: [], count: 0, sessions: 0, brainVersion: "v11" };
        const curN = cur ? cur.count : 0;
        const newN = curN + 1;
        for (let l = 0; l < 3; l++) {
          merged.W.push(body.W[l].map((row: number[], i: number) => row.map((w, j) => (((cur?.W?.[l]?.[i]?.[j]) || 0) * curN + w) / newN)));
          merged.B.push(body.B[l].map((b: number, i: number) => (((cur?.B?.[l]?.[i]) || 0) * curN + b) / newN));
        }
        merged.count = newN;
        merged.sessions = (cur?.sessions || 0) + Math.min(50, sessions);
        await env.BRAIN.put(key, JSON.stringify(merged), { metadata: { at: Date.now() } });
        return json({ ok: true, cell, count: newN });
      } catch (e: any) {
        return json({ error: "storage failed" }, 503);
      }
    }

    return json({ error: "not found" }, 404);
  },
} satisfies ExportedHandler;
