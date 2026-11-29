// A browser token for a test server, got the way the page gets one (SEC-9, #186): trade a launch link's code at
// /api/session. Tests that take the user's actions over HTTP use it, since the agent's token (`app.token`) takes only
// the agent's own (#145).
export async function browserToken(app) {
  const code = new URL(app.launch()).hash.slice('#k='.length);
  const response = await fetch(`${app.address}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
  if (!response.ok) throw new Error(`No browser token: ${response.status}`);
  return (await response.json()).token;
}
