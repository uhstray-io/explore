import test from 'node:test';
import assert from 'node:assert/strict';
import { questionClick } from '../skills/explore/assets/question-clicks.js';
import { fakeDom, control } from './helpers/fake-dom.mjs';

// questionClick: which control does what. Each case clicks one control and checks the draft it changes or the
// action it sends. Illustrative state only.
const idea = { id: 'n1', title: 'Sync', questions: [{ id: 'q-1', text: 'Who decides?', answer: 'Alice.' }], options: [{ id: 'o1', suggestedAnswer: 'The lead.' }] };

function setup(stateFields = {}, { acts = true, listening = false } = {}) {
  const dom = fakeDom(), calls = [], toasts = [], events = [];
  const state = { map: { id: 'map-1', nodes: [idea] }, selected: 'n1', drafts: {}, visibleMap: { jobs: [] }, showAllQuestions: false, restartPreview: null, ...stateFields };
  const app = {
    state, toast: message => toasts.push(message), closeMenus: () => events.push('menus closed'), agentListening: () => listening, renderDetail: force => events.push(`render:${force}`),
    act: async (...args) => { calls.push(args); return typeof acts === 'function' ? acts(...args) : acts; },
    api: async route => { calls.push(['api', route]); return { jobId: null }; }, refresh: async () => { events.push('refresh'); },
    loadRestartPreview: async (...args) => { calls.push(['preview', ...args]); },
  };
  const click = (target, extra) => questionClick({ target }, extra ? { ...app, ...extra } : app);
  return { dom, state, calls, toasts, events, click, app };
}

test('a suggested answer or copied research answer starts the draft and never saves it', async () => {
  const io = setup({ visibleMap: { jobs: [{ id: 'job-1', type: 'question-research', status: 'completed', result: { options: [{ id: 'r1', suggestedAnswer: 'Research says weekly.' }] } }] } });
  try {
    const field = io.dom.element('[data-draft="q-1"]'); field.value = 'My start.'; field.dataset.draft = 'q-1';
    assert.equal(await io.click(control({ suggestAnswer: 'o1', questionId: 'q-1' })), true);
    assert.equal(field.value, 'My start.\n\nThe lead.'); assert.equal(io.state.drafts['q-1'], field.value); assert.deepEqual(io.dom.focused, ['#[data-draft="q-1"]']);
    assert.equal(await io.click(control({ suggestAnswer: 'missing', questionId: 'q-1' })), true); assert.equal(field.value, 'My start.\n\nThe lead.', 'an unknown option changes nothing');
    const editor = io.dom.element('[data-change-for="q-1"]'); editor.hidden = true;
    assert.equal(await io.click(control({ copyAnswer: 'r1', researchJob: 'job-1', questionId: 'q-1' })), true);
    assert.equal(editor.hidden, false); assert.equal(field.value, 'My start.\n\nThe lead.\n\nResearch says weekly.'); assert.equal(io.state.drafts['q-1'], field.value);
    assert.deepEqual(io.calls, [], 'nothing is sent');
  } finally { io.dom.remove(); }
});

test('Stop sends cancel-job and says so only when it worked; Show all and Show one switch the list', async () => {
  const failing = setup({}, { acts: false });
  try {
    assert.equal(await failing.click(control({ stopJob: 'job-9' })), true);
    assert.deepEqual(failing.calls, [[null, 'cancel-job', { jobId: 'job-9' }]]); assert.deepEqual(failing.toasts, []);
  } finally { failing.dom.remove(); }
  const io = setup();
  try {
    await io.click(control({ stopJob: 'job-9' })); assert.deepEqual(io.toasts, ['Stopped.']);
    await io.click(control({ showAllQuestions: '' })); assert.equal(io.state.showAllQuestions, true);
    await io.click(control({ showOneQuestion: '' })); assert.equal(io.state.showAllQuestions, false);
    assert.deepEqual(io.events, ['render:true', 'render:true']);
    assert.equal(await io.click(control({ unrelated: '' })), false, 'any other click is left to the caller');
  } finally { io.dom.remove(); }
});

test('Change answer opens its editor; Save sends change-answer, Save wording sends it without rerunning, and an empty answer sends nothing', async () => {
  const io = setup({ drafts: { 'change-q-1': 'Bob.' } });
  try {
    const editor = io.dom.element('[data-change-for="q-1"]'); editor.hidden = true; editor.innerHTML = '<textarea></textarea>';
    await io.click(control({ qChange: '', questionId: 'q-1' }));
    assert.equal(editor.hidden, false); assert.ok(io.events.includes('menus closed')); assert.ok(io.dom.focused.includes('textarea'));
    const field = io.dom.element('change-q-1'); field.value = '   ';
    const save = control({ saveChange: 'replace', questionId: 'q-1', nodeId: 'n1' });
    await io.click(save); assert.deepEqual(io.calls, [], 'an empty answer is not saved'); assert.equal(save.disabled, false);
    field.value = ' Bob. ';
    await io.click(save);
    assert.deepEqual(io.calls, [['n1', 'change-answer', { questionId: 'q-1', answer: 'Bob.' }]]); assert.equal(io.state.drafts['change-q-1'], undefined, 'the draft goes once saved');
    assert.equal(save.disabled, false, 'the button works again');
    await io.click(control({ saveWording: '', questionId: 'q-1', nodeId: 'n1' }));
    assert.deepEqual(io.calls.at(-1), ['n1', 'change-answer', { questionId: 'q-1', answer: 'Bob.', rerun: false }]);
    assert.equal(io.toasts.length, 2);
  } finally { io.dom.remove(); }
});

