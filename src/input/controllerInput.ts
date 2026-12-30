import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ClassicArcadeGamepad,
  isNativeAndroid,
  NativeAndroidController,
} from '../platform/androidBridge';
import {
  classifyGamepadHardware,
  decodeGamepadAxisDpad,
  GamepadAxisBinding,
  GamepadHardwareKind,
  GamepadPortRole,
  resolveGamepadPortRole,
} from './gamepadHardware';

export type { GamepadAxisBinding, GamepadHardwareKind, GamepadPortRole };

export enum ArcadeControl {
  DPAD_UP = 'DPAD_UP',
  DPAD_DOWN = 'DPAD_DOWN',
  DPAD_LEFT = 'DPAD_LEFT',
  DPAD_RIGHT = 'DPAD_RIGHT',
  BUTTON_A = 'BUTTON_A',
  BUTTON_B = 'BUTTON_B',
  BUTTON_X = 'BUTTON_X',
  BUTTON_Y = 'BUTTON_Y',
  L1 = 'L1',
  R1 = 'R1',
  L2 = 'L2',
  R2 = 'R2',
  START = 'START',
  SELECT = 'SELECT',
}

export interface ControlBinding {
  control: ArcadeControl;
  label: string;
  group: 'D-Pad' | 'Face Buttons' | 'Shoulders' | 'System';
  keyboardCode: string;
  gamepadButtonIndex: number;
  gamepadAxis?: GamepadAxisBinding;
  androidKeyCodeName: string;
  androidKeyCode: number;
}

export interface ControllerProfile {
  id: string;
  name: string;
  bindings: ControlBinding[];
}

export interface GamepadSettings {
  deadzone: number;
  mirrorAllToP1: boolean;
  autoFullscreenOnController: boolean;
  portOverrides: Record<number, GamepadPortRole>;
}

export type RawGamepadInputCapture =
  | { type: 'button'; buttonIndex: number; padIndex: number }
  | { type: 'axis'; axis: GamepadAxisBinding; padIndex: number };

export const DEFAULT_GAMEPAD_SETTINGS: GamepadSettings = {
  deadzone: 0.42,
  mirrorAllToP1: false,
  autoFullscreenOnController: true,
  portOverrides: {},
};

export const DEFAULT_CONTROL_BINDINGS: ControlBinding[] = [
  {
    control: ArcadeControl.DPAD_UP,
    label: 'D-Pad Up',
    group: 'D-Pad',
    keyboardCode: 'ArrowUp',
    gamepadButtonIndex: 12,
    androidKeyCodeName: 'KEYCODE_DPAD_UP',
    androidKeyCode: 19,
  },
  {
    control: ArcadeControl.DPAD_DOWN,
    label: 'D-Pad Down',
    group: 'D-Pad',
    keyboardCode: 'ArrowDown',
    gamepadButtonIndex: 13,
    androidKeyCodeName: 'KEYCODE_DPAD_DOWN',
    androidKeyCode: 20,
  },
  {
    control: ArcadeControl.DPAD_LEFT,
    label: 'D-Pad Left',
    group: 'D-Pad',
    keyboardCode: 'ArrowLeft',
    gamepadButtonIndex: 14,
    androidKeyCodeName: 'KEYCODE_DPAD_LEFT',
    androidKeyCode: 21,
  },
  {
    control: ArcadeControl.DPAD_RIGHT,
    label: 'D-Pad Right',
    group: 'D-Pad',
    keyboardCode: 'ArrowRight',
    gamepadButtonIndex: 15,
    androidKeyCodeName: 'KEYCODE_DPAD_RIGHT',
    androidKeyCode: 22,
  },
  {
    control: ArcadeControl.BUTTON_A,
    label: 'A / Confirm',
    group: 'Face Buttons',
    keyboardCode: 'KeyZ',
    gamepadButtonIndex: 0,
    androidKeyCodeName: 'KEYCODE_BUTTON_A',
    androidKeyCode: 96,
  },
  {
    control: ArcadeControl.BUTTON_B,
    label: 'B / Back',
    group: 'Face Buttons',
    keyboardCode: 'KeyX',
    gamepadButtonIndex: 1,
    androidKeyCodeName: 'KEYCODE_BUTTON_B',
    androidKeyCode: 97,
  },
  {
    control: ArcadeControl.BUTTON_X,
    label: 'X / Action',
    group: 'Face Buttons',
    keyboardCode: 'KeyA',
    gamepadButtonIndex: 2,
    androidKeyCodeName: 'KEYCODE_BUTTON_X',
    androidKeyCode: 99,
  },
  {
    control: ArcadeControl.BUTTON_Y,
    label: 'Y / Secondary',
    group: 'Face Buttons',
    keyboardCode: 'KeyS',
    gamepadButtonIndex: 3,
    androidKeyCodeName: 'KEYCODE_BUTTON_Y',
    androidKeyCode: 100,
  },
  {
    control: ArcadeControl.L1,
    label: 'Left Shoulder (L1)',
    group: 'Shoulders',
    keyboardCode: 'KeyQ',
    gamepadButtonIndex: 4,
    androidKeyCodeName: 'KEYCODE_BUTTON_L1',
    androidKeyCode: 102,
  },
  {
    control: ArcadeControl.R1,
    label: 'Right Shoulder (R1)',
    group: 'Shoulders',
    keyboardCode: 'KeyW',
    gamepadButtonIndex: 5,
    androidKeyCodeName: 'KEYCODE_BUTTON_R1',
    androidKeyCode: 103,
  },
  {
    control: ArcadeControl.L2,
    label: 'Left Trigger (L2)',
    group: 'Shoulders',
    keyboardCode: 'Digit1',
    gamepadButtonIndex: 6,
    androidKeyCodeName: 'KEYCODE_BUTTON_L2',
    androidKeyCode: 104,
  },
  {
    control: ArcadeControl.R2,
    label: 'Right Trigger (R2)',
    group: 'Shoulders',
    keyboardCode: 'Digit2',
    gamepadButtonIndex: 7,
    androidKeyCodeName: 'KEYCODE_BUTTON_R2',
    androidKeyCode: 105,
  },
  {
    control: ArcadeControl.SELECT,
    label: 'Select / Coin',
    group: 'System',
    keyboardCode: 'ShiftRight',
    gamepadButtonIndex: 8,
    androidKeyCodeName: 'KEYCODE_BUTTON_SELECT',
    androidKeyCode: 109,
  },
  {
    control: ArcadeControl.START,
    label: 'Start / Pause',
    group: 'System',
    keyboardCode: 'Enter',
    gamepadButtonIndex: 9,
    androidKeyCodeName: 'KEYCODE_BUTTON_START',
    androidKeyCode: 108,
  },
];

