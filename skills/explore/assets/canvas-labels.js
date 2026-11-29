// @ts-check
// What the canvas labels (#155): how many captions show, a shared setting, and what the symbols mean.
import { glyphs, badges } from './glyphs.js';
import { escapeHtml as esc } from './html.js';
import { SettingProblem } from './listening.js';

// Label density (owner decision): a setting in ideas/settings.json, the same for everyone who opens the repo, not a
// per-browser toggle. 'all' captions every idea (#233, hiding the farther of two that collide); 'selected' captions
// only the selected idea and the starting idea, for dense maps; the others name themselves on hover or focus.
export const labelDensities = ['all', 'selected'];
export const labelSetting = { default: 'all', validate: value => {
  if (!labelDensities.includes(value)) throw new SettingProblem('Label every idea (all) or only the selected one (selected).');
  return value;
} };

// The Labels button in the zoom pill. It shows the saved density on the canvas (`world.dataset.labels`) and saves the
// other one; `load()` reads the setting again (a pull can change it). `changed()` runs after the canvas changes.
export function labelsControl({ button, world, api, toast, changed = () => {} }) {
  let density = labelSetting.default, revision = null;
  const show = () => {
    world.dataset.labels = density; button.setAttribute('aria-pressed', String(density === 'selected'));
    button.title = density === 'all' ? 'Labels on every idea. Press to label only the selected idea, on every map in this repository, for everyone who opens it.' : 'Labels on the selected idea only. Press to label every idea, on every map in this repository, for everyone who opens it.';
    changed();
  };
  async function load() {
    const settings = await api('/settings').catch(() => null); if (!settings) return;
    revision = settings.revision; button.disabled = !!settings.newer;
    if (settings.labelDensity !== density) { density = settings.labelDensity ?? labelSetting.default; show(); }
  }
  button.addEventListener('click', async () => {
    const next = density === 'all' ? 'selected' : 'all';
    try {
      const saved = await api('/settings', { labelDensity: next, expectedRevision: revision });
      density = saved.labelDensity; revision = saved.revision; show();
      toast(density === 'all' ? 'Every idea is labelled, on every map in this repository, for everyone who opens it.' : 'Only the selected idea is labelled, on every map in this repository, for everyone who opens it. Hover or focus an idea to see its title.');
    } catch (error) { toast(error.message); load(); }
  });
  show();
  return { load };
}

// The Symbols legend beside the status dots: each kind's symbol and each corner badge, in the page's words.
const kinds = [['idea', 'Idea'], ['research', 'Research'], ['question', 'Question'], ['decision', 'Decision'], ['risk', 'Risk'], ['hypothesis', 'Hypothesis']];
const marks = [['answer', 'Needs your answer'], ['stale', 'Needs review'], ['accepted', 'Accepted finding']];
export function symbolsHtml() {
  const row = (mark, label, kind) => `<li><span class="symbol-mark${kind ? '' : ' symbol-badge'}" aria-hidden="true">${esc(mark)}</span>${esc(label)}</li>`;
  return `<ul class="symbols-list" aria-label="Kinds of idea">${kinds.map(([kind, label]) => row(glyphs[kind], label, true)).join('')}</ul>`
    + `<ul class="symbols-list" aria-label="Corner marks">${marks.map(([badge, label]) => row(badges[badge], label, false)).join('')}</ul>`;
}
