/** Standard Gamepad layout: left/right sticks, RT fire, X slash, LB parry,
 * A dash and Y Iai. Actions use rising edges; fire remains held. */
export interface ControllerPad {
  id?: string;
  index: number;
  connected: boolean;
  mapping: string;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

export interface ControllerState {
  index: number | null;
  identity?: string;
  move: { x: number; z: number };
  aim: { x: number; z: number };
  fire: boolean;
  slash: boolean;
  parry: boolean;
  dash: boolean;
  special: boolean;
  held: readonly boolean[];
}

export const CONTROLLER_DEADZONE = 0.2;

function stick(x = 0, z = 0, deadzone = CONTROLLER_DEADZONE): { x: number; z: number } {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { x: 0, z: 0 };
  const length = Math.hypot(x, z);
  if (length <= deadzone) return { x: 0, z: 0 };
  const magnitude = Math.min(1, (length - deadzone) / (1 - deadzone));
  return { x: x / length * magnitude, z: z / length * magnitude };
}

/** Pure sampling: keep the previous sample to detect button edges and disconnects. */
import { defaultProfile, type PadProfile } from './control-preferences';
export function sampleController(pads: readonly (ControllerPad | null)[], previous?: ControllerState, profileFor: (pad: ControllerPad) => PadProfile | undefined = () => undefined): ControllerState {
  const available = pads.filter((pad): pad is ControllerPad => Boolean(pad?.connected && (pad.mapping === 'standard' || profileFor(pad))));
  const pad = available.find((item) => item.index === previous?.index) ?? available[0];
  const profile = pad ? profileFor(pad) ?? defaultProfile() : defaultProfile();
  const identity = pad ? `${pad.index}:${pad.mapping}:${pad.id ?? ''}` : undefined;
  const pressed = (index: number) => Boolean(pad?.buttons[index]?.pressed || (pad?.buttons[index]?.value ?? 0) > 0.5);
  // Internal held states are separate from the public edge-triggered actions.
  const held = [pressed(profile.buttons.slash), pressed(profile.buttons.parry), pressed(profile.buttons.dash), pressed(profile.buttons.special)];
  const previousHeld = previous && previous.identity === identity ? previous.held : undefined;
  const axis = (i: number) => (pad?.axes[profile.axes[i]] ?? 0) * (profile.invert[i] ? -1 : 1);
  const state: ControllerState = {
    index: pad?.index ?? null,
    identity,
    move: stick(axis(0), axis(1), profile.deadzone),
    aim: stick(axis(2), axis(3), profile.deadzone),
    fire: pressed(profile.buttons.shoot),
    slash: held[0] && !previousHeld?.[0],
    parry: held[1] && !previousHeld?.[1],
    dash: held[2] && !previousHeld?.[2],
    special: held[3] && !previousHeld?.[3],
    held,
  };
  return state;
}

export interface ControllerSink {
  move(x: number, z: number): void;
  aim(x: number, z: number): void;
  fire(on: boolean): void;
  action(kind: 'slash' | 'parry' | 'dash' | 'special'): void;
  clear(): void;
}

/** Suspended controllers are cleared immediately. On rearm, buttons already
 * held are observed without generating actions until released and pressed. */
export class ControllerInput {
  private previous?: ControllerState;
  private rearm = true;
  private fireBlocked = true;
  constructor(private readonly sink: ControllerSink, private readonly profileFor: (pad: ControllerPad) => PadProfile | undefined = () => undefined) {}

  suspend(): void {
    this.sink.clear();
    this.previous = undefined;
    this.rearm = true;
    this.fireBlocked = true;
  }

  update(pads: readonly (ControllerPad | null)[]): void {
    const next = sampleController(pads, this.previous, this.profileFor);
    let previous = this.previous;
    if (previous?.identity !== next.identity) { this.sink.clear(); this.rearm = true; this.fireBlocked = true; previous = undefined; }
    if (this.fireBlocked && !next.fire) this.fireBlocked = false;
    if (this.fireBlocked) next.fire = false;
    if (next.move.x !== (previous?.move.x ?? 0) || next.move.z !== (previous?.move.z ?? 0)) this.sink.move(next.move.x, next.move.z);
    if (next.aim.x !== (previous?.aim.x ?? 0) || next.aim.z !== (previous?.aim.z ?? 0)) this.sink.aim(next.aim.x, next.aim.z);
    if (next.fire !== (previous?.fire ?? false)) this.sink.fire(next.fire);
    if (!this.rearm && previous?.identity === next.identity && next.index !== null) {
      for (const kind of ['slash', 'parry', 'dash', 'special'] as const) if (next[kind]) this.sink.action(kind);
    }
    this.previous = next;
    if (next.index !== null) this.rearm = false;
  }
}

/** Read failures release controller-owned state and never stop future frames. */
export class ControllerPoller {
  constructor(
    private readonly read: () => readonly (ControllerPad | null)[] | null,
    private readonly update: (pads: readonly (ControllerPad | null)[]) => void,
    private readonly unavailable: () => void,
    private readonly schedule: (callback: () => void) => void,
  ) {}

  frame = (): void => {
    try {
      let pads: readonly (ControllerPad | null)[] | null;
      try {
        pads = this.read();
      } catch {
        this.unavailable();
        return;
      }
      if (pads) this.update(pads);
    } finally {
      this.schedule(this.frame);
    }
  };
}
