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

export function shareAccess(req: IncomingMessage, bindHost: string, credentials?: Buffer): number {
  const localOnly = localShareHost(bindHost);
  let host: URL;
  try { host = new URL('http://' + req.headers.host); } catch { return 403; }
  if (localOnly && !['localhost', '127.0.0.1', '[::1]'].includes(host.hostname)) return 403;
  if (req.headers.origin) {
    try { if (new URL(req.headers.origin).host !== host.host) return 403; } catch { return 403; }
  }
  if (req.headers['sec-fetch-site'] === 'cross-site' && req.method !== 'GET') return 403;
  if (!credentials) return localOnly ? 200 : 403;
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return 401;
  const supplied = createHash('sha256').update(Buffer.from(header.slice(6), 'base64')).digest();
  return timingSafeEqual(credentials, supplied) ? 200 : 401;
}
