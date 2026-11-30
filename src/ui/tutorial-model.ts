import { DEFAULT_MOUSE, defaultProfile, mouseLabel, padFamily, padKey, padLabel, type CombatAction, type CombatBindings, type ControlPreferences, type PadProfile } from '../game/control-preferences';
import type { ControllerPad } from '../game/controller-input';
import { DEFAULT_KEYS, keyLabel, type KeyBindings } from '../game/settings';

export type TutorialDevice = 'keyboard' | 'mouse' | 'controller' | 'touch';
export type TutorialInteraction = TutorialDevice | null;
export type TutorialAction = 'move' | 'aim' | 'shoot' | 'slash' | 'parry' | 'dash' | 'special';
export type TokenKind = 'key' | 'mouse' | 'pad' | 'touch' | 'stick';

export interface TutorialController {
  family: ReturnType<typeof padFamily>;
  profile: PadProfile;
}

export interface TutorialBindings {
  keys: KeyBindings;
  mouse: CombatBindings;
  controller: TutorialController | null;
}

export interface ControlToken {
  kind: TokenKind;
  label: string;
  code?: string;
  mouseButton?: number;
  position?: 'up' | 'left' | 'down' | 'right';
}

export interface TutorialControl {
  action: TutorialAction;
  title: string;
  detail: string;
  primary: ControlToken[];
  reference?: ControlToken[];
}

export interface TutorialStep {
  id: 'move' | 'combat' | 'flow';
  title: string;
  intro: string;
  controls: TutorialControl[];
  note?: string;
}

export function chooseTutorialDevice(options: { controller: boolean; coarse: boolean; lastInteraction: TutorialInteraction }): TutorialDevice {
  if (options.controller) return 'controller';
  if (options.coarse || options.lastInteraction === 'touch') return 'touch';
  return options.lastInteraction === 'mouse' ? 'mouse' : 'keyboard';
}

export function tutorialController(pad: ControllerPad | null, controls: ControlPreferences): TutorialController | null {
  if (!pad?.connected) return null;
  const profile = controls.profiles[padKey(pad.id ?? '', pad.mapping)];
  if (pad.mapping !== 'standard' && !profile) return null;
  return { family: padFamily(pad.id ?? ''), profile: profile ?? defaultProfile() };
}

function keyToken(code: string, position?: ControlToken['position']): ControlToken {
  return { kind: 'key', label: keyLabel(code), code, position };
}

function mouseToken(action: CombatAction, bindings: CombatBindings): ControlToken {
  const button = bindings[action];
  return { kind: 'mouse', label: mouseLabel(button), mouseButton: button };
}

function padToken(action: CombatAction, controller: TutorialController): ControlToken {
  return { kind: 'pad', label: padLabel(controller.profile.buttons[action], controller.family) };
}

function touchToken(label: string): ControlToken {
  return { kind: 'touch', label };
}

function stickToken(axes: [number, number]): ControlToken {
  const label = axes[0] === 0 && axes[1] === 1 ? 'Left stick'
    : axes[0] === 2 && axes[1] === 3 ? 'Right stick'
      : `Axes ${axes[0]} / ${axes[1]}`;
  return { kind: 'stick', label };
}

function movementKeys(keys: KeyBindings): ControlToken[] {
  return [
    keyToken(keys.up, 'up'),
    keyToken(keys.left, 'left'),
    keyToken(keys.down, 'down'),
    keyToken(keys.right, 'right'),
  ];
}

function combatControl(
  action: CombatAction,
  title: string,
  detail: string,
  bindings: TutorialBindings,
  device: TutorialDevice,
): TutorialControl {
  const keyboard = keyToken(bindings.keys[action]);
  const mouse = mouseToken(action, bindings.mouse);
  const touchLabels: Record<CombatAction, string> = {
    shoot: 'Fire button', slash: 'Slash button', parry: 'Parry button', dash: 'Dash button', special: 'Iai button',
  };
  if (device === 'controller' && bindings.controller) {
    return { action, title, detail, primary: [padToken(action, bindings.controller)], reference: [keyboard, mouse] };
  }
  if (device === 'touch') return { action, title, detail, primary: [touchToken(touchLabels[action])], reference: [keyboard, mouse] };
  return {
    action, title, detail,
    primary: [device === 'mouse' ? mouse : keyboard],
    reference: [device === 'mouse' ? keyboard : mouse],
  };
}

/** Pure presentation data: every label is derived from the settings captured at render time. */
export function createTutorialSteps(bindings: TutorialBindings, device: TutorialDevice): TutorialStep[] {
  const keys = movementKeys(bindings.keys);
  const move: TutorialControl = device === 'controller' && bindings.controller
    ? { action: 'move', title: 'Move', detail: 'Every step advances the world. Stop to read the next attack.', primary: [stickToken(bindings.controller.profile.axes.slice(0, 2) as [number, number])], reference: keys }
    : device === 'touch'
      ? { action: 'move', title: 'Move', detail: 'Every step advances the world. Stop to read the next attack.', primary: [touchToken('Left joystick')], reference: keys }
      : { action: 'move', title: 'Move', detail: 'Every step advances the world. Stop to read the next attack.', primary: keys };
  const aim: TutorialControl = device === 'controller' && bindings.controller
    ? { action: 'aim', title: 'Aim', detail: 'Use your aim stick to line up shots and sword strikes.', primary: [stickToken(bindings.controller.profile.axes.slice(2, 4) as [number, number])] }
    : device === 'touch'
      ? { action: 'aim', title: 'Aim', detail: 'Drag on the right side to aim. The Fire button stays independent.', primary: [touchToken('Drag right side')] }
      : { action: 'aim', title: 'Aim', detail: 'Move the cursor to aim. Movement and aiming stay independent.', primary: [{ kind: 'mouse', label: 'Mouse cursor' }] };
  return [
    {
      id: 'move',
      title: 'Move to make time move.',
      intro: 'The world waits when you stop. Read the danger, choose your route, then move.',
      controls: [move, aim],
    },
    {
      id: 'combat',
      title: 'Strike, shoot, and parry.',
      intro: 'Use the range that fits the moment. A well-timed parry turns defense into focus.',
      controls: [
        combatControl('shoot', 'Fire', 'Hold to fire. Release to stop.', bindings, device),
        combatControl('slash', 'Slash', 'Close the distance with a sword strike.', bindings, device),
        combatControl('parry', 'Parry', 'Parry just before impact to block the hit and build focus.', bindings, device),
      ],
    },
    {
      id: 'flow',
      title: 'Dash, then unleash Iai.',
      intro: 'Dash through danger. Build focus with hits, parries, and defeats; Iai becomes ready at 100%.',
      controls: [
        combatControl('dash', 'Dash', 'Move through danger. Dash has a short cooldown.', bindings, device),
        combatControl('special', 'Iai', 'Unleash a clearing strike when the focus meter is full.', bindings, device),
      ],
      note: 'Earn coins by clearing matches. The shop uses earned coins; purchases, when available, use a separate paid balance.',
    },
  ];
}

export const DEFAULT_TUTORIAL_BINDINGS: TutorialBindings = {
  keys: { ...DEFAULT_KEYS },
  mouse: { ...DEFAULT_MOUSE },
  controller: null,
};
