import { randomBytes, randomInt } from "node:crypto";
import { SQUARES } from "../lib/squares.js";
import { redis, storeReady } from "../lib/store.js";

const TTL = 60 * 60 * 48;          // games expire 48 hours after last activity
const MAX_PLAYERS = 30;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O

const LINES = [];
for (let i = 0; i < 5; i++) {
  LINES.push([0, 1, 2, 3, 4].map((c) => i * 5 + c));
  LINES.push([0, 1, 2, 3, 4].map((r) => r * 5 + i));
}
LINES.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);

const k = (code) => ({ meta: `ggw:g:${code}`, players: `ggw:g:${code}:p`, feed: `ggw:g:${code}:f` });

function dealCard() {
  const pool = SQUARES.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const cells = pool.slice(0, 24);
  cells.splice(12, 0, "FREE");
  return cells;
}

const lines = (marked) => LINES.filter((l) => l.every((i) => marked[i])).length;

function cleanName(s) {
  return String(s || "").replace(/\s+/g, " ").trim().slice(0, 20);
}

async function touch(code) {
  const { meta, players, feed } = k(code);
  return [["EXPIRE", meta, TTL], ["EXPIRE", players, TTL], ["EXPIRE", feed, TTL]];
}

async function newPlayer(code, name) {
  const id = randomBytes(6).toString("hex");
  const token = randomBytes(16).toString("hex");
  const cells = dealCard();
  const marked = cells.map((_, i) => i === 12);
  const p = { id, token, name, cells, marked, joinedAt: Date.now(), bingoAt: null };
  const { players, feed } = k(code);
  await redis([
    ["HSET", players, id, JSON.stringify(p)],
    ["LPUSH", feed, JSON.stringify({ t: Date.now(), name, text: "joined" })],
    ["LTRIM", feed, 0, 49],
    ...(await touch(code)),
  ]);
  return p;
}

async function readGame(code) {
  const { meta, players, feed } = k(code);
  const [m, all, f] = await redis([
    ["HGETALL", meta],
    ["HGETALL", players],
    ["LRANGE", feed, 0, 29],
  ]);
  if (!m || m.length === 0) return null;
  const metaObj = {};
  for (let i = 0; i < m.length; i += 2) metaObj[m[i]] = m[i + 1];
  const list = [];
  for (let i = 0; i < (all || []).length; i += 2) list.push(JSON.parse(all[i + 1]));
  return {
    code,
    winner: metaObj.winner ? JSON.parse(metaObj.winner) : null,
    players: list
      .map((p) => ({
        id: p.id,
        name: p.name,
        marks: p.marked.filter(Boolean).length - 1,
        lines: lines(p.marked),
        bingoAt: p.bingoAt,
      }))
      .sort((a, b) => b.lines - a.lines || b.marks - a.marks || a.name.localeCompare(b.name)),
    feed: (f || []).map((x) => JSON.parse(x)),
  };
}

async function getPlayer(code, id, token) {
  const raw = await redis([["HGET", k(code).players, id]]);
  if (!raw[0]) return null;
  const p = JSON.parse(raw[0]);
  return p.token === token ? p : null;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let data = "";
  for await (const chunk of req) data += chunk;
  try { return JSON.parse(data || "{}"); } catch { return {}; }
}

export default async function handler(req, res) {
  if (!storeReady) return send(res, 503, { error: "Game storage isn't connected yet." });
  try {
    if (req.method === "GET") {
      const url = new URL(req.url, "http://x");
      const code = String(url.searchParams.get("code") || "").toUpperCase();
      const game = /^[A-Z]{4}$/.test(code) ? await readGame(code) : null;
      return game ? send(res, 200, game) : send(res, 404, { error: "No game with that code." });
    }
    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });

    const body = await readBody(req);
    const action = body.action;

    if (action === "create" || action === "join") {
      const name = cleanName(body.name);
      if (!name) return send(res, 400, { error: "Enter a name." });
      let code;
      if (action === "create") {
        for (let tries = 0; tries < 10 && !code; tries++) {
          const c = Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("");
          const [ok] = await redis([["HSETNX", k(c).meta, "createdAt", String(Date.now())]]);
          if (ok === 1) code = c;
        }
        if (!code) return send(res, 500, { error: "Couldn't make a game code. Try again." });
      } else {
        code = String(body.code || "").toUpperCase().trim();
        const [exists, count] = await redis([["EXISTS", k(code).meta], ["HLEN", k(code).players]]);
        if (!exists) return send(res, 404, { error: "No game with that code." });
        if (count >= MAX_PLAYERS) return send(res, 409, { error: "That game is full." });
      }
      const p = await newPlayer(code, name);
      return send(res, 200, { code, player: { id: p.id, token: p.token, name: p.name, cells: p.cells, marked: p.marked } });
    }

    if (action === "me") {
      const code = String(body.code || "").toUpperCase();
      const p = await getPlayer(code, body.id, body.token);
      if (!p) return send(res, 404, { error: "Not in this game." });
      return send(res, 200, { code, player: { id: p.id, token: p.token, name: p.name, cells: p.cells, marked: p.marked } });
    }

    if (action === "mark") {
      const code = String(body.code || "").toUpperCase();
      const i = Number(body.index);
      if (!Number.isInteger(i) || i < 0 || i > 24 || i === 12) return send(res, 400, { error: "Bad square." });
      const p = await getPlayer(code, body.id, body.token);
      if (!p) return send(res, 404, { error: "Not in this game." });

      const before = lines(p.marked);
      p.marked[i] = !p.marked[i];
      const after = lines(p.marked);
      const cmds = [["HSET", k(code).players, p.id, null]];
      const feedItems = [];
      if (p.marked[i]) feedItems.push({ t: Date.now(), name: p.name, text: p.cells[i] });
      let claimWin = false;
      if (after > before) {
        if (!p.bingoAt) p.bingoAt = Date.now();
        feedItems.push({ t: Date.now(), name: p.name, text: "BINGO", bingo: true });
        claimWin = true;
      }
      cmds[0][3] = JSON.stringify(p);
      for (const f of feedItems) cmds.push(["LPUSH", k(code).feed, JSON.stringify(f)]);
      cmds.push(["LTRIM", k(code).feed, 0, 49]);
      if (claimWin) cmds.push(["HSETNX", k(code).meta, "winner", JSON.stringify({ id: p.id, name: p.name, at: Date.now() })]);
      cmds.push(...(await touch(code)));
      await redis(cmds);
      return send(res, 200, { marked: p.marked, game: await readGame(code) });
    }

    return send(res, 400, { error: "Unknown action." });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: "Server error. Try again." });
  }
}