const WASD_BINDINGS: ControlBinding[] = DEFAULT_CONTROL_BINDINGS.map((b) => {
  if (b.control === ArcadeControl.DPAD_UP) return { ...b, keyboardCode: 'KeyW' };
  if (b.control === ArcadeControl.DPAD_DOWN) return { ...b, keyboardCode: 'KeyS' };
  if (b.control === ArcadeControl.DPAD_LEFT) return { ...b, keyboardCode: 'KeyA' };
  if (b.control === ArcadeControl.DPAD_RIGHT) return { ...b, keyboardCode: 'KeyD' };
  if (b.control === ArcadeControl.BUTTON_A) return { ...b, keyboardCode: 'KeyK' };
  if (b.control === ArcadeControl.BUTTON_B) return { ...b, keyboardCode: 'KeyJ' };
  if (b.control === ArcadeControl.BUTTON_X) return { ...b, keyboardCode: 'KeyI' };
  if (b.control === ArcadeControl.BUTTON_Y) return { ...b, keyboardCode: 'KeyU' };
  if (b.control === ArcadeControl.L1) return { ...b, keyboardCode: 'KeyQ' };
  if (b.control === ArcadeControl.R1) return { ...b, keyboardCode: 'KeyE' };
  return b;
});

const NINTENDO_SWAP_BINDINGS: ControlBinding[] = DEFAULT_CONTROL_BINDINGS.map((b) => {
  if (b.control === ArcadeControl.BUTTON_A) {
    return {
      ...b,
      gamepadButtonIndex: 1,
      androidKeyCodeName: 'KEYCODE_BUTTON_B',
      androidKeyCode: 97,
    };
  }
  if (b.control === ArcadeControl.BUTTON_B) {
    return {
      ...b,
      gamepadButtonIndex: 0,
      androidKeyCodeName: 'KEYCODE_BUTTON_A',
      androidKeyCode: 96,
    };
  }
  return b;
});

/**
 * 2.4 GHz Wireless Retro (D-Input) preset — matches 2.4 GHz SNES/NES/Genesis USB dongles
 * (ShanWan, Retro-Bit, 8BitDo 2.4g D-Input, generic 2.4G RF receivers) where D-Pad rides
 * on Axes 0/1 or POV Hat and face buttons follow classic D-Input numbering.
 */
