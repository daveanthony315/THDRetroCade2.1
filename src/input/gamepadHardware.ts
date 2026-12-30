export type GamepadHardwareKind =
  | 'twin_usb'
  | 'wireless_24ghz'
  | 'standard_hid'
  | 'generic_hid';

export type GamepadPortRole = 'p1' | 'p2' | 'mirror_p1' | 'off';

export interface GamepadAxisBinding {
  index: number;
  direction: -1 | 1;
}

export interface GamepadHardwareClassification {
  kind: GamepadHardwareKind;
  badgeLabel: string;
  recommendedProfileId: string;
  isNonStandard: boolean;
}

export interface GamepadDpadState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export interface GamepadSnapshotLike {
  index: number;
  id: string;
  mapping: string;
  buttons: ReadonlyArray<{ pressed: boolean; value: number }>;
  axes: ReadonlyArray<number>;
}

const TWIN_USB_PATTERNS = [
  /twin\s*usb/i,
  /dual\s*usb/i,
  /2\s*in\s*1/i,
  /dragonrise/i,
  /microntek/i,
  /zero\s*delay/i,
  /vendor:\s*0810/i,
  /0810[:_-]0001/i,
  /0810[:_-]e501/i,
  /vendor:\s*0079/i,
  /0079[:_-]0006/i,
  /0079[:_-]0011/i,
  /generic\s*usb\s*joystick/i,
  /usb\s*network\s*joystick/i,
  /usb\s*vibration\s*joystick/i,
  /ps\(r\)\s*gamepad/i,
];

const WIRELESS_24GHZ_PATTERNS = [
  /2\.4\s*g(?:hz)?/i,
  /2\.4g/i,
  /\b2\.4\b/i,
  /\brf\b/i,
  /dongle/i,
  /shanwan/i,
  /retro-?bit/i,
  /8bitdo/i,
  /f710/i,
  /wireless\s*(?:gamepad|controller|joystick|receiver|dongle)/i,
  /usb\s*receiver/i,
  /gamesir/i,
  /easysmx/i,
  /gulikit/i,
  /flydigi/i,
  /betop/i,
  /qrd/i,
  /x-?box\s*360\s*wireless/i,
  /vendor:\s*2dc8/i,
  /vendor:\s*2563/i,
  /045e[:_-]0291/i,
  /045e[:_-]0719/i,
  /usb\s*gamepad/i,
  /usb,\s*2-axis/i,
];

/**
 * Classifies a Web Gamepad / Android HID controller ID to recognize
 * Twin USB dual adapters, 2.4 GHz wireless dongles, and standard HID controllers.
 */
export function classifyGamepadHardware(
  id: string,
  mapping: string,
): GamepadHardwareClassification {
  const cleanId = (id || '').trim();
  const isStandard = mapping === 'standard';

  if (TWIN_USB_PATTERNS.some((re) => re.test(cleanId))) {
    return {
      kind: 'twin_usb',
      badgeLabel: 'Twin USB / Dual HID',
      recommendedProfileId: isStandard ? 'profile_standard' : 'profile_twin_usb',
      isNonStandard: !isStandard,
    };
  }

  if (WIRELESS_24GHZ_PATTERNS.some((re) => re.test(cleanId))) {
    return {
      kind: 'wireless_24ghz',
      badgeLabel: '2.4 GHz Wireless',
      recommendedProfileId: isStandard
        ? 'profile_standard'
        : 'profile_24ghz_retro',
      isNonStandard: !isStandard,
    };
  }

  if (isStandard) {
    return {
      kind: 'standard_hid',
      badgeLabel: 'Standard HID',
      recommendedProfileId: 'profile_standard',
      isNonStandard: false,
    };
  }

  return {
    kind: 'generic_hid',
    badgeLabel: 'USB / HID Gamepad',
    recommendedProfileId: 'profile_24ghz_retro',
    isNonStandard: true,
  };
}

/**
 * Decodes Chrome/Linux/Windows 8-way POV hat values commonly exposed on axes[9]
 * by Twin USB (Microntek/DragonRise) and 2.4 GHz D-Input wireless dongles.
 *
 * W3C/Chrome HID hat mapping:
 *  -1.000 = Up          -0.714 = Up-Right   -0.428 = Right   -0.143 = Down-Right
 *  +0.143 = Down        +0.428 = Down-Left  +0.714 = Left    +1.000 = Up-Left
 *  > 1.15 (typically 3.2857) = Neutral / Centered
 */
export function decodePovHatValue(hatValue: number): GamepadDpadState {
  const state: GamepadDpadState = {
    up: false,
    down: false,
    left: false,
    right: false,
  };

  if (!Number.isFinite(hatValue) || hatValue < -1.1 || hatValue > 1.1) {
    return state;
  }

  // Snap to nearest 8-way octant in [-1, +1] (step = 2/7 ≈ 0.285714)
  const step = Math.round(((hatValue + 1) / 2) * 7);
  switch (step) {
    case 0: // -1.000 -> Up
      state.up = true;
      break;
    case 1: // -0.714 -> Up-Right
      state.up = true;
      state.right = true;
      break;
    case 2: // -0.428 -> Right
      state.right = true;
      break;
    case 3: // -0.143 -> Down-Right
      state.down = true;
      state.right = true;
      break;
    case 4: // +0.143 -> Down
      state.down = true;
      break;
    case 5: // +0.428 -> Down-Left
      state.down = true;
      state.left = true;
      break;
    case 6: // +0.714 -> Left
      state.left = true;
      break;
    case 7: // +1.000 -> Up-Left
      state.up = true;
      state.left = true;
      break;
    default:
      break;
  }

  return state;
}

