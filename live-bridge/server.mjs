/**
 * Retzef Live Bridge — local-only OBS snapshot bridge.
 * Requires Node.js 22+ (global WebSocket).
 * Never expose this HTTP server to the public internet.
 */
import http from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const HOST = '127.0.0.1';
const PORT = Number(process.env.RETZEF_LIVE_PORT || 8787);
const OBS_URL = process.env.OBS_WEBSOCKET_URL || 'ws://127.0.0.1:4455';
const OBS_PASSWORD = process.env.OBS_WEBSOCKET_PASSWORD || '';
const TOKEN = process.env.RETZEF_LIVE_TOKEN || randomBytes(24).toString('hex');
const SOURCE = process.env.OBS_SOURCE_NAME || '';
const MAX_BODYLESS_REQUESTS = new Set(['/health', '/snapshot']);

let socket;
let nextId = 1;
const pending = new Map();
let connecting;

function digest(value) {
  return createHash('sha256').update(value).digest('base64');
}
function obsAuth(password, salt, challenge) {
  return digest(digest(password + salt) + challenge);
}
function sendObs(op, d) {
  if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error('obs_not_connected');
  socket.send(JSON.stringify({ op, d }));
}
function connectObs() {
  if (connecting) return connecting;
  connecting = new Promise((resolve, reject) => {
    const ws = new WebSocket(OBS_URL);
    const timeout = setTimeout(() => {
      ws.close();
      reject(new Error('obs_connection_timeout'));
    }, 7000);
    ws.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.op === 0) {
        const auth = message.d.authentication
          ? obsAuth(OBS_PASSWORD, message.d.authentication.salt, message.d.authentication.challenge)
          : undefined;
        ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, ...(auth ? { authentication: auth } : {}) } }));
      } else if (message.op === 2) {
        clearTimeout(timeout);
        socket = ws;
        ws.addEventListener('message', onObsMessage);
        ws.addEventListener('close', () => { socket = undefined; });
        resolve();
      } else if (message.op === 7) {
        const item = pending.get(message.d.requestId);
        if (item) {
          pending.delete(message.d.requestId);
          clearTimeout(item.timer);
          if (message.d.requestStatus?.result) item.resolve(message.d.responseData || {});
          else item.reject(new Error(message.d.requestStatus?.comment || 'obs_request_failed'));
        }
      }
    });
    ws.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error('obs_connection_failed'));
    }, { once: true });
  }).finally(() => { connecting = undefined; });
  return connecting;
}
function onObsMessage(event) {
  let message;
  try { message = JSON.parse(String(event.data)); } catch { return; }
  if (message.op !== 7) return;
  const item = pending.get(message.d.requestId);
  if (!item) return;
  pending.delete(message.d.requestId);
  clearTimeout(item.timer);
  if (message.d.requestStatus?.result) item.resolve(message.d.responseData || {});
  else item.reject(new Error(message.d.requestStatus?.comment || 'obs_request_failed'));
}
async function obsRequest(requestType, requestData = {}) {
  await connectObs();
  const requestId = String(nextId++);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error('obs_request_timeout'));
    }, 8000);
    pending.set(requestId, { resolve, reject, timer });
    sendObs(6, { requestType, requestId, requestData });
  });
}
function authorized(req) {
  const supplied = req.headers.authorization || '';
  const expected = `Bearer ${TOKEN}`;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
function reply(res, status, data, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers
  });
  res.end(JSON.stringify(data));
}
const server = http.createServer(async (req, res) => {
  if (!MAX_BODYLESS_REQUESTS.has(req.url) || req.method !== 'GET') {
    return reply(res, 404, { error: 'not_found' });
  }
  if (req.headers.origin) return reply(res, 403, { error: 'origin_not_allowed' });
  if (req.url === '/health') {
    return reply(res, 200, { service: 'retzef-live-bridge', host: HOST, port: PORT });
  }
  if (!authorized(req)) return reply(res, 401, { error: 'unauthorized' });
  try {
    if (!SOURCE) return reply(res, 400, { error: 'set_OBS_SOURCE_NAME' });
    const data = await obsRequest('GetSourceScreenshot', {
      sourceName: SOURCE,
      imageFormat: 'jpg',
      imageWidth: 1280,
      imageCompressionQuality: 65
    });
    return reply(res, 200, {
      capturedAt: new Date().toISOString(),
      imageData: data.imageData
    });
  } catch (error) {
    return reply(res, 503, { error: String(error?.message || 'capture_failed') });
  }
});
server.listen(PORT, HOST, () => {
  console.log(`Retzef Live Bridge listening at http://${HOST}:${PORT}`);
  console.log(`Local access token: ${TOKEN}`);
  console.log('Keep this token private. Stop sharing by closing this process.');
});
