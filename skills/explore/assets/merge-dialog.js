// Merge a map across two Git branches (H4): name a branch, tag or commit (or resolve a Git conflict left in the map),
// see what merges by itself, settle each conflict by keeping one side's whole version, and apply. Explore writes no
// merged text and runs no Git write command; in a conflict, staging the result is the user's.
const sideWords = { local: 'This side', incoming: 'The incoming side' };

// One version of a conflicting record, in full, as literal text: an idea's title, premise, summary, answers and state;
// a whole value as it is; anything else by its own words.
function versionHtml(kind, record, { esc }) {
  if (record === null || record === undefined) return '<p class="form-note">Deleted on this side.</p>';
  if (kind === 'nodes') return `<h4>${esc(record.title)}</h4><p class="form-note">${esc(record.status)}; ${esc(record.reviewState)}${record.stale ? '; needs review' : ''}</p><dl><dt>Premise</dt><dd>${esc(record.prompt ?? '')}</dd><dt>Summary</dt><dd>${esc(record.summary ?? '')}</dd>`
    + `${(record.questions ?? []).filter(q => q.answer).map(q => `<dt>${esc(q.text)}</dt><dd>${esc(q.answer)}</dd>`).join('')}</dl>`;
  if (kind === 'field') return `<pre class="merge-value">${esc(typeof record === 'string' ? record : JSON.stringify(record, null, 2))}</pre>`;
  return `<pre class="merge-value">${esc(record.text ?? record.term ?? record.title ?? JSON.stringify(record, null, 2))}</pre>`;
}
// The dialog body for a preview: what merged by itself, then one conflict at a time, nothing preselected.
export function mergeHtml(preview, { esc, index = 0, choices = {} }) {
  const { counts, conflicts, flagged, dropped, cancelled } = preview;
  const summary = `<p>${counts.incoming} change${counts.incoming === 1 ? '' : 's'} from the incoming side and ${counts.local} from this side merge by themselves${counts.both ? `; ${counts.both} made the same on both` : ''}.</p>`
    + (flagged.length ? `<p class="form-note">Flagged for review, because what they rest on changed on the other side: ${flagged.map(entry => esc(entry.title)).join(', ')}.</p>` : '')
    + (dropped.length ? `<p class="form-note">${dropped.length} link${dropped.length === 1 ? '' : 's'} dropped: an idea at one end did not survive the merge.</p>` : '')
    + (cancelled.length ? `<p class="form-note">${cancelled.length} queued piece${cancelled.length === 1 ? '' : 's'} of work cancelled: both sides had queued the same work.</p>` : '');
  if (!conflicts.length) return `${summary}<p>No conflicts.</p><div class="brief-actions"><button type="button" class="primary" data-merge-apply>Apply the merge</button></div>`;
  const conflict = conflicts[Math.min(index, conflicts.length - 1)], chosen = choices[conflict.key];
  const column = side => `<section class="compare-side merge-side${chosen === side ? ' chosen' : ''}"><h3>${sideWords[side]}</h3>${versionHtml(conflict.kind, conflict[side], { esc })}`
    + `<button type="button" class="${chosen === side ? 'primary' : 'secondary'}" data-merge-choose="${side}" aria-pressed="${chosen === side}">Keep ${side === 'local' ? 'this side' : 'the incoming side'}</button></section>`;
  const left = conflicts.filter(entry => !choices[entry.key]).length;
  return `${summary}<h3 class="section-label" id="merge-conflict" tabindex="-1">Conflict ${Math.min(index, conflicts.length - 1) + 1} of ${conflicts.length}: ${esc(conflict.label)}${conflict.reason ? ` <span class="form-note">(${esc(conflict.reason)})</span>` : ''}</h3>`
    + `<p class="form-note">Both sides changed this. Keep one side's whole version; nothing is combined.</p><div class="compare-columns">${column('local')}${column('incoming')}</div>`
    + `<div class="brief-actions"><button type="button" class="text-button" data-merge-step="-1"${index === 0 ? ' disabled' : ''}>Previous</button><button type="button" class="text-button" data-merge-step="1"${index >= conflicts.length - 1 ? ' disabled' : ''}>Next</button>`
    + `<button type="button" class="primary" data-merge-apply${left ? ' disabled' : ''}>Apply the merge</button>${left ? `<span class="form-note">${left} conflict${left === 1 ? '' : 's'} left to choose.</span>` : ''}</div>`;
}

