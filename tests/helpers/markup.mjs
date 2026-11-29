// Small readers for index.html and the stylesheet (TEST-13, #311), so tests check what an element or rule does rather
// than how its source text is spelled: attribute order, spacing and line breaks do not matter.
import { readFile } from 'node:fs/promises';

// index.html as one run of markup: a line break and its indent read as one space, which is what the browser sees too.
// Tests that match the page's source text read it through here, so wrapping a long line never changes what they check.
// The whole page is one line, so an assertion that relies on lines, or on `.` or `[\s\S]*` staying inside one element,
// must first cut that element out with elementHtml() (or innerHtmlById) and match inside the slice.
export async function readPage(file = 'index.html') {
  return (await readFile(new URL(`../../skills/explore/assets/${file}`, import.meta.url), 'utf8')).replace(/\s*\n\s*/g, ' ');
}
// The element that starts with this exact opening tag, through its matching closing tag (div nesting counted).
export function elementHtml(html, openingTag) {
  const start = html.indexOf(openingTag);
  if (start < 0) throw new Error(`No ${openingTag} in the page`);
  const tag = /^<([a-z][\w-]*)/i.exec(openingTag)[1];
  const tags = new RegExp(`<(/?)${tag}(\\s[^>]*)?>`, 'gi'); tags.lastIndex = start;
  let depth = 0;
  for (let match; (match = tags.exec(html));) {
    depth += match[1] ? -1 : 1;
    if (!depth) return html.slice(start, match.index + match[0].length);
  }
  throw new Error(`No closing tag for ${openingTag}`);
}

// The attributes of the element with this id, as a Map of name to value ('' for a bare attribute such as `hidden`),
// plus its tag name. Throws when no element has the id.
export function elementById(html, id) {
  const tag = [...html.matchAll(/<([a-z][\w-]*)(\s[^>]*)?>/gi)].find(([, , attributes = '']) => attributesOf(attributes).get('id') === id);
  if (!tag) throw new Error(`No element with id="${id}"`);
  return { tag: tag[1].toLowerCase(), attributes: attributesOf(tag[2] ?? '') };
}
// The markup between the element with this id's opening tag and its matching closing tag.
export function innerHtmlById(html, id) {
  const { tag } = elementById(html, id);
  const start = [...html.matchAll(new RegExp(`<${tag}(\\s[^>]*)?>`, 'gi'))].find(match => attributesOf(match[1] ?? '').get('id') === id);
  let depth = 1, at = start.index + start[0].length;
  const tags = new RegExp(`<(/?)${tag}(\\s[^>]*)?>`, 'gi'); tags.lastIndex = at;
  for (let match; (match = tags.exec(html));) {
    depth += match[1] ? -1 : 1;
    if (!depth) return html.slice(at, match.index);
  }
  throw new Error(`No closing tag for id="${id}"`);
}
function attributesOf(text) {
  return new Map([...text.matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)].map(([, name, double, single, bare]) => [name.toLowerCase(), double ?? single ?? bare ?? '']));
}

// The stylesheet's rules, innermost first inside @media and @supports blocks: each with its selectors, normalised
// (single spaces, none around combinators or commas), and its declarations as a Map of property to value.
export function cssRules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => !selector.trim().startsWith('@')).map(([, selector, body]) => ({
    selectors: selector.split(/,(?![^(]*\))/).map(normaliseSelector),
    declarations: new Map(body.split(';').map(part => part.split(':')).filter(([property, ...value]) => property.trim() && value.length)
      .map(([property, ...value]) => [property.trim(), value.join(':').trim()])),
  }));
}
export const normaliseSelector = selector => selector.trim().replace(/\s+/g, ' ').replace(/\s*([>+~,])\s*/g, '$1');
// The rules that name this selector (normalised the same way), in stylesheet order.
export const rulesFor = (css, selector) => cssRules(css).filter(rule => rule.selectors.includes(normaliseSelector(selector)));
// The value a selector's last rule in the sheet gives a property, or undefined.
export const declared = (css, selector, property) => rulesFor(css, selector).map(rule => rule.declarations.get(property)).filter(value => value !== undefined).at(-1);