test('Try it beside the original forks the answer and keeps the draft when the save fails', async () => {
  const io = setup({ drafts: { 'change-q-1': 'Bob.' } }, { acts: false });
  try {
    io.dom.element('change-q-1').value = 'Bob.';
    await io.click(control({ saveChange: 'fork', questionId: 'q-1', nodeId: 'n1' }));
    assert.deepEqual(io.calls, [['n1', 'fork-alternative', { questionId: 'q-1', answer: 'Bob.' }]]);
    assert.equal(io.state.drafts['change-q-1'], 'Bob.'); assert.deepEqual(io.toasts, []);
  } finally { io.dom.remove(); }
  const done = setup({ drafts: { 'change-q-1': 'Bob.' } }, { listening: true });
  try {
    done.dom.element('change-q-1').value = 'Bob.';
    await done.click(control({ saveChange: 'fork', questionId: 'q-1', nodeId: 'n1' }));
    assert.equal(done.state.drafts['change-q-1'], undefined); assert.equal(done.toasts.length, 1);
  } finally { done.dom.remove(); }
});

test('Restart from this answer previews first, refuses an unchanged answer, and restarts only on Confirm with the preview it showed', async () => {
  const io = setup({ restartPreview: { nodeId: 'n1', questionId: 'q-1', preview: { hash: 'h1' } } }, { acts: async (nodeId, type) => type === 'restart-branch' });
  try {
    const field = io.dom.element('change-q-1');
    field.value = 'Alice.'; // Same as the saved answer.
    const open = control({ restartPreview: '', questionId: 'q-1', nodeId: 'n1' });
    await io.click(open);
    assert.equal(io.calls.length, 0, 'no preview for an unchanged answer'); assert.equal(io.toasts.length, 1); assert.ok(io.dom.focused.includes('#change-q-1'));
    field.value = 'Carol.';
    await io.click(open);
    assert.deepEqual(io.calls, [['preview', { nodeId: 'n1', questionId: 'q-1' }]]); assert.equal(open.disabled, false);
    await io.click(control({ restartMore: '20' })); assert.deepEqual(io.calls.at(-1), ['preview', io.state.restartPreview, 20]);
    io.calls.length = 0;
    await io.click(control({ restartConfirm: '' }));
    assert.deepEqual(io.calls, [['n1', 'restart-branch', { questionId: 'q-1', answer: 'Carol.', previewHash: 'h1' }]]);
    assert.equal(io.state.restartPreview, null); assert.equal(io.state.drafts['change-q-1'], undefined); assert.equal(io.toasts.length, 2, 'the refusal and the restart each spoke once');
  } finally { io.dom.remove(); }
});

test('a refused restart shows what would happen now, and Cancel returns to the open editor', async () => {
  const preview = { nodeId: 'n1', questionId: 'q-1', preview: { hash: 'h1' } };
  const refused = setup({ restartPreview: preview }, { acts: false });
  try {
    refused.dom.element('change-q-1').value = 'Carol.';
    await refused.click(control({ restartConfirm: '' }));
    assert.deepEqual(refused.calls.at(-1), ['preview', preview], 'the preview is loaded again'); assert.equal(refused.state.restartPreview, preview, 'nothing was restarted');
  } finally { refused.dom.remove(); }
  const io = setup({ restartPreview: preview });
  try {
    const editor = io.dom.element('[data-change-for="q-1"]'); editor.hidden = true; editor.innerHTML = '<textarea></textarea>';
    await io.click(control({ restartCancel: '' }));
    assert.equal(io.state.restartPreview, null); assert.equal(editor.hidden, false); assert.deepEqual(io.calls, []);
    io.dom.element('change-q-1').value = '';
    io.state.restartPreview = preview;
    await io.click(control({ restartConfirm: '' })); assert.deepEqual(io.calls, [], 'Confirm needs an answer');
  } finally { io.dom.remove(); }
});

