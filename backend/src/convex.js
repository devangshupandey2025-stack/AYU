// Convex access for the backend.
//
// Two different Convex domains:
//   *.convex.cloud -> API/realtime (queries, mutations, websockets)
//   *.convex.site  -> HTTP actions (the routes in convex/http.ts)
//
// Writes go through the secret-protected HTTP actions on the site domain.
// Reads use the HTTP query API on the cloud domain.

const CONVEX_URL = process.env.CONVEX_URL; // https://<deployment>.convex.cloud
const CONVEX_SITE_URL = process.env.CONVEX_SITE_URL; // https://<deployment>.convex.site
const INGEST_SECRET = process.env.INGEST_SECRET;

const missing = [
  !CONVEX_URL && "CONVEX_URL",
  !CONVEX_SITE_URL && "CONVEX_SITE_URL",
  !INGEST_SECRET && "INGEST_SECRET",
].filter(Boolean);
if (missing.length) {
  throw new Error(`Missing env vars: ${missing.join(", ")}. Copy .env.example to .env.`);
}

const apiBase = CONVEX_URL.replace(/\/+$/, "");
const siteBase = CONVEX_SITE_URL.replace(/\/+$/, "");

async function fetchWithRetry(url, options, retries = 3, delay = 500) {
  let attempt = 0;
  while (attempt < retries) {
    try {
      const res = await fetch(url, options);
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
        return res;
      }
    } catch (err) {
      if (attempt === retries - 1) throw err;
    }
    attempt++;
    await new Promise((r) => setTimeout(r, delay * Math.pow(2, attempt - 1)));
  }
  return fetch(url, options);
}

export async function ingest(path, payload) {
  const res = await fetchWithRetry(`${siteBase}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-device-secret": INGEST_SECRET,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${path} -> HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  return res.json();
}

export async function runQuery(path, args = {}) {
  const res = await fetchWithRetry(`${apiBase}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path, args, format: "json" }),
  });

  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.status === "error") {
    throw new Error(`query ${path} failed: ${body?.errorMessage ?? `HTTP ${res.status}`}`);
  }
  return body.value;
}
