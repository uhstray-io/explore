import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { assetsDirectory } from '../skills/explore/scripts/asset-graph.mjs';

// WCAG 2.2 contrast of the app's theme tokens (#245): text tokens need 4.5:1 (1.4.3) and component boundaries 3:1
// (1.4.11) on every background they sit on.
const css = await readFile(path.join(assetsDirectory, 'app.css'), 'utf8');
// The colour tokens in every top-level block with exactly this selector.
function tokens(selector) {
  const found = {};
  for (const match of css.matchAll(/(?:^|\n)([^{}\n]+)\{([^{}]*)\}/g)) if (match[1].trim() === selector)
    for (const [, name, value] of match[2].matchAll(/--([\w-]+):\s*(#[0-9a-f]{3,8})\s*;/gi)) found[name] = value;
  assert.ok(found.ink, `app.css has colour tokens on ${selector}`);
  return found;
}
const channel = value => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
function luminance(hex) {
  let digits = hex.slice(1);
  if (digits.length === 3) digits = [...digits].map(d => d + d).join('');
  const [r, g, b] = [0, 2, 4].map(i => channel(parseInt(digits.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const light = tokens(':root'), themes = { light, dark: { ...light, ...tokens(':root[data-theme=dark]') } };
for (const [theme, palette] of Object.entries(themes)) {
  test(`${theme} theme: text tokens reach 4.5:1 and component borders 3:1`, () => {
    for (const text of ['ink', 'muted', 'blue', 'teal', 'orange']) for (const ground of ['paper', 'surface', 'soft']) {
      const ratio = contrast(palette[text], palette[ground]);
      assert.ok(ratio >= 4.5, `--${text} on --${ground} is ${ratio.toFixed(2)}:1`);
    }
    for (const ground of ['paper', 'surface']) {
      const ratio = contrast(palette.border, palette[ground]);
      assert.ok(ratio >= 3, `--border on --${ground} is ${ratio.toFixed(2)}:1`);
    }
  });
}

test('form controls, buttons, filters and unexplored ideas draw their edge with --border', () => {
  const rule = selector => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`))?.[1] ?? '';
  for (const selector of ['input,textarea', '.secondary', '.overview-filters', '.more-filters-group button', '.zoom-controls', '.view-switch'])
    assert.match(rule(selector), /border(-color)?:[^;]*var\(--border\)/, `${selector} uses --border`);
  assert.match(rule('.node.suggested'), /border-color:var\(--border\)/);
  assert.match(rule('.node.suggested'), /color:var\(--border\)/);
});

test('the contrast formula matches WCAG reference values', () => {
  assert.equal(contrast('#000', '#fff').toFixed(2), '21.00');
  assert.equal(contrast('#777777', '#ffffff').toFixed(2), '4.48');
});
