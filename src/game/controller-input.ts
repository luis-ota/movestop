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