const WIRELESS_24GHZ_DINPUT_BINDINGS: ControlBinding[] =
  DEFAULT_CONTROL_BINDINGS.map((b) => {
    switch (b.control) {
      case ArcadeControl.DPAD_UP:
        return { ...b, gamepadAxis: { index: 1, direction: -1 } };
      case ArcadeControl.DPAD_DOWN:
        return { ...b, gamepadAxis: { index: 1, direction: 1 } };
      case ArcadeControl.DPAD_LEFT:
        return { ...b, gamepadAxis: { index: 0, direction: -1 } };
      case ArcadeControl.DPAD_RIGHT:
        return { ...b, gamepadAxis: { index: 0, direction: 1 } };
      case ArcadeControl.BUTTON_A:
        return { ...b, gamepadButtonIndex: 1 };
      case ArcadeControl.BUTTON_B:
        return { ...b, gamepadButtonIndex: 2 };
      case ArcadeControl.BUTTON_X:
        return { ...b, gamepadButtonIndex: 0 };
      case ArcadeControl.BUTTON_Y:
        return { ...b, gamepadButtonIndex: 3 };
      case ArcadeControl.L1:
        return { ...b, gamepadButtonIndex: 4 };
      case ArcadeControl.R1:
        return { ...b, gamepadButtonIndex: 5 };
      case ArcadeControl.L2:
        return { ...b, gamepadButtonIndex: 6 };
      case ArcadeControl.R2:
        return { ...b, gamepadButtonIndex: 7 };
      case ArcadeControl.SELECT:
        return { ...b, gamepadButtonIndex: 8 };
      case ArcadeControl.START:
        return { ...b, gamepadButtonIndex: 9 };
      default:
        return b;
    }
  });

/**
 * Twin USB Dual Pad preset — matches classic Dual/Twin USB Joystick adapters
 * (Microntek 0810:0001, DragonRise 0079:0006, Zero Delay) where:
 *  0=Triangle(Y), 1=Circle(B), 2=Cross(A), 3=Square(X), 4=L2, 5=R2, 6=L1, 7=R1, 8=Select, 9=Start.
 */
const TWIN_USB_DUAL_BINDINGS: ControlBinding[] = DEFAULT_CONTROL_BINDINGS.map(
  (b) => {
    switch (b.control) {
      case ArcadeControl.DPAD_UP:
        return { ...b, gamepadAxis: { index: 1, direction: -1 } };
      case ArcadeControl.DPAD_DOWN:
        return { ...b, gamepadAxis: { index: 1, direction: 1 } };
      case ArcadeControl.DPAD_LEFT:
        return { ...b, gamepadAxis: { index: 0, direction: -1 } };
      case ArcadeControl.DPAD_RIGHT:
        return { ...b, gamepadAxis: { index: 0, direction: 1 } };
      case ArcadeControl.BUTTON_Y:
        return { ...b, gamepadButtonIndex: 0 };
      case ArcadeControl.BUTTON_B:
        return { ...b, gamepadButtonIndex: 1 };
      case ArcadeControl.BUTTON_A:
        return { ...b, gamepadButtonIndex: 2 };
      case ArcadeControl.BUTTON_X:
        return { ...b, gamepadButtonIndex: 3 };
      case ArcadeControl.L2:
        return { ...b, gamepadButtonIndex: 4 };
      case ArcadeControl.R2:
        return { ...b, gamepadButtonIndex: 5 };
      case ArcadeControl.L1:
        return { ...b, gamepadButtonIndex: 6 };
      case ArcadeControl.R1:
        return { ...b, gamepadButtonIndex: 7 };
      case ArcadeControl.SELECT:
        return { ...b, gamepadButtonIndex: 8 };
      case ArcadeControl.START:
        return { ...b, gamepadButtonIndex: 9 };
      default:
        return b;
    }
  },
);

export const DEFAULT_CONTROLLER_PROFILES: ControllerProfile[] = [
  {
    id: 'profile_standard',
    name: 'Standard HID / X-Input',
    bindings: DEFAULT_CONTROL_BINDINGS,
  },
  {
    id: 'profile_24ghz_retro',
    name: '2.4 GHz Wireless',
    bindings: WIRELESS_24GHZ_DINPUT_BINDINGS,
  },
  {
    id: 'profile_twin_usb',
    name: 'Twin USB Dual Pad',
    bindings: TWIN_USB_DUAL_BINDINGS,
  },
  {
    id: 'profile_nintendo_bt',
    name: '8BitDo / Nintendo',
    bindings: NINTENDO_SWAP_BINDINGS,
  },
  {
    id: 'profile_wasd',
    name: 'Keyboard WASD',
    bindings: WASD_BINDINGS,
  },
];