/**
 * Decodes D-Pad directions from all common USB, 2.4 GHz wireless, and Twin USB layouts:
 *  - Left analog stick / digital USB D-Pad axes (axes[0], axes[1])
 *  - 2-axis HID hat switch (axes[6], axes[7] on Linux/Android, or axes[4], axes[5] on 6-axis pads)
 *  - 8-way POV hat switch on axes[9] (Chrome/Windows Twin USB & D-Input 2.4 GHz)
 */
export function decodeGamepadAxisDpad(
  axes: ReadonlyArray<number>,
  mapping: string,
  deadzone = 0.42,
): GamepadDpadState {
  const dz = Math.max(0.15, Math.min(0.85, deadzone));
  let up = false;
  let down = false;
  let left = false;
  let right = false;

  // 1. Primary X/Y axis (Left stick on standard/analog pads; primary D-Pad on 2.4 GHz / USB SNES & Twin USB pads)
  if (axes.length >= 2) {
    const x = axes[0] ?? 0;
    const y = axes[1] ?? 0;
    if (x < -dz) left = true;
    if (x > dz) right = true;
    if (y < -dz) up = true;
    if (y > dz) down = true;
  }

  // Non-standard HID controllers (Twin USB, 2.4 GHz D-Input, DragonRise, ShanWan)
  // frequently route their D-Pad through a POV hat axis or secondary hat axis pair.
  if (mapping !== 'standard') {
    // 2. Chrome/Windows 8-way POV hat switch at axes[9]
    if (axes.length >= 10) {
      const pov = decodePovHatValue(axes[9]);
      up = up || pov.up;
      down = down || pov.down;
      left = left || pov.left;
      right = right || pov.right;
    }

    // 3. Linux/Android 2-axis Hat X/Y at axes[6] & axes[7]
    if (axes.length >= 8) {
      const hx = axes[6] ?? 0;
      const hy = axes[7] ?? 0;
      if (Math.abs(hx) <= 1.05 && Math.abs(hy) <= 1.05) {
        if (hx < -0.55) left = true;
        if (hx > 0.55) right = true;
        if (hy < -0.55) up = true;
        if (hy > 0.55) down = true;
      }
    } else if (axes.length === 6) {
      // Some 6-axis 2.4 GHz D-Input / Twin USB pads expose Hat X/Y on axes[4] & axes[5]
      const hx = axes[4] ?? 0;
      const hy = axes[5] ?? 0;
      if (Math.abs(hx) > 0.7 && Math.abs(hx) <= 1.05) {
        if (hx < -0.7) left = true;
        if (hx > 0.7) right = true;
      }
      if (Math.abs(hy) > 0.7 && Math.abs(hy) <= 1.05) {
        if (hy < -0.7) up = true;
        if (hy > 0.7) down = true;
      }
    }
  }

  return { up, down, left, right };
}

/**
 * Resolves the default player role for a connected gamepad index when the user has not
 * explicitly overridden it. Automatically pairs Twin USB / dual 2.4 GHz controllers to P1 & P2.
 */
export function resolveGamepadPortRole(
  padIndex: number,
  connectedIndices: ReadonlyArray<number>,
  overrides: Readonly<Record<number, GamepadPortRole>>,
  mirrorAllToP1 = false,
): GamepadPortRole {
  if (mirrorAllToP1) {
    return overrides[padIndex] === 'off' ? 'off' : 'mirror_p1';
  }
  const explicit = overrides[padIndex];
  if (explicit) return explicit;

  const sorted = [...connectedIndices].sort((a, b) => a - b);
  const slot = sorted.indexOf(padIndex);
  if (slot === 0) return 'p1';
  if (slot === 1) return 'p2';
  return 'mirror_p1';
}

export function formatGamepadInputBinding(
  buttonIndex: number,
  axis?: GamepadAxisBinding,
): string {
  if (axis) {
    return `Axis ${axis.index} (${axis.direction < 0 ? '-' : '+'})`;
  }
  return `Button ${buttonIndex}`;
}

export interface FullscreenEligibleGamepad {
  role: GamepadPortRole;
  hardwareKind: GamepadHardwareKind;
}

/**
 * Determines whether full-screen emulation should engage automatically for connected controllers.
 * Works for 2.4 GHz wireless dongles (in both D-Input and X-Input modes), Twin USB adapters,
 * and standard HID gamepads whenever at least one active (non-disabled) pad is connected.
 */
export function shouldAutoFullscreenForGamepads(
  pads: ReadonlyArray<FullscreenEligibleGamepad>,
  autoFullscreenEnabled: boolean,
): boolean {
  if (!autoFullscreenEnabled) return false;
  return pads.some((pad) => pad.role !== 'off');
}

/**
 * Returns true when the couch-friendly controller hotkey (SELECT + R1) is held simultaneously
 * to toggle full-screen emulation without needing a keyboard or mouse.
 */
export function isFullscreenComboActive(
  controls: ReadonlySet<string>,
): boolean {
  return controls.has('SELECT') && controls.has('R1');
}
