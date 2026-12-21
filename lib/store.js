// Redis over HTTP (Upstash REST API). Vercel's Upstash Redis integration sets
// KV_REST_API_URL / KV_REST_API_TOKEN; Upstash's own setup uses UPSTASH_*.
// Set GGW_MEMORY_STORE=1 for local testing without Redis (single process only).

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const storeReady = Boolean((URL_ && TOKEN) || process.env.GGW_MEMORY_STORE);

// Run several Redis commands in one request. Returns an array of results.
export async function redis(commands) {
  if (URL_ && TOKEN) {
    const res = await fetch(URL_.replace(/\/$/, "") + "/pipeline", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(commands),
    });
    if (!res.ok) throw new Error(`redis ${res.status}`);
    const out = await res.json();
    return out.map((r) => {
      if (r.error) throw new Error(r.error);
      return r.result;
    });
  }
  if (process.env.GGW_MEMORY_STORE) return commands.map(memory);
  throw new Error("no store");
}

// Minimal in-memory stand-in for the commands this app uses.
const mem = new Map();
function memory([cmd, key, ...a]) {
  cmd = cmd.toUpperCase();
  const h = () => mem.get(key) || (mem.set(key, new Map()), mem.get(key));
  const l = () => mem.get(key) || (mem.set(key, []), mem.get(key));
  switch (cmd) {
    case "EXISTS": return mem.has(key) ? 1 : 0;
    case "EXPIRE": return 1;
    case "HSET": { const m = h(); for (let i = 0; i < a.length; i += 2) m.set(a[i], a[i + 1]); return 1; }
    case "HSETNX": { const m = h(); if (m.has(a[0])) return 0; m.set(a[0], a[1]); return 1; }
    case "HGET": return mem.has(key) ? (mem.get(key).get(a[0]) ?? null) : null;
    case "HGETALL": { const m = mem.get(key); return m ? [...m].flat() : []; }
    case "HLEN": return mem.has(key) ? mem.get(key).size : 0;
    case "LPUSH": { const x = l(); x.unshift(...a.reverse()); return x.length; }
    case "LTRIM": { const x = l(); mem.set(key, x.slice(+a[0], +a[1] + 1)); return "OK"; }
    case "LRANGE": { const x = mem.get(key) || []; return x.slice(+a[0], +a[1] === -1 ? undefined : +a[1] + 1); }
    default: throw new Error("memory store: " + cmd);
  }
}
