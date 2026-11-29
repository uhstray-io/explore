// Static checks for the two saved HTML snapshots. Does not execute their scripts.
// Usage: node scripts/verify-prototypes.mjs [directory]   (default: prototypes/)
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

// Size and SHA-256 of each committed snapshot, taken over LF text so a CRLF checkout matches too.
// prototypes/README.md lists the same values; tests/verify-prototypes.test.mjs keeps the two in step.
const expected = {
  '01-constellation.html': { bytes: 38452, sha256: '0b3d051526f667a2df61dad054b1ae304932aa312ae10b050a0c75db4ecddaa4' },
  '02-original-map.html': { bytes: 46380, sha256: 'f2c5b985769dd5480584a5cac1c942bd9842f3912c1cec6be5613f174d90a78a' },
};
const directory = process.argv[2] ? path.resolve(process.argv[2]) : fileURLToPath(new URL('../prototypes/', import.meta.url));
const results = [];
for (const [file, record] of Object.entries(expected)) {
  const html = (await readFile(path.join(directory, file), 'utf8')).replace(/\r\n/g, '\n');
  const bytes = Buffer.byteLength(html), sha256 = createHash('sha256').update(html).digest('hex');
  assert(bytes === record.bytes && sha256 === record.sha256, `${file}: snapshot changed: expected ${record.bytes} bytes, SHA-256 ${record.sha256}; found ${bytes} bytes, SHA-256 ${sha256}`);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)];
  assert.equal(scripts.length, 1, `${file}: expected one bundled script`);
  assert.equal(styles.length, 1, `${file}: expected one bundled stylesheet`);
  assert(!/\bsrc\s*=/i.test(scripts[0][1]), `${file}: external script`);
  new vm.Script(scripts[0][2], { filename: file });

  const markup = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  assert(/<!doctype html>/i.test(markup), `${file}: missing HTML doctype`);
  assert(/<meta\b[^>]*charset="utf-8"/i.test(markup), `${file}: missing UTF-8 declaration`);
  assert(/connect-src 'none'/.test(markup), `${file}: network connections are not disabled`);
  assert(!/<(?:iframe|object|embed)\b/i.test(markup), `${file}: embedded external content`);
  assert(!/\bsrcset\s*=|http-equiv="refresh"/i.test(markup), `${file}: indirect resource loading`);
  for (const ref of markup.matchAll(/\b(?:src|href|action|poster|data)\s*=\s*(["'])(.*?)\1/gi)) {
    assert(/^(?:#|data:)/.test(ref[2]), `${file}: non-inline resource reference ${ref[2]}`);
  }
  const css = styles[0][1];
  assert(!/@import\b/i.test(css), `${file}: stylesheet import`);
  for (const ref of css.matchAll(/url\(\s*["']?([^)'"\s]+)/gi)) {
    assert(/^(?:#|data:)/.test(ref[1]), `${file}: external CSS resource ${ref[1]}`);
  }
  const js = scripts[0][2];
  assert(!/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|Worker|SharedWorker|importScripts|require|sendBeacon)\s*\(/.test(js), `${file}: network or external-code API`);
  assert(!/\bimport\s*(?:\(|["'{*])|\bimport\s+\w+\s+from\b/.test(js), `${file}: JavaScript import`);
  assert(!/\b(?:localStorage|sessionStorage|indexedDB|serviceWorker)\b/.test(js), `${file}: persistent browser storage dependency`);
  assert(!/\b(?:eval|Function)\s*\(/.test(js), `${file}: dynamic code evaluation`);

  const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, `${file}: duplicate static HTML IDs`);
  const declaredIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  for (const selector of js.matchAll(/\$\('#([a-zA-Z][\w-]*)'\)/g)) {
    assert(declaredIds.has(selector[1]), `${file}: missing element #${selector[1]}`);
  }
  if (file.startsWith('01-')) {
    assert(/variant = 'constellation'/.test(js), `${file}: constellation is not fixed`);
    assert(!/\bswitchVariant\b/.test(js), `${file}: rejected variant remains selectable`);
  }
  results.push({ file, bytes, sha256, result: 'PASS' });
}
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), node: process.version, command: `node ${fileURLToPath(import.meta.url)}`, scope: 'Recorded size and SHA-256 of the LF-normalized text, static JavaScript compilation and known resource/dependency patterns; no browser execution, rendering, or CSS syntax validation.', results }, null, 2));
