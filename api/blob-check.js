// TEMPORARY diagnostic for Gaper Bingo storage. Remove before merge.
import { get, put, del, head } from "@vercel/blob";
export default async function handler(req, res) {
  const q = new URL(req.url, "http://x").searchParams;
  const code = q.get("code") || "ZZZZ";
  const path = `bingo/games/${code}.json`;
  const out = { code };
  const step = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = { error: e.constructor.name + ": " + e.message }; } };
  if (q.get("step") === "create") {
    await step("create", async () => (await put(path, JSON.stringify({ n: 1, t: Date.now() }), { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: false, cacheControlMaxAge: 60 })).etag);
  } else if (q.get("step") === "update") {
    await step("get", async () => { const r = await get(path, { access: "private", useCache: false }); return { etag: r.blob.etag, body: await new Response(r.stream).text(), hdr: Object.fromEntries(r.headers) }; });
    await step("head", async () => (await head(path)).etag);
    await step("put", async () => (await put(path, JSON.stringify({ n: 2, t: Date.now() }), { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true, ifMatch: out.get.etag, cacheControlMaxAge: 60 })).etag);
    await step("get_after", async () => { const r = await get(path, { access: "private", useCache: false }); return { etag: r.blob.etag, body: await new Response(r.stream).text() }; });
  } else if (q.get("step") === "del") {
    await step("del", async () => { await del([path]); return "ok"; });
  }
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(out, null, 2));
}
