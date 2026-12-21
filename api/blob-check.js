// TEMPORARY diagnostic for Gaper Bingo storage. Remove before merge.
import { get, put, del } from "@vercel/blob";
import { loadGame, saveGame, updateGame } from "../lib/store.js";
export default async function handler(req, res) {
  const out = {};
  const step = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = { error: e.constructor.name + ": " + e.message }; } };
  const code = "ZZ" + String(Date.now()).slice(-2).replace(/\d/g, (d) => "ABCDEFGHJK"[d]);
  const path = `bingo/games/${code}.json`;
  await step("create", async () => { await saveGame(code, { n: 1 }, null); return "ok"; });
  await step("load", async () => loadGame(code));
  await step("raw_put_same_opts", async () => {
    const r = await put(path, JSON.stringify({ n: 2 }), { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true, ifMatch: out.load.etag, cacheControlMaxAge: 60 });
    return r.etag;
  });
  await step("load2", async () => loadGame(code));
  await step("update", async () => updateGame(code, (g) => { g.n = 9; return "changed"; }));
  await step("load3", async () => loadGame(code));
  await step("del", async () => { await del([path]); return "ok"; });
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(out, null, 2));
}
