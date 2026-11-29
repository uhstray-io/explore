import test from 'node:test';
import assert from 'node:assert/strict';
import { wheelGesture, pinchTracker } from '../skills/explore/assets/canvas-gestures.js';

// #158 (owner decision): a plain wheel or two-finger scroll pans; Ctrl or ⌘ with the wheel, and a pinch, zoom.
const wheel = extra => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, ...extra });

test('a scroll pans the view the other way, in both directions, in pixels', () => {
  assert.deepEqual(wheelGesture(wheel({ deltaX: 12, deltaY: -30 })), { pan: { dx: -12, dy: 30 } });
  assert.deepEqual(wheelGesture(wheel({ deltaY: 3, deltaMode: 1 })), { pan: { dx: -0, dy: -48 } }, 'lines');
  assert.deepEqual(wheelGesture(wheel({ deltaY: 1, deltaMode: 2 })), { pan: { dx: -0, dy: -400 } }, 'pages');
});

test('Ctrl or ⌘ with the wheel zooms, in, out and in proportion, never by a huge jump', () => {
  for (const key of ['ctrlKey', 'metaKey']) {
    assert.ok(wheelGesture(wheel({ deltaY: -100, [key]: true })).zoom > 1, `${key} zooms in`);
    assert.ok(wheelGesture(wheel({ deltaY: 100, [key]: true })).zoom < 1, `${key} zooms out`);
  }
  const small = wheelGesture(wheel({ deltaY: -2, ctrlKey: true })).zoom, large = wheelGesture(wheel({ deltaY: -60, ctrlKey: true })).zoom;
  assert.ok(small > 1 && small < large, 'a trackpad pinch step zooms a little');
  assert.equal(wheelGesture(wheel({ deltaY: -100000, ctrlKey: true })).zoom, wheelGesture(wheel({ deltaY: -250, ctrlKey: true })).zoom);
  assert.ok(Math.abs(wheelGesture(wheel({ deltaY: -100, ctrlKey: true })).zoom * wheelGesture(wheel({ deltaY: 100, ctrlKey: true })).zoom - 1) < 1e-12, 'in then out returns');
});

test('two fingers zoom about their midpoint and pan as it moves; one finger is not a pinch', () => {
  const pinch = pinchTracker(), at = (pointerId, clientX, clientY) => ({ pointerId, clientX, clientY });
  pinch.down(at(1, 100, 100));
  assert.equal(pinch.pinching(), false); assert.equal(pinch.move(at(1, 110, 100)), null);
  pinch.down(at(2, 210, 100)); assert.equal(pinch.pinching(), true);
  assert.deepEqual(pinch.move(at(2, 310, 100)), { factor: 2, x: 210, y: 100, dx: 50, dy: 0 });
  assert.equal(pinch.move(at(9, 0, 0)), null, 'a pointer that never went down');
  pinch.up(at(2)); assert.equal(pinch.pinching(), false); assert.equal(pinch.touching(), true);
  assert.equal(pinch.move(at(1, 120, 100)), null);
  pinch.up(at(1)); assert.equal(pinch.touching(), false);
});
