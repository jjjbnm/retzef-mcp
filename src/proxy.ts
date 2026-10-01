import type { IncomingMessage } from 'node:http';
function normalizeIp(value:string):string{return value.trim().replace(/^::ffff:/,'').replace(/^\[|\]$/g,'');}
export function trustedProxy(req:IncomingMessage, trustedIps:readonly string[]):boolean{return trustedIps.includes(normalizeIp(req.socket.remoteAddress||''));}
export function clientIp(req:IncomingMessage,trustedIps:readonly string[]):string{if(trustedProxy(req,trustedIps))return normalizeIp(String(req.headers['x-forwarded-for']||'').split(',')[0]||req.socket.remoteAddress||'unknown');return normalizeIp(req.socket.remoteAddress||'unknown');}
export function requestProto(req:IncomingMessage,trustedIps:readonly string[]):string{if(trustedProxy(req,trustedIps))return String(req.headers['x-forwarded-proto']||'').split(',')[0].trim().toLowerCase();return Boolean((req.socket as any).encrypted)?'https':'http';}
export function requestHost(req:IncomingMessage,trustedIps:readonly string[]):string{if(trustedProxy(req,trustedIps))return String(req.headers['x-forwarded-host']||req.headers.host||'').split(',')[0].trim().toLowerCase();return String(req.headers.host||'').split(',')[0].trim().toLowerCase();}
export function hostAllowed(req:IncomingMessage,expectedHost:string,trustedIps:readonly string[]):boolean{return requestHost(req,trustedIps)===expectedHost.toLowerCase();}
