import assert from 'node:assert/strict';
import test from 'node:test';
import { handleMcpWebRequest } from '../src/server.js';
import { createUserToken, type UserClaims } from '../src/security.js';

const issuer = 'https://retzef-login-bridge.vercel.app';
const audience = 'https://retzef-mcp.vercel.app/mcp';
const secret = 'oauth-test-secret';
const baseUrl = 'https://retzef-mcp.vercel.app';

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`${baseUrl}${path}`, init);
}

function claims(overrides: Partial<UserClaims> = {}): UserClaims {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: issuer,
    aud: audience,
    sub: 'test-user',
    username: 'test-user',
    site: 'root',
    scope: 'retzef:user:read',
    iat: now,
    exp: now + 300,
    jti: 'oauth-test-jti',
    ...overrides,
  };
}

async function callMcp(token?: string): Promise<Response> {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (token) headers.set('authorization', `Bearer ${token}`);
  return handleMcpWebRequest(request('/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'oauth-test', version: '1.0.0' } },
    }),
  }), { allowInsecureLocal: true, userSecret: secret, oauthIssuer: issuer, mcpAudience: audience });
}

test('protected resource metadata advertises the Login Bridge and MCP resource', async () => {
  const response = await handleMcpWebRequest(request('/.well-known/oauth-protected-resource', { method: 'GET' }), {
    allowInsecureLocal: true,
    oauthIssuer: issuer,
    mcpAudience: audience,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    resource: audience,
    authorization_servers: [issuer],
    scopes_supported: ['retzef:user:read'],
  });
});

test('unauthenticated MCP requests receive a standards-compatible 401 challenge', async () => {
  const response = await callMcp();
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('www-authenticate'), `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource", scope="retzef:user:read"`);
});

test('valid Login Bridge HMAC access token is accepted past the auth gate', async () => {
  const response = await callMcp(createUserToken(claims(), secret));
  assert.notEqual(response.status, 401);
});

test('invalid signature, wrong audience, expired token, and missing scope are rejected', async () => {
  const invalidSignature = await callMcp('not-a-valid-token');
  assert.equal(invalidSignature.status, 401);

  const wrongAudience = await callMcp(createUserToken(claims({ aud: 'https://wrong.example/mcp' }), secret));
  assert.equal(wrongAudience.status, 401);

  const wrongIssuer = await callMcp(createUserToken(claims({ iss: 'https://wrong.example' }), secret));
  assert.equal(wrongIssuer.status, 401);

  const expired = await callMcp(createUserToken(claims({ exp: Math.floor(Date.now() / 1000) - 1 }), secret));
  assert.equal(expired.status, 401);

  const missingScope = await callMcp(createUserToken(claims({ scope: undefined }), secret));
  assert.equal(missingScope.status, 401);
});
