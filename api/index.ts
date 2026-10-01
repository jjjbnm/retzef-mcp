import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleMcpNodeRequest } from '../src/server.js';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleMcpNodeRequest(req, res, { platformProxyTrusted: true });
}
