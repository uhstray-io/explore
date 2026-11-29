// Resolve a Git conflict left in a map (H4): see what merges by itself, settle each conflict by keeping one side's whole
// version, and apply. Explore writes no merged text and runs no Git write command; staging the result is the user's.
const sideWords = { local: 'This side', incoming: 'The incoming side' };
const shown = value => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));
const nameOf = record => record.term ?? record.text ?? record.title ?? record.id ?? '';

// One version of a conflicting record, in full, as literal text. An idea: its title, premise, summary, answers and
// state. A whole value: as it is. A link: its ends, kind and note. Anything else (a glossary term, a thought, an agent
// review, a request, a discussion): its name, then every field the two sides hold differently.
function versionHtml(conflict, side, { esc }) {
  const record = conflict[side], other = conflict[side === 'local' ? 'incoming' : 'local'];
  if (record === null || record === undefined) return '<p class="form-note">Deleted on this side.</p>';
  if (conflict.kind === 'nodes') {
    const answers = (record.questions ?? []).filter(q => q.answer).map(q => `<dt>${esc(q.text)}</dt><dd>${esc(q.answer)}</dd>`).join('');
    return `<h4>${esc(record.title)}</h4><p class="form-note">${esc(record.status)}; ${esc(record.reviewState)}${record.stale ? '; needs review' : ''}</p>`
      + `<dl><dt>Premise</dt><dd>${esc(record.prompt ?? '')}</dd><dt>Summary</dt><dd>${esc(record.summary ?? '')}</dd>${answers}</dl>`;
  }
  if (conflict.kind === 'field') return `<pre class="merge-value">${esc(shown(record))}</pre>`;
  if (conflict.kind === 'edges') return `<p>${esc(record.from)} ${esc(record.type)} ${esc(record.to)}</p><dl><dt>Note</dt><dd>${esc(record.note ?? '—')}</dd></dl>`;
  const keys = [...new Set([...Object.keys(record), ...Object.keys(other ?? {})])].filter(key => JSON.stringify(record[key]) !== JSON.stringify(other?.[key]));
  const fields = keys.map(key => `<dt>${esc(key)}</dt><dd>${record[key] === undefined ? '<em>not set</em>' : `<pre class="merge-value">${esc(shown(record[key]))}</pre>`}</dd>`).join('');
  return `<h4>${esc(nameOf(record))}</h4><dl>${fields}</dl>`;
}
// What the merge compares both sides with: always Git's own base (stage 1).
const baseHtml = source => (source?.mode === 'conflict' ? '<p class="form-note" id="merge-base">Compared with the version Git found where the branches split.</p>' : '');
// What merges by itself, and what the merge would do with the choices made so far.
function summaryHtml({ source, counts, flagged, dropped, cancelled, problems = [] }, { esc }) {
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  return baseHtml(source) + `<p>${plural(counts.incoming, 'change')} from the incoming side and ${counts.local} from this side merge by themselves${counts.both ? `; ${counts.both} made the same on both` : ''}.</p>`
    + (flagged.length ? `<p class="form-note">Flagged for review, because what they rest on changed on the other side: ${flagged.map(entry => esc(entry.title)).join(', ')}.</p>` : '')
    + (dropped.length ? `<p class="form-note">${plural(dropped.length, 'link')} dropped: an idea at one end did not survive the merge.</p>` : '')
    + (cancelled.length ? `<p class="form-note">${plural(cancelled.length, 'queued piece', 'queued pieces')} of work cancelled: both sides had queued the same work.</p>` : '')
    + (problems.length ? `<div class="state-note warning" role="alert"><p>The merged map would break ${problems.length === 1 ? 'a rule' : 'these rules'} of a valid map, so it cannot be applied:</p><ul>${problems.map(problem => `<li>${esc(problem.message)} <span class="form-note">(${esc(problem.at)})</span></li>`).join('')}</ul></div>` : '');
}
// The dialog body for a preview: the summary, then one conflict at a time, nothing preselected.
export function mergeHtml(preview, { esc, index = 0, choices = {} }) {
  const { conflicts, problems = [] } = preview, summary = summaryHtml(preview, { esc }), blocked = problems.length ? ' disabled' : '';
  if (!conflicts.length) return `${summary}<p>No conflicts.</p><div class="brief-actions"><button type="button" class="primary" data-merge-apply${blocked}>Apply the merge</button></div>`;
  const at = Math.min(index, conflicts.length - 1), conflict = conflicts[at], chosen = choices[conflict.key];
  const column = side => `<section class="compare-side merge-side${chosen === side ? ' chosen' : ''}"><h3>${sideWords[side]}</h3>${versionHtml(conflict, side, { esc })}`
    + `<button type="button" class="${chosen === side ? 'primary' : 'secondary'}" data-merge-choose="${side}" aria-pressed="${chosen === side}">Keep ${side === 'local' ? 'this side' : 'the incoming side'}</button></section>`;
  const left = conflicts.filter(entry => !choices[entry.key]).length;
  return `${summary}<h3 class="section-label" id="merge-conflict" tabindex="-1">Conflict ${at + 1} of ${conflicts.length}: ${esc(conflict.label)}${conflict.reason ? ` <span class="form-note">(${esc(conflict.reason)})</span>` : ''}</h3>`
    + `<p class="form-note">Both sides changed this. Keep one side's whole version; nothing is combined.</p><div class="compare-columns">${column('local')}${column('incoming')}</div>`
    + `<div class="brief-actions"><button type="button" class="text-button" data-merge-step="-1"${at === 0 ? ' disabled' : ''}>Previous</button><button type="button" class="text-button" data-merge-step="1"${at >= conflicts.length - 1 ? ' disabled' : ''}>Next</button>`
    + `<button type="button" class="primary" data-merge-apply${left || problems.length ? ' disabled' : ''}>Apply the merge</button>${left ? `<span class="form-note">${left} conflict${left === 1 ? '' : 's'} left to choose.</span>` : ''}</div>`;
}

