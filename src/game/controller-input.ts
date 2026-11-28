/** Standard Gamepad layout: left/right sticks, RT fire, X slash, LB parry,
 * A dash and Y Iai. Actions use rising edges; fire remains held. */
export interface ControllerPad {
  index: number;
  connected: boolean;
  mapping: string;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

export interface ControllerState {
  index: number | null;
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

function stick(x = 0, z = 0): { x: number; z: number } {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { x: 0, z: 0 };
  const length = Math.hypot(x, z);
  if (length <= CONTROLLER_DEADZONE) return { x: 0, z: 0 };
  const magnitude = Math.min(1, (length - CONTROLLER_DEADZONE) / (1 - CONTROLLER_DEADZONE));
  return { x: x / length * magnitude, z: z / length * magnitude };
}

/** Pure sampling: keep the previous sample to detect button edges and disconnects. */
export function sampleController(pads: readonly (ControllerPad | null)[], previous?: ControllerState): ControllerState {
  const available = pads.filter((pad): pad is ControllerPad => Boolean(pad?.connected && pad.mapping === 'standard'));
  const pad = available.find((item) => item.index === previous?.index) ?? available[0];
  const pressed = (index: number) => Boolean(pad?.buttons[index]?.pressed || (pad?.buttons[index]?.value ?? 0) > 0.5);
  // Internal held states are separate from the public edge-triggered actions.
  const held = [pressed(2), pressed(4), pressed(0), pressed(3)];
  const previousHeld = previous && previous.index === pad?.index ? previous.held : undefined;
  const state: ControllerState = {
    index: pad?.index ?? null,
    move: stick(pad?.axes[0], pad?.axes[1]),
    aim: stick(pad?.axes[2], pad?.axes[3]),
    fire: pressed(7),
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
  constructor(private readonly sink: ControllerSink) {}

  suspend(): void {
    this.sink.clear();
    this.previous = undefined;
    this.rearm = true;
  }

  update(pads: readonly (ControllerPad | null)[]): void {
    const next = sampleController(pads, this.previous);
    const previous = this.previous;
    if (next.move.x !== (previous?.move.x ?? 0) || next.move.z !== (previous?.move.z ?? 0)) this.sink.move(next.move.x, next.move.z);
    if (next.aim.x !== (previous?.aim.x ?? 0) || next.aim.z !== (previous?.aim.z ?? 0)) this.sink.aim(next.aim.x, next.aim.z);
    if (next.fire !== (previous?.fire ?? false)) this.sink.fire(next.fire);
    if (!this.rearm && previous?.index === next.index && next.index !== null) {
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
