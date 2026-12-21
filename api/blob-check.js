// TEMPORARY diagnostic for Gaper Bingo storage. Remove before merge.
import { get, head, put, del } from "@vercel/blob";
export default async function handler(req, res) {
  const out = {};
  const p = "bingo/check/" + Date.now() + ".json";
  const step = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = { error: e.constructor.name + ": " + e.message }; } };
  for (const access of ["private", "public"]) {
    await step(access + "_put1", async () => { const r = await put(p + access, "{\"n\":1}", { access, addRandomSuffix: false, allowOverwrite: false, contentType: "application/json" }); return { etag: r.etag, url: r.url }; });
  }
  const acc = out.private_put1 && !out.private_put1.error ? "private" : "public";
  const path = p + acc;
  out.access = acc;
  await step("get", async () => { const r = await get(path, { access: acc, useCache: false }); return { status: r && r.statusCode, etag: r && r.blob.etag, body: r && await new Response(r.stream).text() }; });
  await step("head", async () => { const r = await head(path); return { etag: r.etag }; });
  await step("put_ifmatch_get_etag", async () => { const r = await put(path, "{\"n\":2}", { access: acc, addRandomSuffix: false, allowOverwrite: true, ifMatch: out.get.etag, contentType: "application/json" }); return { etag: r.etag }; });
  await step("head2", async () => { const r = await head(path); return { etag: r.etag }; });
  await step("put_ifmatch_head_etag", async () => { const r = await put(path, "{\"n\":3}", { access: acc, addRandomSuffix: false, allowOverwrite: true, ifMatch: out.head2.etag, contentType: "application/json" }); return { etag: r.etag }; });
  await step("get2", async () => { const r = await get(path, { access: acc, useCache: false }); return { etag: r && r.blob.etag, body: r && await new Response(r.stream).text() }; });
  await step("del", async () => { await del([path]); return "ok"; });
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(out, null, 2));
}