// The dialog in the page. `open({ mapId, title })` previews the conflict Git left in that map. The first preview pins
// the file and the objects it read; each choice previews again against those, so what the dialog shows is what Apply
// does, and a change meanwhile means starting again. `onMerged(map)` shows the merged map.
export function mergeDialog({ api, esc, toast, onMerged }) {
  const $ = selector => document.querySelector(selector), dialog = $('#merge-dialog'), body = $('#merge-body'), status = $('#merge-status');
  let state = null;
  const focusConflict = () => (body.querySelector('#merge-conflict') ?? body.querySelector('[data-merge-apply]'))?.focus();
  const render = () => {
    if (state.preview) { body.innerHTML = mergeHtml(state.preview, { esc, index: state.index, choices: state.choices }); return; }
    body.innerHTML = '<button type="button" class="secondary" data-merge-retry>Try again</button>';
  };
  // Back to the start, with why, and a way to try again.
  function startOver(message) {
    Object.assign(state, { preview: null, pinned: null, choices: {}, index: 0 });
    status.textContent = message; render();
    body.querySelector('[data-merge-retry]')?.focus();
  }
  // Previews with the choices made so far. Only the newest request's answer is shown; a refusal starts over.
  async function preview() {
    const asked = ++state.asked;
    status.textContent = 'Reading the versions…';
    try {
      const answer = await api(`/maps/${state.mapId}/merge/preview`, { conflict: true, choices: state.choices, ...(state.pinned ? { pinned: state.pinned } : {}) });
      if (asked !== state.asked) return false;
      state.preview = answer; state.pinned ??= { source: answer.source, fingerprint: answer.fingerprint };
      status.textContent = ''; render(); return true;
    } catch (error) {
      if (asked !== state.asked) return false;
      startOver(error.message); return false;
    }
  }
  function open({ mapId, title }) {
    state = { mapId, preview: null, pinned: null, index: 0, choices: {}, asked: 0 };
    $('#merge-title').textContent = `Resolve the Git conflict in ${title || mapId}`;
    status.textContent = ''; render(); dialog.showModal();
    preview().then(ok => { if (ok) focusConflict(); });
  }
  const handlers = {
    mergeRetry: async () => { if (await preview()) focusConflict(); },
    mergeChoose: async data => {
      state.choices = { ...state.choices, [state.preview.conflicts[state.index].key]: data.mergeChoose };
      if (!(await preview())) return;
      const next = state.preview.conflicts.findIndex(entry => !state.choices[entry.key]);
      if (next >= 0) state.index = next;
      render(); focusConflict();
    },
    mergeStep: async data => { state.index = Math.max(0, Math.min(state.preview.conflicts.length - 1, state.index + Number(data.mergeStep))); render(); body.querySelector('#merge-conflict')?.focus(); },
    mergeApply: async (data, button) => {
      button.disabled = true; status.textContent = 'Merging…';
      try {
        const result = await api(`/maps/${state.mapId}/merge/apply`, { source: state.pinned.source, choices: state.choices, expectedFingerprint: state.pinned.fingerprint });
        dialog.close();
        const flagged = result.flagged?.length ? ` ${result.flagged.length} idea${result.flagged.length === 1 ? ' is' : 's are'} flagged for review.` : '';
        toast(`Merged.${flagged} Review the map, then stage map.json and its views in Git and finish the merge there.`);
        onMerged(result.map);
      } catch (error) {
        // What was previewed is gone: Apply would only fail again.
        if (error.code === 'changed') { startOver(error.message); return; }
        status.textContent = error.message; button.disabled = false;
      }
    },
  };
  body.addEventListener('click', async event => {
    const button = event.target.closest('button'); if (!button || !state) return;
    const name = Object.keys(handlers).find(key => key in button.dataset);
    if (name) await handlers[name](button.dataset, button);
  });
  return { open };
}
