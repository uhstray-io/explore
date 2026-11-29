// @ts-nocheck
// Says so when Explore cannot start in this browser (UICODE-20, #228). A classic script loaded before app.js and
// written without modern syntax, so it runs where app.js cannot. app.js marks the page data-started when its module
// runs and data-ready once it has connected and shown its first view. If the page is not ready 5 seconds after load and either
// the module never ran or an error was thrown, the connection label says the browser is the likely cause, with the
// first error. A module that runs but cannot reach the server is left to the app's own connection messages.
(function () {
  var firstError = '', waited = false;
  var message = 'Explore could not start in this browser. Use a current version of Chrome, Edge, Firefox or Safari.';
  function check() {
    var root = document.documentElement;
    if (!waited || root.getAttribute('data-ready')) return;
    if (root.getAttribute('data-started') && !firstError) return;
    var label = document.querySelector('#bridge-status span');
    if (label) label.textContent = message + (firstError ? ' (' + firstError + ')' : '');
  }
  function note(text) {
    if (!firstError && text) firstError = String(text).slice(0, 200);
    check();
  }
  // A script error, or a script file that did not load. Other files that fail (an image in findings) are not the browser.
  window.addEventListener('error', function (event) {
    var target = event.target;
    if (target && target !== window && target.tagName !== 'SCRIPT') return;
    note(event.message || (event.error && event.error.message) || 'a script did not load');
  }, true);
  // A rejection once the module runs is the app's own (a fetch while connecting), which it explains itself.
  window.addEventListener('unhandledrejection', function (event) {
    if (document.documentElement.getAttribute('data-started')) return;
    var reason = event.reason; note(reason && reason.message ? reason.message : reason);
  });
  window.setTimeout(function () { waited = true; check(); }, 5000);
}());