test('rating, a reason and Get a new question send the right action, and each closes its menu', async () => {
  const io = setup();
  try {
    await io.click(control({ qRate: 'good', nodeId: 'n1', questionId: 'q-1' }));
    assert.deepEqual(io.calls.at(-1), ['n1', 'rate-question', { questionId: 'q-1', rating: 'good' }]);
    await io.click(control({ qRate: '', nodeId: 'n1', questionId: 'q-1' }));
    assert.deepEqual(io.calls.at(-1), ['n1', 'rate-question', { questionId: 'q-1', rating: null }], 'clearing a rating sends none');
    assert.equal(io.events.filter(event => event === 'menus closed').length, 2, 'rating closes the menu');
    const button = { textContent: '' }, input = { value: ' too vague ', focus() { io.events.push('reason focus'); } };
    const row = io.dom.element('[data-reason-for="q-1"]'); // The row the menu opens.
    row.hidden = true; row.querySelector = selector => (selector === 'button' ? button : input);
    await io.click(control({ qReason: 'regenerate', questionId: 'q-1' }));
    const opened = io.dom.element('[data-reason-for="q-1"]');
    assert.equal(opened.hidden, false); assert.equal(opened.dataset.action, 'regenerate'); assert.equal(button.textContent, 'Get a new question'); assert.ok(io.events.includes('reason focus'));
    opened.querySelector = () => input;
    const send = control({ sendReason: 'q-1', nodeId: 'n1' }, { closest: selector => (selector === '[data-reason-for]' ? opened : null) });
    await io.click(send);
    assert.deepEqual(io.calls.at(-1), ['n1', 'regenerate-question', { questionId: 'q-1', reason: 'too vague' }]);
    opened.dataset.action = 'bad';
    await io.click(send);
    assert.deepEqual(io.calls.at(-1), ['n1', 'rate-question', { questionId: 'q-1', rating: 'bad', reason: 'too vague' }]);
    assert.equal(send.disabled, false);
  } finally { io.dom.remove(); }
});

test('Help me answer queues research, opens an earlier result without writing when nothing it read changed, and focus stays on the question', async () => {
  const io = setup({ visibleMap: { jobs: [] } });
  try {
    await io.click(control({ qResearch: '', nodeId: 'n1', questionId: 'q-1' }));
    assert.equal(io.calls[0][0], 'api'); assert.match(io.calls[0][1], /^\/maps\/map-1\/reusable\?/); assert.match(io.calls[0][1], /question=q-1/);
    assert.deepEqual(io.calls[1], ['n1', 'request-research', { questionId: 'q-1' }]); assert.equal(io.toasts.length, 1);
    assert.ok(io.dom.focused.includes('#[data-menu="q-1"]'), 'focus stays on the question');
  } finally { io.dom.remove(); }
  const reuse = setup({ visibleMap: { jobs: [{ id: 'job-5', status: 'completed' }] }, helpSeen: new Set(['job-5']) });
  reuse.app.api = async route => { reuse.calls.push(['api', route]); return { jobId: 'job-5' }; };
  try {
    const details = reuse.dom.element('[data-help="job-5"]'); details.open = false; details.innerHTML = '<summary></summary>';
    await reuse.click(control({ qResearch: '', nodeId: 'n1', questionId: 'q-1' }));
    assert.equal(details.open, true); assert.equal(reuse.calls.filter(call => call[1] === 'request-research').length, 0, 'nothing is queued'); assert.equal(reuse.state.helpSeen.has('job-5'), false);
    await reuse.click(control({ reuseAgain: '', nodeId: 'n1', questionId: 'q-1' }));
    assert.deepEqual(reuse.calls.at(-1), ['n1', 'request-research', { questionId: 'q-1' }], 'Ask again always queues anew');
    assert.equal(reuse.calls.filter(call => call[0] === 'api').length, 1, 'and does not ask the server again');
  } finally { reuse.dom.remove(); }
});

test('Dismiss, Bring back and Answer later send their action and speak only when it worked', async () => {
  const io = setup();
  try {
    await io.click(control({ qDismiss: '', nodeId: 'n1', questionId: 'q-1' }));
    assert.deepEqual(io.calls.at(-1), ['n1', 'dismiss-question', { questionId: 'q-1' }]);
    await io.click(control({ qRestore: '', nodeId: 'n1', questionId: 'q-1' }));
    assert.deepEqual(io.calls.at(-1), ['n1', 'restore-question', { questionId: 'q-1' }]);
    const later = control({ answerLater: 'q-1', nodeId: 'n1' });
    await io.click(later); assert.deepEqual(io.calls.at(-1), ['n1', 'answer-later', { questionId: 'q-1' }]); assert.equal(later.disabled, false);
    assert.equal(io.toasts.length, 3);
  } finally { io.dom.remove(); }
  const failing = setup({}, { acts: false });
  try {
    await failing.click(control({ qDismiss: '', nodeId: 'n1', questionId: 'q-1' })); await failing.click(control({ answerLater: 'q-1', nodeId: 'n1' }));
    assert.deepEqual(failing.toasts, []);
  } finally { failing.dom.remove(); }
});