const STORAGE_KEY = 'classic_arcade_controller_bindings_v1';
const PROFILES_KEY = 'classic_arcade_controller_profiles_v1';
const ACTIVE_PROFILE_KEY = 'classic_arcade_active_controller_profile_v1';
const GAMEPAD_SETTINGS_KEY = 'classic_arcade_gamepad_settings_v1';
export const GAMEPAD_SETTINGS_EVENT = 'classic-arcade-gamepad-settings-changed';

export function loadGamepadSettings(): GamepadSettings {
  try {
    const raw = localStorage.getItem(GAMEPAD_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_GAMEPAD_SETTINGS, portOverrides: {} };
    const parsed = JSON.parse(raw) as Partial<GamepadSettings>;
    const deadzone =
      typeof parsed.deadzone === 'number' && Number.isFinite(parsed.deadzone)
        ? Math.max(0.2, Math.min(0.75, parsed.deadzone))
        : DEFAULT_GAMEPAD_SETTINGS.deadzone;
    const mirrorAllToP1 = Boolean(parsed.mirrorAllToP1);
    const autoFullscreenOnController =
      typeof parsed.autoFullscreenOnController === 'boolean'
        ? parsed.autoFullscreenOnController
        : DEFAULT_GAMEPAD_SETTINGS.autoFullscreenOnController;
    const portOverrides: Record<number, GamepadPortRole> = {};
    if (parsed.portOverrides && typeof parsed.portOverrides === 'object') {
      for (const [k, v] of Object.entries(parsed.portOverrides)) {
        const idx = Number(k);
        if (
          Number.isInteger(idx) &&
          idx >= 0 &&
          (v === 'p1' || v === 'p2' || v === 'mirror_p1' || v === 'off')
        ) {
          portOverrides[idx] = v;
        }
      }
    }
    return {
      deadzone,
      mirrorAllToP1,
      autoFullscreenOnController,
      portOverrides,
    };
  } catch {
    return { ...DEFAULT_GAMEPAD_SETTINGS, portOverrides: {} };
  }
}

export function saveGamepadSettings(settings: GamepadSettings): void {
  try {
    localStorage.setItem(GAMEPAD_SETTINGS_KEY, JSON.stringify(settings));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent<GamepadSettings>(GAMEPAD_SETTINGS_EVENT, {
          detail: settings,
        }),
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadControllerProfiles(): {
  profiles: ControllerProfile[];
  activeProfileId: string;
} {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    const activeId =
      localStorage.getItem(ACTIVE_PROFILE_KEY) || DEFAULT_CONTROLLER_PROFILES[0].id;
    if (!raw) {
      const legacy = loadControlBindings();
      const seeded = DEFAULT_CONTROLLER_PROFILES.map((p, idx) =>
        idx === 0 ? { ...p, bindings: legacy } : p,
      );
      return { profiles: seeded, activeProfileId: seeded[0].id };
    }
    const parsed = JSON.parse(raw) as ControllerProfile[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return {
        profiles: DEFAULT_CONTROLLER_PROFILES,
        activeProfileId: DEFAULT_CONTROLLER_PROFILES[0].id,
      };
    }

    // Preserve user profiles while merging in newly added built-in presets
    // (such as 2.4 GHz Wireless & Twin USB Dual Pad)
    const merged: ControllerProfile[] = [...parsed];
    for (const builtIn of DEFAULT_CONTROLLER_PROFILES) {
      if (!merged.some((p) => p.id === builtIn.id)) {
        merged.push(builtIn);
      }
    }

    const validActive = merged.some((p) => p.id === activeId)
      ? activeId
      : merged[0].id;
    return { profiles: merged, activeProfileId: validActive };
  } catch {
    return {
      profiles: DEFAULT_CONTROLLER_PROFILES,
      activeProfileId: DEFAULT_CONTROLLER_PROFILES[0].id,
    };
  }
}

export function saveControllerProfiles(
  profiles: ControllerProfile[],
  activeProfileId: string,
): void {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
    localStorage.setItem(ACTIVE_PROFILE_KEY, activeProfileId);
    const active = profiles.find((p) => p.id === activeProfileId);
    if (active) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(active.bindings));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadControlBindings(): ControlBinding[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONTROL_BINDINGS;
    const parsed = JSON.parse(raw) as ControlBinding[];
    if (
      !Array.isArray(parsed) ||
      parsed.length !== DEFAULT_CONTROL_BINDINGS.length
    ) {
      return DEFAULT_CONTROL_BINDINGS;
    }
    return parsed;
  } catch {
    return DEFAULT_CONTROL_BINDINGS;
  }
}

