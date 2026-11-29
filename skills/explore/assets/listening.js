// @ts-check
// How long the agent keeps listening for work (K1). Shared by the server, which reports it in every idle
// response, and the browser, where the user chooses it. An agent waits only while its session stays open.
export const listenChoices = [2, 10, 30, 60];
export const defaultListenMinutes = 2;
// The longest one `next` poll waits, in seconds (AGENT-12); a longer request waits this long and says so.
export const maxWaitSeconds = 300;
// A shared setting's refused value (400), for every setting's `validate` (this one and the label density).
export class SettingProblem extends Error { constructor(message) { super(message); this.status = 400; } }
// The shared setting, built into every registry: listenMinutes in ideas/settings.json.
export const listenSetting = { default: defaultListenMinutes, validate: value => {
  if (!listenChoices.includes(value)) throw new SettingProblem(`Keep listening for ${listenChoices.slice(0, -1).join(', ')} or ${listenChoices.at(-1)} minutes.`);
  return value;
} };

// What the page says once a branch can continue (UX-23): it promises that the branch continues only while an agent
// listens for this map. The localhost UI never runs research itself.
export const continueText = listening => listening ? 'Your agent will continue this branch.' : 'The branch is queued; connect your agent to continue it.';
export const answerSavedText = ({ continues, listening }) => continues ? `Answer saved. ${continueText(listening)}` : 'Answer saved.';
// Whether the bridge the server reports has an agent listening for this map: any map when it names no scopes, or a
// scope for this map or for every map (mapId null). With no map, any listener counts.
export function listensFor(bridge, mapId) {
  return Boolean(bridge.listening && (!mapId || !Array.isArray(bridge.scopes) || bridge.scopes.some(scope => scope.listening && (scope.mapId === null || scope.mapId === mapId))));
}

// A listener's state, counted from its last activity: the last job handed to it, or the last saved change to
// a map it covers. It keeps listening until a whole window passes without either.
export function listenStatus({ windowMinutes, lastActivity, now }) {
  const idleSeconds = Math.max(0, Math.floor((now - lastActivity) / 1000));
  return { windowMinutes, idleSeconds, keepListening: idleSeconds < windowMinutes * 60 };
}
