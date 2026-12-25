import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const MAX_BYTES = 1_500_000;
const TTL_SECONDS = 20;

function authorized(req: IncomingMessage, expected: string): boolean {
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) return false;
  const actual = Buffer.from(header.slice(7));
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

async function readImage(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.from(chunk);
    size += part.length;
    if (size > MAX_BYTES) throw new Error('too_large');
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST', 'Cache-Control': 'no-store' }).end();
    return;
  }
  const ingestToken = process.env.RETZEF_LIVE_INGEST_TOKEN || '';
  const redisUrl = process.env.SERVER_KV_REST_API_URL || '';
  const redisToken = process.env.SERVER_KV_REST_API_TOKEN || '';
  if (!ingestToken || !redisUrl || !redisToken) {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: 'live_relay_not_configured' }));
    return;
  }
  if (!authorized(req, ingestToken)) {
    res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: 'unauthorized' }));
    return;
  }
  if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('image/jpeg')) {
    res.writeHead(415, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: 'jpeg_required' }));
    return;
  }
  try {
    const image = await readImage(req);
    if (image.length < 4 || image[0] !== 0xff || image[1] !== 0xd8) throw new Error('invalid_image');
    const value = JSON.stringify({ image: image.toString('base64'), capturedAt: new Date().toISOString() });
    const redisResponse = await fetch((redisUrl.endsWith('/') ? redisUrl.slice(0, -1) : redisUrl), {
      method: 'POST',
      headers: { Authorization: `Bearer ${redisToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(['SET', 'retzef:live:latest', value, 'EX', TTL_SECONDS])
    });
    if (!redisResponse.ok) throw new Error('redis_http_' + redisResponse.status);
    const result = await redisResponse.json() as { result?: string };
    if (result.result !== 'OK') throw new Error('redis_write_failed');
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ ok: true, expiresIn: TTL_SECONDS }));
  } catch (error) {
    const code = (error as Error).message || 'unknown_error';
    const tooLarge = code === 'too_large';
    const invalidImage = code === 'invalid_image';
    const status = tooLarge ? 413 : invalidImage ? 400 : 502;
    const safeCode = tooLarge ? 'image_too_large' : invalidImage ? 'invalid_image' : code.startsWith('redis_http_') ? code : 'relay_write_failed';
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: safeCode }));
  }
}
