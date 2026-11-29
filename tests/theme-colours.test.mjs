import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// UICODE-16 (#221): every colour in the app's stylesheets comes from the light and dark token rules, so dark mode
// cannot keep a light-theme value by accident.
const assets = new URL('../skills/explore/assets/', import.meta.url);
const tokenRules = new Set([':root', ':root[data-theme=dark]']);
// ::backdrop did not inherit custom properties in older browsers, so a var() there could leave the page uncovered.
const literalBackdrops = new Set(['dialog::backdrop', '.command-dialog::backdrop']);

// Rules as { selector, at, declarations: [[property, value]] }, with @media and other at-rule blocks flattened.
function rules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, ''), found = [];
  let at = 0;
  const block = context => {
    while (at < text.length) {
      const open = text.indexOf('{', at), close = text.indexOf('}', at), semi = text.indexOf(';', at);
      if (close !== -1 && (open === -1 || close < open)) { at = close + 1; return; }
      if (open === -1) { at = text.length; return; }
      if (semi !== -1 && semi < open && text.slice(at, semi).trim().startsWith('@')) { at = semi + 1; continue; }
      const prelude = text.slice(at, open).trim().replace(/\s+/g, ' ');
      at = open + 1;
      if (prelude.startsWith('@')) { block([...context, prelude]); continue; }
      const end = text.indexOf('}', at), body = text.slice(at, end);
      at = end + 1;
      const declarations = body.split(';').map(part => part.trim()).filter(Boolean).map(part => [part.slice(0, part.indexOf(':')).trim(), part.slice(part.indexOf(':') + 1).trim()]);
      found.push({ selector: prelude, at: context.join(' '), declarations });
    }
  };
  block([]);
  return found;
}