export function saveControlBindings(bindings: ControlBinding[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // Ignore quota errors on private browsing
  }
}

export function formatKeyboardCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ArrowUp') return 'Up Arrow';
  if (code === 'ArrowDown') return 'Down Arrow';
  if (code === 'ArrowLeft') return 'Left Arrow';
  if (code === 'ArrowRight') return 'Right Arrow';
  if (code === 'ShiftRight') return 'Right Shift';
  if (code === 'ShiftLeft') return 'Left Shift';
  if (code === 'Space') return 'Spacebar';
  return code;
}

export interface ConnectedGamepadInfo {
  index: number;
  id: string;
  buttonsCount: number;
  axesCount: number;
  mapping: string;
  source: 'web' | 'android_native';
  hardwareKind: GamepadHardwareKind;
  hardwareBadge: string;
  recommendedProfileId: string;
  isNonStandard: boolean;
  role: GamepadPortRole;
  activeButtons: number[];
  activeAxes: Array<{ index: number; value: number }>;
}

const ANDROID_GENERIC_BUTTON_FALLBACK: Record<number, ArcadeControl> = {
  // KEYCODE_BUTTON_1 .. KEYCODE_BUTTON_12 emitted by generic 2.4GHz / Twin USB OTG adapters
  188: ArcadeControl.BUTTON_Y,
  189: ArcadeControl.BUTTON_B,
  190: ArcadeControl.BUTTON_A,
  191: ArcadeControl.BUTTON_X,
  192: ArcadeControl.L1,
  193: ArcadeControl.R1,
  194: ArcadeControl.L2,
  195: ArcadeControl.R2,
  196: ArcadeControl.SELECT,
  197: ArcadeControl.START,
};

