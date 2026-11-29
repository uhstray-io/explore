// The app's type scale (#244): text is sized in rem, so it follows the browser's font-size setting, and no text is
// smaller than 12 px (0.75rem) at the default setting. Returns each declaration that breaks either rule, with its line.
const minimumRem = 0.75;
export function typeScaleProblems(css) {
  const problems = [], tokens = {};
  for (const [, name, value] of css.matchAll(/--(text-[\w-]+):\s*([^;}]+)/g)) tokens[name] = value.trim();
  const lines = css.split('\n');
  for (const [index, line] of lines.entries()) {
    for (const [declaration, property, value] of line.matchAll(/(?<![\w-])(font-size|font):([^;}]+)/g)) {
      if (value.trim() === 'inherit') continue;
      // The font shorthand's size is the token before an optional /line-height and the family.
      const size = property === 'font-size' ? value.replace(/!important/, '').trim() : value.match(/(?:^|\s)((?:calc|clamp|var)\([^)]*\)+|[\d.]+[a-z%]+)(?=\/|\s)/)?.[1];
      if (!size) { problems.push(`line ${index + 1}: cannot read the size in ${declaration}`); continue; }
      if (/\d(px|pt)\b/.test(size)) { problems.push(`line ${index + 1}: ${declaration} is not in rem`); continue; }
      // A text token, a rem length, or the first rem of calc() or clamp() (clamp's lower bound). Anything else (em, %,
      // a keyword such as smaller, another variable) cannot be checked, so it is reported rather than passed.
      const token = size.match(/^var\(--(text-[\w-]+)\)$/)?.[1];
      const rem = parseFloat(token ? tokens[token] : size.match(/^(?:calc|clamp)\(\s*([\d.]+)rem\b/)?.[1] ?? size.match(/^([\d.]+)rem$/)?.[1]);
      if (Number.isNaN(rem)) problems.push(`line ${index + 1}: cannot read the size in ${declaration}`);
      else if (rem < minimumRem) problems.push(`line ${index + 1}: ${declaration} is below 0.75rem (12 px)`);
    }
  }
  return problems;
}
