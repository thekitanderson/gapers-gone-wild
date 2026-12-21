import { randomBytes, randomInt } from "node:crypto";
import { SQUARES } from "../lib/squares.js";
import { loadGame, saveGame, updateGame, storeReady, Conflict } from "../lib/store.js";

const MAX_PLAYERS = 30;
const FEED_LEN = 40;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O

const LINES = [];
for (let i = 0; i < 5; i++) {
  LINES.push([0, 1, 2, 3, 4].map((c) => i * 5 + c));
  LINES.push([0, 1, 2, 3, 4].map((r) => r * 5 + i));
}
LINES.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);
const lines = (marked) => LINES.filter((l) => l.every((i) => marked[i])).length;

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

const cleanName = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 20);
const cleanCode = (s) => String(s || "").toUpperCase().trim();
const validCode = (c) => /^[A-Z]{4}$/.test(c);

function addFeed(game, item) {
  game.feed.unshift({ t: Date.now(), ...item });
  game.feed.length = Math.min(game.feed.length, FEED_LEN);
}

function newPlayer(game, name) {
  const p = {
    id: randomBytes(6).toString("hex"),
    token: randomBytes(16).toString("hex"),
    name,
    cells: dealCard(),
    joinedAt: Date.now(),
    bingoAt: null,
  };
  p.marked = p.cells.map((_, i) => i === 12);
  game.players[p.id] = p;
  addFeed(game, { name, text: "joined" });
  return p;
}

// What everyone may see. Tokens and other players' cards stay on the server.
function publicView(code, game) {
  return {
    code,
    winner: game.winner,
    players: Object.values(game.players)
      .map((p) => ({ id: p.id, name: p.name, marks: p.marked.filter(Boolean).length - 1, lines: lines(p.marked) }))
      .sort((a, b) => b.lines - a.lines || b.marks - a.marks || a.name.localeCompare(b.name)),
    feed: game.feed,
  };
}

const mine = (p) => ({ id: p.id, token: p.token, name: p.name, cells: p.cells, marked: p.marked });
const authed = (game, id, token) => {
  const p = game.players[id];
  return p && p.token === token ? p : null;
};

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
      const code = cleanCode(new URL(req.url, "http://x").searchParams.get("code"));
      const cur = validCode(code) ? await loadGame(code) : null;
      return cur ? send(res, 200, publicView(code, cur.game)) : send(res, 404, { error: "No game found. Ask for a new invite link." });
    }
    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });

    const body = await readBody(req);
    const code = cleanCode(body.code);

    switch (body.action) {
      case "create": {
        const name = cleanName(body.name);
        if (!name) return send(res, 400, { error: "Enter a name." });
        for (let tries = 0; tries < 8; tries++) {
          const c = Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("");
          const game = { createdAt: Date.now(), winner: null, players: {}, feed: [] };
          const p = newPlayer(game, name);
          try {
            await saveGame(c, game, null);
            return send(res, 200, { code: c, player: mine(p) });
          } catch (e) {
            if (!(e instanceof Conflict)) throw e;
          }
        }
        return send(res, 500, { error: "Couldn't make a game code. Try again." });
      }

      case "join": {
        const name = cleanName(body.name);
        if (!name) return send(res, 400, { error: "Enter a name." });
        if (!validCode(code)) return send(res, 400, { error: "That invite link is broken. Ask for a new one." });
        const out = await updateGame(code, (game) =>
          Object.keys(game.players).length >= MAX_PLAYERS ? { full: true } : { p: newPlayer(game, name) }
        );
        if (!out) return send(res, 404, { error: "No game found. Ask for a new invite link." });
        if (out.result.full) return send(res, 409, { error: "That game is full." });
        return send(res, 200, { code, player: mine(out.result.p) });
      }

      case "me": {
        const cur = validCode(code) ? await loadGame(code) : null;
        const p = cur && authed(cur.game, body.id, body.token);
        return p ? send(res, 200, { code, player: mine(p) }) : send(res, 404, { error: "Not in this game." });
      }

      case "mark": {
        const i = Number(body.index);
        // `on` is the state the player wants, so a retried request can't flip it back.
        const on = body.on !== false;
        if (!Number.isInteger(i) || i < 0 || i > 24 || i === 12) return send(res, 400, { error: "Bad square." });
        if (!validCode(code)) return send(res, 404, { error: "No game found. Ask for a new invite link." });
        let denied = false;
        const out = await updateGame(code, (game) => {
          const p = authed(game, body.id, body.token);
          if (!p) { denied = true; return undefined; }
          if (p.marked[i] === on) return undefined;    // nothing to write
          const before = lines(p.marked);
          p.marked[i] = on;
          if (on) addFeed(game, { name: p.name, text: p.cells[i] });
          if (lines(p.marked) > before) {
            addFeed(game, { name: p.name, text: "BINGO", bingo: true });
            if (!p.bingoAt) p.bingoAt = Date.now();
            if (!game.winner) game.winner = { id: p.id, name: p.name, at: Date.now() };
          }
          return p;
        });
        if (!out || denied) return send(res, 404, { error: "Not in this game." });
        const p = out.game.players[body.id];
        return send(res, 200, { marked: p.marked, game: publicView(code, out.game) });
      }
    }
    return send(res, 400, { error: "Unknown action." });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: e.message && /Too many/.test(e.message) ? e.message : "Server error. Try again." });
  }
}
