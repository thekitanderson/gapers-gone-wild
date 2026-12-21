// Game storage: one JSON blob per game in Vercel Blob.
// Writes use the blob's ETag (ifMatch), so two players marking at the same
// moment can't overwrite each other; the loser re-reads and retries.
// Reads skip the CDN cache so everyone sees the latest state.
// Set GGW_MEMORY_STORE=1 to test locally without Blob (single process only).
import { get, put, BlobPreconditionFailedError } from "@vercel/blob";

const MEMORY = Boolean(process.env.GGW_MEMORY_STORE);
export const storeReady = MEMORY || Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

const path = (code) => `bingo/games/${code}.json`;
export class Conflict extends Error {}

// The store is private or public; that's fixed when it's created. Try private
// first and switch to public if the store says so.
let access = process.env.GGW_BLOB_ACCESS || null;

async function withAccess(fn) {
  if (access) return fn(access);
  try {
    const r = await fn("private");
    access = "private";
    return r;
  } catch (e) {
    if (/access|public/i.test(String(e && e.message)) && !(e instanceof BlobPreconditionFailedError)) {
      const r = await fn("public");
      access = "public";
      return r;
    }
    throw e;
  }
}

// -> { game, etag } or null
export async function loadGame(code) {
  if (MEMORY) {
    const m = mem.get(code);
    return m ? { game: JSON.parse(m.body), etag: m.etag } : null;
  }
  return withAccess(async (acc) => {
    // Ask for the uncompressed file: a compressed response carries a weak
    // ETag (W/"...") that conditional writes reject.
    const headers = { "Accept-Encoding": "identity" };
    const r = await get(path(code), acc === "private"
      ? { access: acc, useCache: false, headers }
      : { access: acc, headers: { ...headers, "Cache-Control": "no-cache" } });
    if (!r || r.statusCode !== 200) return null;
    const text = await new Response(r.stream).text();
    return { game: JSON.parse(text), etag: r.blob.etag.replace(/^W\//, "") };
  });
}

// etag null = create (fails if the game exists). Throws Conflict on a lost race.
export async function saveGame(code, game, etag) {
  const body = JSON.stringify(game);
  if (MEMORY) {
    const cur = mem.get(code);
    if (etag === null ? cur : !cur || cur.etag !== etag) throw new Conflict();
    mem.set(code, { body, etag: String(++memTag) });
    return;
  }
  try {
    await withAccess((acc) =>
      put(path(code), body, {
        access: acc,
        contentType: "application/json",
        addRandomSuffix: false,
        allowOverwrite: etag !== null,
        ...(etag ? { ifMatch: etag } : {}),
        cacheControlMaxAge: 60,
      })
    );
  } catch (e) {
    console.error("saveGame put failed:", e && e.constructor && e.constructor.name, e && e.message, "etag", etag);
    if (e instanceof BlobPreconditionFailedError || /already exists|precondition/i.test(String(e && e.message))) throw new Conflict();
    throw e;
  }
}

// Read, change, write; retry if someone else wrote in between.
export async function updateGame(code, change) {
  for (let i = 0; i < 6; i++) {
    const cur = await loadGame(code);
    if (!cur) return null;
    const result = change(cur.game);
    if (result === undefined) return { game: cur.game };
    try {
      await saveGame(code, cur.game, cur.etag);
      return { game: cur.game, result };
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 150));
    }
  }
  throw new Error("Too many players writing at once. Try again.");
}

const mem = new Map();
let memTag = 0;
