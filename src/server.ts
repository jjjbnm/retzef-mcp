import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { MCP_AUTH_SECRET, MCP_AUDIENCE, OAUTH_ISSUER } from './config.js';
import { RateLimiter, userClaimsFromRequest, verifyMcpBearer } from './security.js';
import { registerTools } from './tools.js';
import { clientIp, hostAllowed, requestProto } from './proxy.js';

export function buildMcpServer(req: IncomingMessage, userSecret = process.env.RETZEF_USER_TOKEN_SECRET || '', oauth = { issuer: OAUTH_ISSUER, audience: MCP_AUDIENCE }): McpServer { const server=new McpServer({name:'retzef-mcp',version:'0.1.0'}); registerTools(server,{request:req,userSecret,oauthIssuer:oauth.issuer,mcpAudience:oauth.audience}); return server; }
function listEnv(name:string):string[]{return (process.env[name]||'').split(',').map(x=>x.trim().replace(/^::ffff:/,'')).filter(Boolean);}
function routePath(url:string):string{const u=new URL(url);return u.searchParams.get('__route')||u.pathname;}
function safeErrorCode(error: unknown): string { const message=String((error as Error)?.message||'mcp_request_failed'); return /^(authentication_|invalid_|unsafe_|upstream_|rate_|request_|mcp_)/.test(message)?message:'mcp_request_failed'; }
function json(status:number,body:unknown,headers:Record<string,string>={}):Response{return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers}});}
function facade(request:Request,platformProxyTrusted:boolean):IncomingMessage { const headers:Record<string,string>={}; request.headers.forEach((v,k)=>{headers[k.toLowerCase()]=v;}); return {headers,method:request.method,url:new URL(request.url).pathname+new URL(request.url).search,socket:{remoteAddress:platformProxyTrusted?'__vercel_platform__':'serverless',encrypted:!platformProxyTrusted&&new URL(request.url).protocol==='https:'}} as unknown as IncomingMessage; }
export type McpHandlerOptions={authSecret?:string;userSecret?:string;oauthIssuer?:string;mcpAudience?:string;allowInsecureLocal?:boolean;platformProxyTrusted?:boolean};

export async function handleMcpWebRequest(request:Request,options:McpHandlerOptions={}):Promise<Response>{
  const authSecret=options.authSecret??MCP_AUTH_SECRET; const userSecret=options.userSecret??process.env.RETZEF_USER_TOKEN_SECRET??''; const oauthIssuer=options.oauthIssuer??OAUTH_ISSUER; const mcpAudience=options.mcpAudience??MCP_AUDIENCE; const allowInsecureLocal=options.allowInsecureLocal===true;
  if(allowInsecureLocal&&process.env.NODE_ENV==='production')return json(500,{error:'insecure_local_forbidden_in_production'});
  const req=facade(request,options.platformProxyTrusted===true); const trustedIps=listEnv('RETZEF_TRUSTED_PROXY_IPS'); if(options.platformProxyTrusted)trustedIps.push('__vercel_platform__'); const expectedHost=(process.env.RETZEF_EXPECTED_HOST||(mcpAudience?new URL(mcpAudience).host:'')).toLowerCase();
  const requestIsHttps=options.platformProxyTrusted?new URL(request.url).protocol==='https:':requestProto(req,trustedIps)==='https';
  if(!allowInsecureLocal&&(!requestIsHttps||!hostAllowed(req,expectedHost||new URL(request.url).host,trustedIps)))return json(426,{error:'https_required'},{Upgrade:'TLS'});
  const path=routePath(request.url);
  if(path==='/.well-known/oauth-protected-resource'&&request.method==='GET')return json(200,{resource:mcpAudience,authorization_servers:oauthIssuer?[oauthIssuer]:[],scopes_supported:['retzef:user:read']});
  if(path!=='/mcp')return json(404,{error:'not_found'});
  if(request.method==='GET'&&request.headers.get('accept')?.includes('text/event-stream'))return json(405,{error:'stateless_streamable_http_only'});
  if(!['POST','GET','DELETE'].includes(request.method))return json(405,{error:'method_not_allowed'});
  const limiter=new RateLimiter(); if(!limiter.allow(clientIp(req,trustedIps)))return json(429,{error:'rate_limited'});
  const internalAuth=Boolean(authSecret&&verifyMcpBearer(req,authSecret)); const oauthAuth=userClaimsFromRequest(req,userSecret,{issuer:oauthIssuer,audience:mcpAudience});
  if(!internalAuth&&!oauthAuth)return json(401,{error:'mcp_auth_required'},{'WWW-Authenticate':`Bearer resource_metadata="${new URL('/.well-known/oauth-protected-resource',request.url).toString()}", scope="retzef:user:read"`});
  try { const transport=new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true}); const server=buildMcpServer(req,userSecret,{issuer:oauthIssuer,audience:mcpAudience}); await server.connect(transport); return await transport.handleRequest(request); }
  catch(error){console.error('MCP request failed:',safeErrorCode(error));return json(500,{error:'mcp_request_failed'});}
}
async function readBody(req:IncomingMessage):Promise<Uint8Array|undefined>{if(req.method==='GET'||req.method==='HEAD')return undefined;const chunks:Buffer[]=[];let total=0;for await(const chunk of req){const b=Buffer.from(chunk);total+=b.length;if(total>2_000_000)throw new Error('request_too_large');chunks.push(b);}return Buffer.concat(chunks);}
export async function handleMcpNodeRequest(req:IncomingMessage,res:ServerResponse,options:McpHandlerOptions={}):Promise<void>{try{const proto=(options.platformProxyTrusted?String(req.headers['x-forwarded-proto']||'https'):((req.socket as any).encrypted?'https':'http'));const host=String(req.headers.host||'invalid');const url=new URL(req.url||'/',`https://${host}`);url.protocol=proto==='https'?'https:':'http:';const headers=new Headers();for(const [k,v] of Object.entries(req.headers)){if(typeof v==='string')headers.set(k,v);else if(Array.isArray(v))headers.set(k,v.join(', '));}const data=await readBody(req);const request=new Request(url,{method:req.method,headers,body:data as any,duplex:'half'} as any);const response=await handleMcpWebRequest(request,options);res.statusCode=response.status;response.headers.forEach((v,k)=>res.setHeader(k,v));res.end(Buffer.from(await response.arrayBuffer()));}catch(error){if(!res.headersSent){res.writeHead(400,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify({error:safeErrorCode(error)}));}else res.end();}}
