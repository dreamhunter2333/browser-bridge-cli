import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { shareView } from './share-view.js';

function exactOrigin(origin: unknown) {
  if (typeof origin !== 'string') throw new Error('Expected an HTTP(S) origin');
  const url = new URL(origin);
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin || /[*;,]/.test(url.hostname)) {
    throw new Error('Expected an exact HTTP(S) origin without paths or wildcards');
  }
  return url;
}

export function shareEmbedOrigins(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('Embed origins must be an array');
  return [...new Set(value.map(origin => exactOrigin(origin).origin))];
}

export function shareMediaOrigin(value: unknown) {
  if (value === undefined || value === null) return;
  const url = exactOrigin(value);
  if (url.protocol !== 'https:' && !localShareHost(url.hostname) && url.hostname !== '[::1]') {
    throw new Error('Media origin requires HTTPS or localhost');
  }
  return url.origin;
}

export function shareCsp(value?: unknown) {
  const origins = shareEmbedOrigins(value);
  return "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors " + (origins.length ? origins.join(' ') : "'none'");
}

export function sendShareView(res: ServerResponse, origins?: string[]) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', shareCsp(origins));
  res.end(shareView);
}

export function localShareHost(host: string) {
  return ['127.0.0.1', 'localhost', '::1'].includes(host);
}

export function validRequestSource(req: IncomingMessage, bindHost: string) {
  const { host, origin } = req.headers;
  if (!host) return false;
  if (localShareHost(bindHost) && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return false;
  if (origin !== undefined && origin !== 'http://' + host && origin !== 'https://' + host) return false;
  return req.headers['sec-fetch-site'] !== 'cross-site' || req.method === 'GET';
}

export function shareAccess(req: IncomingMessage, bindHost: string, credentials?: Buffer): number {
  if (!validRequestSource(req, bindHost)) return 403;
  const localOnly = localShareHost(bindHost);
  if (!credentials) return localOnly ? 200 : 403;
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return 401;
  const supplied = createHash('sha256').update(Buffer.from(header.slice(6), 'base64')).digest();
  return timingSafeEqual(credentials, supplied) ? 200 : 401;
}
