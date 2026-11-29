// @ts-check
// Ways to put something away (#158): a click on a dialog's backdrop, and Escape or a click elsewhere for a tooltip.

const inside = (box, event) => event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
// Text the user typed into a dialog and has not saved: a stray click must not put it out of sight. Search boxes and the
// command palette's query are not drafts.
const typedText = dialog => [...dialog.querySelectorAll('textarea, input:not([type]), input[type="text"]')]
  .some(field => !field.readOnly && !field.disabled && field.getAttribute('role') !== 'combobox' && field.value !== field.defaultValue);

// A click on the backdrop of an open dialog closes it, like Escape. The backdrop's events go to the dialog element
// itself, outside its box; the press and the release must both be there, so selecting text inside and letting go
// outside closes nothing.
export function closeOnBackdrop(root = document) {
  let pressed = null;
  const onBackdrop = event => event.target?.tagName === 'DIALOG' && event.target.open && !inside(event.target.getBoundingClientRect(), event);
  root.addEventListener('pointerdown', event => { pressed = onBackdrop(event) ? event.target : null; });
  root.addEventListener('click', event => {
    const dialog = pressed; pressed = null;
    if (!dialog || dialog !== event.target || !onBackdrop(event) || typedText(dialog)) return;
    dialog.close();
  });
}

// A tooltip shown on hover or focus (CSS) that a click or tap also shows, and Escape hides wherever the pointer or
// focus is, without moving either (WCAG 1.4.13). `wrap` holds the control and its tooltip.
export function dismissibleTooltip(wrap, root = document) {
  const reset = () => wrap.classList.remove('tooltip-open', 'tooltip-dismissed');
  wrap.addEventListener('click', () => { wrap.classList.remove('tooltip-dismissed'); wrap.classList.add('tooltip-open'); });
  wrap.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') reset(); });
  wrap.addEventListener('focusout', event => { if (!wrap.contains(event.relatedTarget)) reset(); });
  root.addEventListener('click', event => { if (!wrap.contains(event.target)) reset(); });
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !(wrap.matches(':hover') || wrap.contains(root.activeElement) || wrap.classList.contains('tooltip-open'))) return;
    wrap.classList.remove('tooltip-open'); wrap.classList.add('tooltip-dismissed');
  });
}
