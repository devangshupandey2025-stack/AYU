import { Hono } from 'hono';
import type { Env } from '../env';
import { adminAuthorized, actorFrom } from '../auth';
import { audit } from '../db';

const app = new Hono<{ Bindings: Env }>();

/** Anatomical layers, matching the UI toggles and the `anatomy_assets.layer` check. */
const LAYERS = [
  'skin',
  'muscle',
  'skeleton',
  'organs',
  'arteries',
  'veins',
  'microvasculature',
] as const;

/**
 * Anatomy delivery.
 *
 * Anatomical reference data lives in R2 rather than D1: it is large, versioned and
 * bulk-read, so it benefits from CDN caching and must be consumable by the client
 * without a database round-trip. D1 holds only the registry, so provenance and
 * licence stay queryable.
 */
app.get('/', async (c) => {
  const current = c.env.ANATOMY_VERSION ?? null;

  const versions = await c.env.DB.prepare(
    `SELECT id, kind, licence, source, attribution, manifest_key, checksum, created_at
     FROM anatomy_versions ORDER BY created_at DESC`,
  ).all();

  return c.json({
    currentVersion: current,
    layers: LAYERS,
    versions: versions.results ?? [],
  });
});

app.get('/assets', async (c) => {
  const layer = c.req.query('layer');
  const version = c.req.query('version') ?? c.env.ANATOMY_VERSION ?? null;

  if (layer && !LAYERS.includes(layer as (typeof LAYERS)[number])) {
    return c.json({ error: `unknown layer '${layer}'`, allowed: LAYERS }, 400);
  }

  const statement = layer
    ? c.env.DB.prepare(
        `SELECT object_key, kind, label, layer, region, content_type, bytes, checksum
         FROM anatomy_assets WHERE anatomy_version_id = ?1 AND layer = ?2 ORDER BY label`,
      ).bind(version, layer)
    : c.env.DB.prepare(
        `SELECT object_key, kind, label, layer, region, content_type, bytes, checksum
         FROM anatomy_assets WHERE anatomy_version_id = ?1 ORDER BY layer, label`,
      ).bind(version);

  const assets = await statement.all();
  return c.json({ version, layer: layer ?? null, assets: assets.results ?? [] });
});

app.get('/assets/:key{.+}', async (c) => {
  const key = c.req.param('key');
  const object = await c.env.ANATOMY.get(key);
  if (!object) return c.json({ error: 'asset not found', key }, 404);

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  // Content-addressed by version, so it is safe to cache hard.
  headers.set('cache-control', 'public, max-age=31536000, immutable');

  return new Response(object.body, { headers });
});

/**
 * Register and upload an asset. Privileged: requires `Authorization: Bearer <ADMIN_TOKEN>`.
 * The registry row is written after the object so a failed upload cannot leave a
 * dangling reference.
 */
app.put('/assets/:key{.+}', async (c) => {
  if (!adminAuthorized(c.req.raw, c.env)) {
    c.executionCtx.waitUntil(
      audit(c.env, actorFrom(c.req.raw), 'anatomy:upload', c.req.param('key'), 'denied', 'bad admin token'),
    );
    return c.json({ error: 'unauthorized' }, 401);
  }

  const key = c.req.param('key');
  const contentType = c.req.header('content-type') ?? 'application/octet-stream';
  const layer = c.req.query('layer') ?? null;
  const label = c.req.query('label') ?? key;
  const region = c.req.query('region') ?? null;
  const version = c.req.query('version') ?? c.env.ANATOMY_VERSION ?? null;

  if (layer && !LAYERS.includes(layer as (typeof LAYERS)[number])) {
    return c.json({ error: `unknown layer '${layer}'`, allowed: LAYERS }, 400);
  }

  const body = await c.req.arrayBuffer();
  if (body.byteLength === 0) return c.json({ error: 'empty body' }, 400);

  await c.env.ANATOMY.put(key, body, { httpMetadata: { contentType } });

  await c.env.DB.prepare(
    `INSERT INTO anatomy_assets (
       anatomy_version_id, object_key, kind, label, layer, region,
       content_type, bytes, created_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
     ON CONFLICT (object_key) DO UPDATE SET
       label = excluded.label, layer = excluded.layer, region = excluded.region,
       content_type = excluded.content_type, bytes = excluded.bytes`,
  )
    .bind(
      version,
      key,
      key.endsWith('.glb') || key.endsWith('.gltf') ? 'model' : 'dataset',
      label,
      layer,
      region,
      contentType,
      body.byteLength,
      Date.now(),
    )
    .run();

  c.executionCtx.waitUntil(
    audit(c.env, actorFrom(c.req.raw), 'anatomy:upload', key, 'allowed', `${body.byteLength} bytes`),
  );

  return c.json({ ok: true, key, bytes: body.byteLength });
});

export default app;
export { LAYERS };
