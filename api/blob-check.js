// TEMPORARY diagnostic for Gaper Bingo storage. Remove before merge.
import game from "./game.js";
function call(body) {
  return new Promise((resolve) => {
    const req = { method: "POST", url: "/api/game", body };
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(t) { resolve({ status: this.statusCode, body: JSON.parse(t) }); } };
    game(req, res);
  });
}
export default async function handler(req, res) {
  const q = new URL(req.url, "http://x").searchParams;
  const out = {};
  if (q.get("step") === "create") {
    const r = await call({ action: "create", name: "Test" });
    out.create = { status: r.status, code: r.body.code, id: r.body.player && r.body.player.id, token: r.body.player && r.body.player.token, err: r.body.error };
  } else if (q.get("step") === "race") {
    const a = (await call({ action: "create", name: "A" })).body;
    const b = (await call({ action: "join", name: "B", code: a.code })).body;
    const ps = [];
    for (const i of [0, 1, 2, 3, 5, 6]) {
      ps.push(call({ action: "mark", code: a.code, id: a.player.id, token: a.player.token, index: i, on: true }));
      ps.push(call({ action: "mark", code: a.code, id: b.player.id, token: b.player.token, index: i + 13, on: true }));
    }
    const rs = await Promise.all(ps);
    out.statuses = rs.map((r) => r.status);
    out.code = a.code;
  } else {
    const base = { code: q.get("code"), id: q.get("id"), token: q.get("token") };
    out.join = (await call({ action: "join", name: "Test2", code: base.code })).status;
    for (const i of [0, 1, 2]) {
      const r = await call({ action: "mark", ...base, index: i, on: true });
      out["mark" + i] = { status: r.status, err: r.body.error, marked: r.body.marked && r.body.marked.filter(Boolean).length };
    }
  }
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(out, null, 2));
}