const colourLiteral = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(|(?:^|[\s,(])(?:white|black)(?=$|[\s,)!])/i;

async function stylesheets() {
  const html = await readFile(new URL('index.html', assets), 'utf8');
  const names = [...html.matchAll(/<link rel="stylesheet" href="\/([^"]+\.css)">/g)].map(match => match[1]);
  return Promise.all(names.map(async name => ({ name, rules: rules(await readFile(new URL(name, assets), 'utf8')) })));
}

// The custom properties of the one top-level rule with this selector that defines any.
function tokenRule(sheets, selector) {
  const found = sheets.flatMap(sheet => sheet.rules).filter(rule => rule.selector === selector && !rule.at && rule.declarations.some(([property]) => property.startsWith('--')));
  assert.equal(found.length, 1, `one ${selector} token rule`);
  return Object.fromEntries(found[0].declarations.filter(([property]) => property.startsWith('--')));
}
const tokens = sheets => { const light = tokenRule(sheets, ':root'); return { light, dark: { ...light, ...tokenRule(sheets, ':root[data-theme=dark]') } }; };

const luminance = hex => {
  const digits = hex.slice(1).length === 3 ? [...hex.slice(1)].map(c => c + c).join('') : hex.slice(1, 7);
  const [r, g, b] = [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const solid = value => { assert.match(value, /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i, `${value} is an opaque hex colour`); return value; };

test('the literal detector finds colours and ignores lookalikes', () => {
  for (const value of ['#fff', '#a63434', '1px solid #ced9e8', '0 6px 24px #192b4d25', 'rgba(10,20,30,.35)', 'rgb(0 0 0)', 'hsl(0 0% 0%)', 'white', '1px solid black', 'white!important'])
    assert.match(value, colourLiteral, value);
  for (const value of ['var(--paper)', 'nowrap', 'transparent', 'currentColor', 'color-mix(in srgb,var(--teal) 10%,var(--paper))', '0 0 0 3px var(--soft)', 'var(--off-white)', 'pre-wrap'])
    assert.doesNotMatch(value, colourLiteral, value);
});

test('the app stylesheets name colours only in the light and dark token rules', async () => {
  const sheets = await stylesheets();
  assert.ok(sheets.some(sheet => sheet.name === 'app.css'), 'index.html loads the token stylesheet');
  const strays = [];
  for (const sheet of sheets) for (const rule of sheet.rules) {
    if (!rule.at && (tokenRules.has(rule.selector) || literalBackdrops.has(rule.selector))) continue;
    for (const [property, value] of rule.declarations) if (colourLiteral.test(value)) strays.push(`${sheet.name}: ${rule.at ? rule.at + ' ' : ''}${rule.selector}{${property}:${value}}`);
  }
  assert.deepEqual(strays, [], 'move these colours into the :root and :root[data-theme=dark] token rules');
});

test('every token the dark theme needs is defined for both themes', async () => {
  const sheets = await stylesheets();
  const light = tokenRule(sheets, ':root'), dark = tokenRule(sheets, ':root[data-theme=dark]');
  assert.deepEqual(Object.keys(dark).sort(), Object.keys(light).sort(), 'the dark rule overrides every light token');
});

test('error text, hover and focus colours come from tokens and stay legible in both themes', async () => {
  const sheets = await stylesheets();
  const all = sheets.flatMap(sheet => sheet.rules.filter(rule => !rule.at));
  const value = (selector, property) => all.filter(rule => rule.selector.split(',').map(part => part.trim()).includes(selector)).flatMap(rule => rule.declarations).filter(([p]) => p === property).map(([, v]) => v).at(-1);
  assert.equal(value('.form-error', 'color'), 'var(--danger)');
  assert.equal(value('.icon-button:hover', 'background'), 'var(--hover)');
  assert.match(value('button:focus-visible', 'outline'), /var\(--focus\)/);
  assert.match(value('input:focus', 'outline'), /var\(--focus\)/);
  assert.equal(value('.icon-button', 'color'), 'var(--muted)');
  assert.equal(value('.close-dialog:hover', 'background'), 'var(--soft)', 'the dialog close button keeps its own hover');

  const { light, dark } = tokens(sheets);
  for (const [name, theme] of [['light', light], ['dark', dark]]) {
    const paper = solid(theme['--paper']), surface = solid(theme['--surface']);
    assert.ok(contrast(solid(theme['--danger']), paper) >= 4.5, `${name}: form errors on paper`);
    for (const ground of [paper, surface]) assert.ok(contrast(solid(theme['--focus']), ground) >= 3, `${name}: focus ring against ${ground}`);
  }
  assert.ok(contrast(dark['--muted'], solid(dark['--hover'])) >= 4.5, 'dark: a hovered icon button glyph');
  assert.ok(contrast(dark['--muted'], solid(dark['--soft'])) >= 4.5, 'dark: the hovered dialog close glyph');
  assert.ok(contrast(light['--muted'], solid(light['--hover'])) >= 3, 'light: the 24px icon glyph counts as large text');
});

// WCAG 2.2 (#245): text tokens reach 4.5:1 (1.4.3) and component boundaries, --border, 3:1 (1.4.11) on every ground
// they sit on, in both themes; --line stays for decorative dividers.
test('text tokens reach 4.5:1 and --border 3:1 on paper, surface and soft, in both themes', async () => {
  const { light, dark } = tokens(await stylesheets()), low = [];
  for (const [name, theme] of [['light', light], ['dark', dark]]) {
    for (const text of ['--ink', '--muted', '--blue', '--teal', '--orange']) for (const ground of ['--paper', '--surface', '--soft']) {
      const ratio = contrast(solid(theme[text]), solid(theme[ground]));
      if (ratio < 4.5) low.push(`${name} ${text} on ${ground}: ${ratio.toFixed(2)}`);
    }
    for (const ground of ['--paper', '--surface', '--soft']) {
      const ratio = contrast(solid(theme['--border']), solid(theme[ground]));
      if (ratio < 3) low.push(`${name} --border on ${ground}: ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(low, []);
  assert.equal(contrast('#777777', '#ffffff').toFixed(2), '4.48', 'the formula matches WCAG');
});

test('form controls, buttons, filter chips and unexplored ideas draw their edge with --border', async () => {
  const all = (await stylesheets()).flatMap(sheet => sheet.rules.filter(rule => !rule.at));
  const declared = (selector, property) => all.filter(rule => rule.selector === selector).flatMap(rule => rule.declarations).filter(([p]) => p === property).map(([, v]) => v).join(' ');
  for (const selector of ['input,textarea', '.secondary', '.overview-filters button', '.more-filters-group button', '.zoom-controls', '.view-switch'])
    assert.match(`${declared(selector, 'border')} ${declared(selector, 'border-color')}`, /var\(--border\)/, `${selector} uses --border`);
  assert.equal(declared('.node.suggested', 'border-color'), 'var(--border)');
  assert.equal(declared('.node', 'color'), 'var(--border)', 'an unexplored idea’s glyph');
  // #158: the outline's glyphs, an unreadable map's icon and the minimap's dots use --border, which the test above holds
  // to 3:1; the --gray they used was 3.18:1 on paper in light and 2.83:1 on a hovered (--soft) row.
  assert.equal(declared('.outline-glyph', 'color'), 'var(--border)');
  assert.equal(declared('.map-link.unreadable .map-icon', 'color'), 'var(--border)');
  assert.equal(declared('.minimap circle', 'stroke'), 'var(--border)');
});
