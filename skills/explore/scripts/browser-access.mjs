// @ts-nocheck
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { atomicJson } from './files.mjs';
import { privateFileMode } from './server-lock.mjs';

// How the browser gets a token (SEC-9, #186). Nothing on this machine can ask the server for one: the server
// makes a launch code, a secret that only the launch link carries, and the first page to open that link
// exchanges it for a browser token. The code then stops working, and an unused one expires after
// launchCodeMinutes. The agent asks for a fresh link through `cli.mjs status`, which only works while no
// browser is connected, so an agent cannot quietly take over the browser's access.
//
// The browser token outlives a server restart: only its SHA-256 hash is kept, in .explore/browser-tokens.json,
// and a server started again on the same workspace reads it, so an open tab carries on (UX-6, #235). A
// server for another workspace has its own file and refuses the token. A hash cannot be turned back into the
// token, so the file gives nothing to a program that reads it. The newest keptTokens tokens are kept; each
// link opened adds one.
export const launchCodeMinutes = 10, keptTokens = 20;
// A tab polls every 2.5 s while shown and every 15 s while hidden, and browsers may slow a hidden tab's timers to
// about once a minute; 90 s without a request means the tab is gone.
export const connectedSeconds = 90;
const hash = value => createHash('sha256').update(String(value)).digest();
// Compares two secrets in constant time. Hashing first gives both sides the same length.
export const sameSecret = (a, b) => typeof a === 'string' && typeof b === 'string' && timingSafeEqual(hash(a), hash(b));

export async function createBrowserAccess(runtime, { now = Date.now } = {}) {
  const file = path.join(runtime, 'browser-tokens.json');
  let hashes = [];
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (Array.isArray(saved?.hashes)) hashes = saved.hashes.filter(item => typeof item === 'string' && /^[0-9a-f]{64}$/.test(item)).slice(-keptTokens);
  } catch {} // A missing or damaged file means no browser has a token yet; the next link opened makes one.
  let code = null, lastSeen = -Infinity, writing = Promise.resolve();
  const save = () => (writing = writing.then(() => atomicJson(file, { format: 1, hashes }, { mode: privateFileMode })));
  return {
    // The launch code: the current one while it is unused and unexpired, so asking again never breaks a link
    // already given out; otherwise a new one.
    mint() {
      if (code && now() <= code.expires) return code.value;
      const value = randomBytes(32).toString('hex');
      code = { value, expires: now() + launchCodeMinutes * 60_000 };
      return value;
    },
    // The browser token for a valid launch code, or null. A code works once.
    async exchange(value) {
      if (!code || now() > code.expires || !sameSecret(value, code.value)) return null;
      code = null;
      const token = randomBytes(32).toString('hex');
      hashes = [...hashes, hash(token).toString('hex')].slice(-keptTokens);
      await save();
      lastSeen = now();
      return token;
    },
    // Whether a bearer token is a browser token. Looking up its hash reveals nothing about the token.
    accepts(token) {
      if (typeof token !== 'string' || !token || !hashes.includes(hash(token).toString('hex'))) return false;
      lastSeen = now();
      return true;
    },
    connected: () => now() - lastSeen < connectedSeconds * 1000,
  };
}