export function useLiveControllerInput(
  bindings: ControlBinding[],
  enabled = true,
  onRawGamepadInput?: (input: RawGamepadInputCapture) => void,
  preventDefaultKeys = false,
) {
  const [pressedControls, setPressedControls] = useState<Set<ArcadeControl>>(
    () => new Set(),
  );
  const [player2Controls, setPlayer2Controls] = useState<Set<ArcadeControl>>(
    () => new Set(),
  );
  const [gamepadP1Controls, setGamepadP1Controls] = useState<
    Set<ArcadeControl>
  >(() => new Set());
  const [gamepadP2Controls, setGamepadP2Controls] = useState<
    Set<ArcadeControl>
  >(() => new Set());
  const [connectedGamepads, setConnectedGamepads] = useState<
    ConnectedGamepadInfo[]
  >([]);

  const pressedKeysRef = useRef<Set<string>>(new Set());
  const nativePressedKeyCodesRef = useRef<Set<number>>(new Set());
  const nativeAxisRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const prevGamepadButtonsRef = useRef<Map<string, boolean>>(new Map());
  const prevGamepadAxesRef = useRef<Map<string, -1 | 0 | 1>>(new Map());
  const settingsRef = useRef<GamepadSettings>(loadGamepadSettings());
  const onRawInputRef = useRef(onRawGamepadInput);
  onRawInputRef.current = onRawGamepadInput;
  const forceRescanRef = useRef<() => void>(() => {});

  const scanGamepadsNow = useCallback(() => {
    forceRescanRef.current();
  }, []);

  useEffect(() => {
    if (!enabled) {
      setPressedControls(new Set());
      setPlayer2Controls(new Set());
      setGamepadP1Controls(new Set());
      setGamepadP2Controls(new Set());
      return;
    }

    settingsRef.current = loadGamepadSettings();
    const boundCodes = new Set(bindings.map((b) => b.keyboardCode));

    const handleSettingsChanged = (ev: Event) => {
      const custom = ev as CustomEvent<GamepadSettings>;
      settingsRef.current = custom.detail ?? loadGamepadSettings();
      forceRescanRef.current();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (preventDefaultKeys && boundCodes.has(e.code)) {
        e.preventDefault();
      }
      pressedKeysRef.current.add(e.code);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (preventDefaultKeys && boundCodes.has(e.code)) {
        e.preventDefault();
      }
      pressedKeysRef.current.delete(e.code);
    };

    const handleBlur = () => {
      pressedKeysRef.current.clear();
      nativePressedKeyCodesRef.current.clear();
      nativeAxisRef.current = { x: 0, y: 0 };
    };

    let nativeControllers: NativeAndroidController[] = [];
    let lastConnectedSignature = '';

    const buildConnectedSnapshot = (
      rawPads?: ArrayLike<Gamepad | null>,
    ): { list: ConnectedGamepadInfo[]; sig: string } => {
      const settings = settingsRef.current;
      const webPadsRaw: Gamepad[] = [];
      const padList =
        rawPads ??
        (typeof navigator !== 'undefined' && navigator.getGamepads
          ? navigator.getGamepads()
          : []);

      for (let i = 0; i < padList.length; i++) {
        const p = padList[i];
        if (p && p.connected) {
          webPadsRaw.push(p);
        }
      }

      const webIndices = webPadsRaw.map((p) => p.index);
      const combined: ConnectedGamepadInfo[] = [];

      for (const p of webPadsRaw) {
        const hw = classifyGamepadHardware(p.id, p.mapping || '');
        const role = resolveGamepadPortRole(
          p.index,
          webIndices,
          settings.portOverrides,
          settings.mirrorAllToP1,
        );
        const activeButtons: number[] = [];
        for (let bIdx = 0; bIdx < p.buttons.length; bIdx++) {
          const btn = p.buttons[bIdx];
          if (btn && (btn.pressed || btn.value > 0.5)) {
            activeButtons.push(bIdx);
          }
        }
        const activeAxes: Array<{ index: number; value: number }> = [];
        for (let aIdx = 0; aIdx < p.axes.length; aIdx++) {
          const val = p.axes[aIdx];
          if (
            Number.isFinite(val) &&
            Math.abs(val) <= 1.05 &&
            Math.abs(val) >= settings.deadzone
          ) {
            activeAxes.push({
              index: aIdx,
              value: Math.round(val * 100) / 100,
            });
          }
        }

        combined.push({
          index: p.index,
          id: p.id,
          buttonsCount: p.buttons.length,
          axesCount: p.axes.length,
          mapping: p.mapping || 'non-standard',
          source: 'web',
          hardwareKind: hw.kind,
          hardwareBadge: hw.badgeLabel,
          recommendedProfileId: hw.recommendedProfileId,
          isNonStandard: hw.isNonStandard,
          role,
          activeButtons,
          activeAxes,
        });
      }

      for (const dev of nativeControllers) {
        const alreadyListed = combined.some((c) =>
          c.id.toLowerCase().includes(dev.name.toLowerCase()),
        );
        if (!alreadyListed) {
          const hw = classifyGamepadHardware(dev.name, 'non-standard');
          const nativeIdx = 100 + dev.deviceId;
          const allIndices = [...webIndices, nativeIdx];
          combined.push({
            index: nativeIdx,
            id: `${dev.name} (Android OTG / HID)`,
            buttonsCount: 14,
            axesCount: 4,
            mapping: dev.isExternal ? 'android-external' : 'android-integrated',
            source: 'android_native',
            hardwareKind: hw.kind,
            hardwareBadge: hw.badgeLabel,
            recommendedProfileId: hw.recommendedProfileId,
            isNonStandard: hw.isNonStandard,
            role: resolveGamepadPortRole(
              nativeIdx,
              allIndices,
              settings.portOverrides,
              settings.mirrorAllToP1,
            ),
            activeButtons: [],
            activeAxes: [],
          });
        }
      }

      const sig = combined
        .map(
          (c) =>
            `${c.index}:${c.id}:${c.mapping}:${c.role}:${c.activeButtons.join('.')}:${c.activeAxes
              .map((a) => `${a.index}=${Math.sign(a.value)}`)
              .join('.')}`,
        )
        .join('|');

      return { list: combined, sig };
    };

    const syncConnectedGamepads = (
      rawPads?: ArrayLike<Gamepad | null>,
      force = false,
    ) => {
      const { list, sig } = buildConnectedSnapshot(rawPads);
      if (force || sig !== lastConnectedSignature) {
        lastConnectedSignature = sig;
        setConnectedGamepads(list);
      }
    };

    forceRescanRef.current = () => syncConnectedGamepads(undefined, true);

    const onGamepadChange = () => syncConnectedGamepads(undefined, true);

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('gamepadconnected', onGamepadChange);
    window.addEventListener('gamepaddisconnected', onGamepadChange);
    window.addEventListener(GAMEPAD_SETTINGS_EVENT, handleSettingsChanged);
    syncConnectedGamepads(undefined, true);

    // Native Android USB OTG / 2.4 GHz / Bluetooth controller listeners
    const nativeRemovers: Array<() => Promise<void>> = [];
    if (isNativeAndroid()) {
      void ClassicArcadeGamepad.listConnectedControllers()
        .then((res) => {
          nativeControllers = res.controllers || [];
          syncConnectedGamepads(undefined, true);
        })
        .catch(() => {});

      void ClassicArcadeGamepad.addListener('controllersChanged', (data) => {
        nativeControllers = data.controllers || [];
        syncConnectedGamepads(undefined, true);
      })
        .then((h) => nativeRemovers.push(h.remove))
        .catch(() => {});

      void ClassicArcadeGamepad.addListener('gamepadKeyEvent', (ev) => {
        if (ev.pressed) {
          nativePressedKeyCodesRef.current.add(ev.keyCode);
        } else {
          nativePressedKeyCodesRef.current.delete(ev.keyCode);
        }
      })
        .then((h) => nativeRemovers.push(h.remove))
        .catch(() => {});

      void ClassicArcadeGamepad.addListener('gamepadAxisEvent', (ev) => {
        nativeAxisRef.current = { x: ev.x, y: ev.y };
      })
        .then((h) => nativeRemovers.push(h.remove))
        .catch(() => {});
    }

    let rafId = 0;
    let lastP1Sig = '';
    let lastP2Sig = '';
    let lastPadP1Sig = '';
    let lastPadP2Sig = '';

    const poll = () => {
      const settings = settingsRef.current;
      const dz = settings.deadzone;

      const nextP1 = new Set<ArcadeControl>();
      const nextP2 = new Set<ArcadeControl>();
      const nextPadP1 = new Set<ArcadeControl>();
      const nextPadP2 = new Set<ArcadeControl>();

      // 1. Keyboard bindings -> Player 1
      for (const b of bindings) {
        if (pressedKeysRef.current.has(b.keyboardCode)) {
          nextP1.add(b.control);
        }
      }

      // 2. Native Android hardware KeyEvent & MotionEvent bindings -> Player 1
      if (nativePressedKeyCodesRef.current.size > 0) {
        for (const b of bindings) {
          if (nativePressedKeyCodesRef.current.has(b.androidKeyCode)) {
            nextP1.add(b.control);
            nextPadP1.add(b.control);
          }
        }
        for (const code of nativePressedKeyCodesRef.current) {
          const fallback = ANDROID_GENERIC_BUTTON_FALLBACK[code];
          if (fallback) {
            nextP1.add(fallback);
            nextPadP1.add(fallback);
          }
        }
      }
      if (nativeAxisRef.current.x < -dz) {
        nextP1.add(ArcadeControl.DPAD_LEFT);
        nextPadP1.add(ArcadeControl.DPAD_LEFT);
      }
      if (nativeAxisRef.current.x > dz) {
        nextP1.add(ArcadeControl.DPAD_RIGHT);
        nextPadP1.add(ArcadeControl.DPAD_RIGHT);
      }
      if (nativeAxisRef.current.y < -dz) {
        nextP1.add(ArcadeControl.DPAD_UP);
        nextPadP1.add(ArcadeControl.DPAD_UP);
      }
      if (nativeAxisRef.current.y > dz) {
        nextP1.add(ArcadeControl.DPAD_DOWN);
        nextPadP1.add(ArcadeControl.DPAD_DOWN);
      }

      // 3. HTML5 Gamepad API polling (Standard HID, 2.4 GHz wireless dongles, Twin USB dual pads)
      if (typeof navigator !== 'undefined' && navigator.getGamepads) {
        const pads = navigator.getGamepads();
        const activePads: Gamepad[] = [];
        for (let i = 0; i < pads.length; i++) {
          const pad = pads[i];
          if (pad && pad.connected) activePads.push(pad);
        }

        // Auto-detect newly woken 2.4 GHz dongles & update live raw telemetry
        syncConnectedGamepads(pads, false);

        const connectedIndices = activePads.map((p) => p.index);

        for (const pad of activePads) {
          // Capture raw button presses per pad (no cross-pad index collision)
          pad.buttons.forEach((btn, idx) => {
            const key = `${pad.index}:${idx}`;
            const isDown = Boolean(btn && (btn.pressed || btn.value > 0.5));
            const wasDown = prevGamepadButtonsRef.current.get(key) ?? false;
            if (isDown && !wasDown && onRawInputRef.current) {
              onRawInputRef.current({
                type: 'button',
                buttonIndex: idx,
                padIndex: pad.index,
              });
            }
            prevGamepadButtonsRef.current.set(key, isDown);
          });

          // Capture raw axis pushes per pad (ignoring resting POV hat values > 1.05 like 3.2857)
          pad.axes.forEach((rawVal, axisIdx) => {
            const key = `${pad.index}:a${axisIdx}`;
            const isValidRange =
              Number.isFinite(rawVal) && Math.abs(rawVal) <= 1.05;
            const dir: -1 | 0 | 1 =
              !isValidRange || Math.abs(rawVal) < 0.72
                ? 0
                : rawVal < 0
                  ? -1
                  : 1;
            const prevDir = prevGamepadAxesRef.current.get(key) ?? 0;
            if (dir !== 0 && prevDir === 0 && onRawInputRef.current) {
              onRawInputRef.current({
                type: 'axis',
                axis: { index: axisIdx, direction: dir },
                padIndex: pad.index,
              });
            }
            prevGamepadAxesRef.current.set(key, dir);
          });

          const role = resolveGamepadPortRole(
            pad.index,
            connectedIndices,
            settings.portOverrides,
            settings.mirrorAllToP1,
          );
          if (role === 'off') continue;

          const targetCombined = role === 'p2' ? nextP2 : nextP1;
          const targetPadOnly = role === 'p2' ? nextPadP2 : nextPadP1;

          // Mapped buttons & custom axis bindings
          for (const b of bindings) {
            let triggered = false;
            const btn = pad.buttons[b.gamepadButtonIndex];
            if (btn && (btn.pressed || btn.value > 0.5)) {
              triggered = true;
            }
            if (!triggered && b.gamepadAxis) {
              const axisVal = pad.axes[b.gamepadAxis.index];
              if (Number.isFinite(axisVal) && Math.abs(axisVal) <= 1.05) {
                if (
                  (b.gamepadAxis.direction < 0 && axisVal < -dz) ||
                  (b.gamepadAxis.direction > 0 && axisVal > dz)
                ) {
                  triggered = true;
                }
              }
            }
            if (triggered) {
              targetCombined.add(b.control);
              targetPadOnly.add(b.control);
            }
          }

          // Multi-format D-Pad decoding (Left stick / digital Axes 0-1, 8-way POV hat Axis 9, 2-axis Hat 6-7/4-5)
          const dpad = decodeGamepadAxisDpad(pad.axes, pad.mapping || '', dz);
          if (dpad.up) {
            targetCombined.add(ArcadeControl.DPAD_UP);
            targetPadOnly.add(ArcadeControl.DPAD_UP);
          }
          if (dpad.down) {
            targetCombined.add(ArcadeControl.DPAD_DOWN);
            targetPadOnly.add(ArcadeControl.DPAD_DOWN);
          }
          if (dpad.left) {
            targetCombined.add(ArcadeControl.DPAD_LEFT);
            targetPadOnly.add(ArcadeControl.DPAD_LEFT);
          }
          if (dpad.right) {
            targetCombined.add(ArcadeControl.DPAD_RIGHT);
            targetPadOnly.add(ArcadeControl.DPAD_RIGHT);
          }
        }
      }

      const p1Sig = Array.from(nextP1).sort().join(',');
      if (p1Sig !== lastP1Sig) {
        lastP1Sig = p1Sig;
        setPressedControls(nextP1);
      }

      const p2Sig = Array.from(nextP2).sort().join(',');
      if (p2Sig !== lastP2Sig) {
        lastP2Sig = p2Sig;
        setPlayer2Controls(nextP2);
      }

      const padP1Sig = Array.from(nextPadP1).sort().join(',');
      if (padP1Sig !== lastPadP1Sig) {
        lastPadP1Sig = padP1Sig;
        setGamepadP1Controls(nextPadP1);
      }

      const padP2Sig = Array.from(nextPadP2).sort().join(',');
      if (padP2Sig !== lastPadP2Sig) {
        lastPadP2Sig = padP2Sig;
        setGamepadP2Controls(nextPadP2);
      }

      rafId = requestAnimationFrame(poll);
    };

    rafId = requestAnimationFrame(poll);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('gamepadconnected', onGamepadChange);
      window.removeEventListener('gamepaddisconnected', onGamepadChange);
      window.removeEventListener(GAMEPAD_SETTINGS_EVENT, handleSettingsChanged);
      for (const remove of nativeRemovers) {
        void remove().catch(() => {});
      }
    };
  }, [bindings, enabled, preventDefaultKeys]);

  return {
    pressedControls,
    player2Controls,
    gamepadP1Controls,
    gamepadP2Controls,
    connectedGamepads,
    scanGamepadsNow,
  };
}
