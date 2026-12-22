// Gaper Bingo feedback: "Bad square" flags and "Suggest a square" ideas.
//
// POST /api/feedback  {type: "flag" | "suggest", text, id}
//   Stores one tiny blob per event in Vercel Blob. The event's text is in the
//   blob's path, so the list view needs one list call and no reads.
//   Limits: text 80 chars, per-IP hourly caps, flags must match a real square.
// GET /api/feedback
//   Kit's list: flag counts and suggestions. Answers only on *.vercel.app
//   addresses, which Vercel's login protection covers. Public domains get 404.
import { put, list } from "@vercel/blob";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MAX_LEN = 80;
const CAPS = { flag: 500, suggest: 200 };   // per IP per hour (a whole shop can share one Wi-Fi)
const ROOT = "bingo/feedback/";
const MEMORY = Boolean(process.env.GGW_MEMORY_STORE);
const mem = [];                            // local testing only

let squares = null;
function knownSquares() {
  if (!squares) {
    const src = readFileSync(fileURLToPath(new URL("../bingo/squares.js", import.meta.url)), "utf8");
    squares = new Set(JSON.parse(src.slice(src.indexOf("["), src.lastIndexOf("]") + 1)));
  }
  return squares;
}

const clean = (s) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
const b64 = (s) => Buffer.from(s, "utf8").toString("base64url");
const unb64 = (s) => Buffer.from(s, "base64url").toString("utf8");
const hourKey = () => new Date().toISOString().slice(0, 13).replace(/[-T]/g, "");
function ipHash(req) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
  return createHash("sha256").update(ip + "|" + (process.env.BLOB_READ_WRITE_TOKEN || "local")).digest("hex").slice(0, 16);
}

async function listAll(prefix) {
  if (MEMORY) return mem.filter((p) => p.startsWith(prefix)).map((pathname) => ({ pathname }));
  const out = [];
  let cursor;
  do {
    const r = await list({ prefix, cursor, limit: 1000 });
    out.push(...r.blobs);
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  return out;
}

async function save(pathname) {
  if (MEMORY) { mem.push(pathname); return; }
  await put(pathname, "{}", { access: "private", contentType: "application/json", addRandomSuffix: false });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function report(res) {
  const blobs = await listAll(ROOT);
  const flags = new Map();
  const ideas = [];
  for (const b of blobs) {
    // bingo/feedback/<type>/<hour>/<iphash>/<event id>.<b64 text>
    const parts = b.pathname.slice(ROOT.length).split("/");
    if (parts.length !== 4) continue;
    const [type, hour] = parts;
    const dot = parts[3].indexOf(".");
    let text;
    try { text = unb64(parts[3].slice(dot + 1)); } catch { continue; }
    if (type === "flag") flags.set(text, (flags.get(text) || 0) + 1);
    if (type === "suggest") ideas.push({ text, hour });
  }
  const flagRows = [...flags].sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `<tr><td>${n}</td><td>${esc(t)}</td></tr>`).join("") || `<tr><td colspan="2">No flags yet.</td></tr>`;
  ideas.sort((a, b) => (a.hour < b.hour ? 1 : -1));
  const ideaRows = ideas.map((i) => `<tr><td>${esc(i.hour.slice(0, 4) + "-" + i.hour.slice(4, 6) + "-" + i.hour.slice(6, 8))}</td><td>${esc(i.text)}</td></tr>`).join("")
    || `<tr><td colspan="2">No suggestions yet.</td></tr>`;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  res.status(200).send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Gaper Bingo feedback</title>
<style>body{font:16px/1.4 system-ui,sans-serif;margin:16px;max-width:720px}table{border-collapse:collapse;width:100%;margin-bottom:24px}td{border-bottom:1px solid #ccc;padding:6px 8px;vertical-align:top}td:first-child{white-space:nowrap;font-weight:700}</style></head><body>
<h1>Gaper Bingo feedback</h1><h2>Bad square flags</h2><table>${flagRows}</table><h2>Suggested squares</h2><table>${ideaRows}</table></body></html>`);
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
      if (!/\.vercel\.app$/i.test(host) && !(MEMORY && /^localhost(:\d+)?$/.test(host))) return res.status(404).send("Not found");
      return await report(res);
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });

    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
    if (!body || typeof body !== "object") return res.status(400).json({ error: "Bad request." });
    const type = body.type;
    if (type !== "flag" && type !== "suggest") return res.status(400).json({ error: "Bad request." });
    const text = clean(body.text);
    if (!text || text.length > MAX_LEN) return res.status(400).json({ error: `Keep it to ${MAX_LEN} characters.` });
    if (type === "flag" && !knownSquares().has(text)) return res.status(400).json({ error: "Not a current square." });
    // The phone's own id for this event, so a resend after a dropped reply isn't counted twice.
    const id = /^[a-z0-9]{8,24}$/.test(String(body.id || "")) ? body.id : randomBytes(8).toString("hex");

    const hour = hourKey();
    const who = ipHash(req);
    const mine = await listAll(`${ROOT}${type}/${hour}/${who}/`);
    if (mine.some((b) => b.pathname.split("/").pop().startsWith(id + "."))) return res.status(200).json({ ok: true });
    if (mine.length >= CAPS[type]) return res.status(429).json({ error: "Too many. Try again later." });

    await save(`${ROOT}${type}/${hour}/${who}/${id}.${b64(text)}`);
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error("feedback error", e);
    return res.status(500).json({ error: "Something went wrong." });
  }
}
