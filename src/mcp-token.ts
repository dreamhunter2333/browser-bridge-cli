import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { STATE_DIR } from './client.js';

const file = join(STATE_DIR, 'mcp-token');

function readToken() {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

export function mcpToken(rotate = false) {
  const previous = readToken();
  if (previous && !rotate) return previous;
  mkdirSync(STATE_DIR, { recursive: true });
  const token = randomBytes(32).toString('hex');
  writeFileSync(file, token, { mode: 0o600, flag: rotate ? 'w' : 'wx' });
  return token;
}

export function authenticateMcp(authorization?: string) {
  const token = authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
  if (!token) return false;
  const saved = readToken();
  return /^[a-f0-9]{64}$/.test(saved) && timingSafeEqual(Buffer.from(token), Buffer.from(saved));
}
