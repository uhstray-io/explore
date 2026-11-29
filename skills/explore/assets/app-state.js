// @ts-check
// The page's state (UICODE-10, #218): every field, its default and the module that writes it. The object is sealed, so
// assigning a field that is not declared here throws (modules run in strict mode) instead of quietly adding one.
// Nested maps (drafts, editors, positions, outsideSeen, prefilled) stay open.
//
// Kept outside on purpose, because only one module reads each: the drag in flight and the click that ends it
// (canvas-pointer.js), the create dialog's opening count (create-map.js), the poll timer and the change queue
// (sync.js), the toast's timer and held messages (toast.js), and History's open state, step and versions
// (history-panel.js).
export function createState({ helpSeen = new Set() } = {}) {
  return Object.seal({
    // The workspace and the open map.
    maps: [], // sync.js: the map list, archived maps included.
    mapsLoaded: false, // sync.js: the list has been read once.
    bridge: {}, // sync.js: who listens for work, as the server reports it.
    contributor: null, // app.js: the Git user name answers are attributed to.
    openVersion: 0, // routing.js, app.js: counts map openings, so a reply for a map the user has left is dropped.
    map: null, // routing.js, sync.js: the open map as saved, or the example.
    example: false, // app.js: the open map is the example, which lives in this tab only.
    visibleMap: null, // app.js: the map as shown, a growth step or saved version while History previews one.
    mutating: false, // sync.js: a change is being saved.
    mutations: 0, // sync.js: changes saved from this tab, so a fetch never replaces a newer save.
    refreshing: null, // sync.js: the refresh in flight, which later callers wait for.
    outsideSeen: {}, // sync.js, routing.js: per map, the outside change (a pull) already announced.
    // Connection (connection-view.js).
    offline: false, // the server cannot be reached.
    cut: false, // this tab cannot use the server: offline, or its token is stale.
    bannerShown: false, // the offline banner was announced once already.
    // Git status (git-status.js).
    gitStatus: null, // the latest check: map, time and value.
    gitTimer: null, // the check waiting for its turn.
    gitRequest: 0, // counts checks, so only the latest reply shows.
    // Selection and the canvas.
    selected: null, // selection.js: the chosen idea.
    branchFocus: null, // folds.js: the branch shown alone, if any.
    view: null, // folds.js: which ideas are shown, and how many each one hides.
    positions: {}, // app.js, canvas-pointer.js: where each idea sits.
    domains: {}, // app.js: each idea's branch colour.
    baseGraph: null, // app.js: the automatic layout of the shown map.
    liveLayout: null, // app.js: the live map's layout, kept as ideas arrive (#216).
    graphKey: null, // app.js: the ideas and parents the layout was made for.
    layoutMap: null, // app.js: the map the last render laid out.
    layoutCount: 0, // app.js: how many ideas it had.
    x: 0, // canvas-camera.js: the view's pan,
    y: 0,
    scale: 1, // and zoom.
    overview: false, // canvas-camera.js: the view shows the whole map, so a resize fits it again.
    detail: null, // canvas-camera.js: the zoom's detail level (far, standard, near).
    // The overview and History.
    filter: null, // overview-panel.js: the open filter.
    overviewList: null, // overview-panel.js: the list last written, compared instead of reading innerHTML back.
    historySource: null, // history-panel.js: the map History shows the past of.
    historyStep: null, // history-panel.js: the growth step or version shown; null is live.
    versionPreview: null, // history-panel.js: the saved version shown.
    versionChoice: null, // history-panel.js: what restoring or undoing the shown version would do.
    // The inspector.
    drafts: {}, // detail-panel.js and the inspector's click modules: text the user has typed and not saved.
    prefilled: {}, // selection.js: Add a direction text filled in from a hypothesis, per idea.
    editors: {}, // detail-panel.js, idea-editors.js: which editors the user opened or closed, per idea.
    pendingAnswers: null, // detail-panel.js: answers being saved, shown as answered already.
    detailDeferred: false, // detail-panel.js: a redraw waits while the user types or has a ⋯ menu open.
    doneWhenEditing: null, // done-when.js: the idea whose success criteria are being edited.
    whatIf: null, // alternatives.js: the question whose Try a different answer is open.
    reviewing: null, // app.js: walking through flagged findings.
    restartPreview: null, // question-clicks.js: what restarting from an answer would delete.
    showAllQuestions: false, // question-clicks.js: every open question shows, not one at a time.
    linkFallbackFor: null, // app.js: the idea whose link is shown to copy by hand.
    helpSeen, // app.js: agent help already seen, remembered in this browser.
  });
}

// What belongs to the map on screen: leaving it, for another map, the example or the start page, clears all of these.
const perMap = { branchFocus: null, filter: null, reviewing: null, restartPreview: null, historySource: null, historyStep: null, versionPreview: null, versionChoice: null };
export function resetMapView(state) { Object.assign(state, perMap); }
