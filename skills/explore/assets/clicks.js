// @ts-check
// One route for the page's clicks (UICODE-22). Each feature registers the `data-` attributes its controls carry, with
// a handler for each; a click goes to the nearest element, from the click's target up, that carries a registered
// attribute. Two features can never claim the same attribute: registering one twice throws, naming both owners.
export function createClickRegistry() {
  const routes = new Map(); // attribute -> { owner, handler }
  function register(owner, handlers) {
    for (const [attribute, handler] of Object.entries(handlers)) {
      if (!attribute.startsWith('data-')) throw new Error(`${owner} can register only data- attributes, not ${attribute}.`);
      const earlier = routes.get(attribute);
      if (earlier) throw new Error(`${attribute} is already handled by ${earlier.owner}, so ${owner} cannot handle it too.`);
      routes.set(attribute, { owner, handler });
    }
  }
  // The nearest element carrying a registered attribute, and its handler. On one element, the attribute registered
  // first wins.
  function route(target) {
    for (let element = target; element?.hasAttribute; element = element.parentElement) {
      for (const [attribute, { handler }] of routes) if (element.hasAttribute(attribute)) return { element, handler };
    }
    return null;
  }
  // Calls the handler with the event and the element that carries its attribute. Resolves true when one handled it.
  async function dispatch(event) {
    const found = route(event.target);
    if (!found) return false;
    await found.handler(event, found.element);
    return true;
  }
  return { register, dispatch };
}

// One handler for several attributes: for a feature whose click function already tells its own controls apart.
export const clickMap = (attributes, handler) => Object.fromEntries(attributes.map(attribute => [attribute, handler]));
