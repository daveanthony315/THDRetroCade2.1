import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyGamepadHardware,
  decodeGamepadAxisDpad,
  decodePovHatValue,
  formatGamepadInputBinding,
  isFullscreenComboActive,
  resolveGamepadPortRole,
  shouldAutoFullscreenForGamepads,
} from './gamepadHardware.ts';

test('classifyGamepadHardware identifies Twin USB, 2.4 GHz wireless, and standard HID controllers', () => {
  const twin = classifyGamepadHardware(
    'Twin USB Joystick (Vendor: 0810 Product: 0001)',
    '',
  );
  assert.equal(twin.kind, 'twin_usb');
  assert.equal(twin.recommendedProfileId, 'profile_twin_usb');
  assert.equal(twin.isNonStandard, true);

  const dragonRise = classifyGamepadHardware(
    'DragonRise Inc. Generic USB Joystick (Vendor: 0079 Product: 0006)',
    '',
  );
  assert.equal(dragonRise.kind, 'twin_usb');

  const wirelessDinput = classifyGamepadHardware(
    'ShanWan 2.4GHz Wireless Gamepad (Vendor: 2563 Product: 0526)',
    '',
  );
  assert.equal(wirelessDinput.kind, 'wireless_24ghz');
  assert.equal(wirelessDinput.recommendedProfileId, 'profile_24ghz_retro');

  const wirelessXinput = classifyGamepadHardware(
    '8BitDo Ultimate 2.4G Wireless Controller',
    'standard',
  );
  assert.equal(wirelessXinput.kind, 'wireless_24ghz');
  assert.equal(wirelessXinput.recommendedProfileId, 'profile_standard');
  assert.equal(wirelessXinput.isNonStandard, false);

  const vendor24g = classifyGamepadHardware(
    'Controller (Vendor: 2dc8 Product: 3106)',
    'standard',
  );
  assert.equal(vendor24g.kind, 'wireless_24ghz');
});

test('decodePovHatValue decodes 8-way Chrome/Windows HID hat switch and ignores neutral rest value', () => {
  assert.deepEqual(decodePovHatValue(3.2857), {
    up: false,
    down: false,
    left: false,
    right: false,
  });
  assert.deepEqual(decodePovHatValue(-1.0), {
    up: true,
    down: false,
    left: false,
    right: false,
  });
  assert.deepEqual(decodePovHatValue(-0.71428), {
    up: true,
    down: false,
    left: false,
    right: true,
  });
  assert.deepEqual(decodePovHatValue(-0.42857), {
    up: false,
    down: false,
    left: false,
    right: true,
  });
  assert.deepEqual(decodePovHatValue(0.14285), {
    up: false,
    down: true,
    left: false,
    right: false,
  });
  assert.deepEqual(decodePovHatValue(0.71428), {
    up: false,
    down: false,
    left: true,
    right: false,
  });
  assert.deepEqual(decodePovHatValue(1.0), {
    up: true,
    down: false,
    left: true,
    right: false,
  });
});

test('decodeGamepadAxisDpad reads left stick, POV hat axes[9], and Linux/Android hat axes[6]/axes[7]', () => {
  // Primary stick with deadzone
  assert.deepEqual(decodeGamepadAxisDpad([0.1, -0.2], 'standard', 0.42), {
    up: false,
    down: false,
    left: false,
    right: false,
  });
  assert.deepEqual(decodeGamepadAxisDpad([-0.8, 0.9], 'standard', 0.42), {
    up: false,
    down: true,
    left: true,
    right: false,
  });

  // Twin USB POV Hat on axes[9]
  const twinAxes = [0, 0, 0, 0, 0, 0, 0, 0, 0, -0.42857];
  assert.deepEqual(decodeGamepadAxisDpad(twinAxes, '', 0.42), {
    up: false,
    down: false,
    left: false,
    right: true,
  });

  // Linux/Android Hat X/Y on axes[6]/axes[7]
  const linuxHatAxes = [0, 0, 0, 0, 0, 0, -1, -1];
  assert.deepEqual(decodeGamepadAxisDpad(linuxHatAxes, '', 0.42), {
    up: true,
    down: false,
    left: true,
    right: false,
  });
});

test('resolveGamepadPortRole pairs Twin USB pads to P1 and P2 and respects mirror mode and overrides', () => {
  assert.equal(resolveGamepadPortRole(0, [0, 1], {}, false), 'p1');
  assert.equal(resolveGamepadPortRole(1, [0, 1], {}, false), 'p2');
  assert.equal(
    resolveGamepadPortRole(0, [0, 1], { 0: 'p2', 1: 'p1' }, false),
    'p2',
  );
  assert.equal(
    resolveGamepadPortRole(1, [0, 1], { 0: 'p2', 1: 'p1' }, false),
    'p1',
  );
  assert.equal(resolveGamepadPortRole(1, [0, 1], {}, true), 'mirror_p1');
  assert.equal(
    formatGamepadInputBinding(2, { index: 0, direction: -1 }),
    'Axis 0 (-)',
  );
  assert.equal(formatGamepadInputBinding(9), 'Button 9');
});

test('shouldAutoFullscreenForGamepads and isFullscreenComboActive handle 2.4 GHz fullscreen rules', () => {
  assert.equal(
    shouldAutoFullscreenForGamepads(
      [{ role: 'p1', hardwareKind: 'wireless_24ghz' }],
      true,
    ),
    true,
  );
  assert.equal(
    shouldAutoFullscreenForGamepads(
      [{ role: 'off', hardwareKind: 'wireless_24ghz' }],
      true,
    ),
    false,
  );
  assert.equal(
    shouldAutoFullscreenForGamepads(
      [{ role: 'p1', hardwareKind: 'wireless_24ghz' }],
      false,
    ),
    false,
  );
  assert.equal(shouldAutoFullscreenForGamepads([], true), false);

  assert.equal(isFullscreenComboActive(new Set(['SELECT', 'R1'])), true);
  assert.equal(isFullscreenComboActive(new Set(['SELECT', 'START'])), false);
  assert.equal(isFullscreenComboActive(new Set(['R1'])), false);
});