// The dialog in the page. `open({ mode, mapId, title })`: mode 'branch' asks for a name first; 'conflict' previews the
// conflict Git left. `currentMap()` is the live map, or null in history; `onMerged(map)` shows the merged map.
export function mergeDialog({ api, esc, toast, currentMap, onMerged }) {
  const $ = selector => document.querySelector(selector), dialog = $('#merge-dialog'), body = $('#merge-body'), status = $('#merge-status');
  let state = null;
  const render = () => {
    if (!state.preview) { body.innerHTML = `<label for="merge-ref">Branch, tag or commit to merge from</label><input id="merge-ref" autocomplete="off" spellcheck="false" placeholder="teammate/notes"><p class="form-note">Explore reads it with Git and changes nothing until you apply. It never fetches: fetch or pull in Git first if the branch is elsewhere.</p><button type="button" class="primary" data-merge-preview>Preview the merge</button>`; return; }
    body.innerHTML = mergeHtml(state.preview, { esc, index: state.index, choices: state.choices });
  };
  async function preview(request) {
    status.textContent = 'Reading the versions…';
    try { state.preview = await api(`/maps/${state.mapId}/merge/preview`, request); state.index = 0; state.choices = {}; status.textContent = ''; render(); (body.querySelector('#merge-conflict') ?? body.querySelector('[data-merge-apply]'))?.focus(); }
    catch (error) { status.textContent = error.message; }
  }
  function open({ mode, mapId, title }) {
    state = { mode, mapId, preview: null, index: 0, choices: {} };
    $('#merge-title').textContent = mode === 'conflict' ? `Resolve the Git conflict in ${title || mapId}` : `Merge ${title || mapId} from a branch`;
    status.textContent = ''; render(); dialog.showModal();
    if (mode === 'conflict') preview({ conflict: true }); else body.querySelector('#merge-ref')?.focus();
  }
  body.addEventListener('click', async event => {
    const button = event.target.closest('button'); if (!button || !state) return;
    const data = button.dataset;
    if ('mergePreview' in data) { const ref = body.querySelector('#merge-ref')?.value.trim(); if (!ref) { body.querySelector('#merge-ref')?.focus(); return; } await preview({ ref }); return; }
    if (data.mergeChoose) { state.choices[state.preview.conflicts[state.index].key] = data.mergeChoose; const next = state.preview.conflicts.findIndex(entry => !state.choices[entry.key]); if (next >= 0) state.index = next; render(); (body.querySelector('#merge-conflict') ?? body.querySelector('[data-merge-apply]'))?.focus(); return; }
    if (data.mergeStep) { state.index = Math.max(0, Math.min(state.preview.conflicts.length - 1, state.index + Number(data.mergeStep))); render(); body.querySelector('#merge-conflict')?.focus(); return; }
    if ('mergeApply' in data) {
      button.disabled = true; status.textContent = 'Merging…';
      try {
        const { preview: shown } = state;
        const result = await api(`/maps/${state.mapId}/merge/apply`, { source: shown.source, choices: state.choices, expectedRevision: shown.revision, expectedFingerprint: shown.fingerprint });
        dialog.close();
        toast(result.conflictMode ? 'Merged. Review the map, then stage map.json and its views in Git and finish the merge there.' : 'Merged.');
        onMerged(result.map);
      } catch (error) { status.textContent = error.message; button.disabled = false; }
    }
  });
  $('#merge-open')?.addEventListener('click', () => { const shown = currentMap(); if (!shown) { toast('Return to the live map to merge it.'); return; } $('#tools-dialog')?.close(); open({ mode: 'branch', mapId: shown.id, title: shown.title }); });
  return { open };
}
