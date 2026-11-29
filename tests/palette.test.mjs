import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { palette } from '../skills/explore/assets/export-formats.js';

// One palette in three places (#225): the app's tokens, the exported viewer's, and the SVG/print exports'.
const read = name => readFile(new URL(`../skills/explore/assets/${name}`, import.meta.url), 'utf8');
const tokens = body => Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;}\s]+)/g)].map(([, name, value]) => [name, value.toLowerCase()]));
// The declarations of every rule whose selector is exactly `selector`, wherever it sits.
const rule = (css, selector) => Object.assign({}, ...[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, head]) => head.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*@charset[^;]*;/, '').trim() === selector).map(([, , body]) => tokens(body)));

test('the app, the exported viewer and the exports share every colour they both name, in light and dark', async () => {
  const app = await read('app.css'), viewer = await read('viewer.css');
  const appLight = rule(app, ':root'), appDark = rule(app, ':root[data-theme=dark]');
  const viewerLight = rule(viewer.replace(/@media[^{]*\{[^{}]*\{[^{}]*\}\s*\}/g, ''), ':root'), viewerDark = rule(viewer.match(/@media\s*\(prefers-color-scheme:\s*dark\)\s*\{([\s\S]*)\}\s*$/m)?.[1] ?? '', ':root');
  assert.ok(Object.keys(viewerLight).length >= 10 && Object.keys(viewerDark).length >= 10, 'viewer.css has both token sets');
  const differing = [];
  const compare = (label, a, b) => { for (const name of Object.keys(a)) if (name in b && a[name] !== b[name]) differing.push(`${label} --${name}: ${a[name]} vs ${b[name]}`); };
  compare('light app/viewer', appLight, viewerLight);
  compare('dark app/viewer', appDark, viewerDark);
  compare('light app/exports', appLight, Object.fromEntries(Object.entries(palette).map(([name, value]) => [name, value.toLowerCase()])));
  assert.deepEqual(differing, []);
  for (const name of Object.keys(palette)) assert.ok(name in appLight, `the exports' ${name} is an app token`);
});

test('the comparison notices a colour that drifted', () => {
  const css = ':root{--ink:#111111;--paper:#fff}\n:root[data-theme=dark]{--ink:#eee}';
  assert.deepEqual(rule(css, ':root'), { ink: '#111111', paper: '#fff' });
  assert.notEqual(rule(css, ':root').ink, rule(':root{--ink:#111112}', ':root').ink);
});
