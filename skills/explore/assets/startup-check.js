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
  window.addEventListener('error', function (event) { note(event.message || (event.error && event.error.message) || 'a file did not load'); }, true);
  window.addEventListener('unhandledrejection', function (event) { var reason = event.reason; note(reason && reason.message ? reason.message : reason); });
  window.setTimeout(function () { waited = true; check(); }, 5000);
}());
