import { expect, test } from 'bun:test';
import { ControllerInput, ControllerPoller, type ControllerPad } from '../src/game/controller-input';
import { InputSources, type InputVector } from '../src/game/input-sources';
import { CampaignInput } from '../src/game/campaign-input';
import { DuelInput } from '../src/multiplayer/duel-input';
import { Game } from '../src/game/game';
import type { DuelClient } from '../src/multiplayer/duel-client';
import { setTouchAim } from '../src/game/touch-aim';

function pad(axes = [0, 0, 0, 0], buttons: number[] = []): ControllerPad {
  return { index: 0, connected: true, mapping: 'standard', axes, buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: buttons.includes(i), value: buttons.includes(i) ? 1 : 0 })) };
}

function setup() {
  const output: { move: InputVector; aim: InputVector | null; fire: boolean; actions: string[]; fireEvents: boolean[] } = {
    move: { x: 0, z: 0 }, aim: null, fire: false, actions: [], fireEvents: [],
  };
  const sources = new InputSources({
    move: (v) => { output.move = v; },
    aim: (v) => { output.aim = v; },
    fire: (v) => { output.fire = v; output.fireEvents.push(v); },
  });
  const controller = new ControllerInput({
    move: (x, z) => sources.setMove('controller', x, z),
    aim: (x, z) => sources.setAim('controller', x, z),
    fire: (on) => sources.setFire('controller', on),
    action: (kind) => output.actions.push(kind),
    clear: () => sources.clear('controller'),
  });
  controller.update([pad()]);
  return { sources, controller, output };
}

test('keyboard movement and mouse fire survive controller release and disconnect', () => {
  const { sources, controller, output } = setup();
  sources.setMove('keyboard', 0, -1);
  sources.setFire('mouse', true);
  controller.update([pad([1, 0, 0, 0], [7])]);
  expect(output.move).toEqual({ x: 1, z: 0 });
  controller.update([pad()]);
  expect(output.move).toEqual({ x: 0, z: -1 });
  expect(output.fire).toBe(true);
  controller.update([pad([1, 0, 0, 0], [7])]);
  controller.update([]);
  expect(output.move).toEqual({ x: 0, z: -1 });
  expect(output.fireEvents).toEqual([true]);
  sources.setFire('mouse', false);
  expect(output.fire).toBe(false);
});

test('touch and controller compose movement, aim and firing independently', () => {
  const { sources, controller, output } = setup();
  sources.setMove('touch', 0, 1);
  sources.setAim('touch', 0, 1);
  sources.setFire('touch', true);
  controller.update([pad([1, 0, 1, 0], [7])]);
  expect(output.move).toEqual({ x: 0, z: 1 });
  expect(output.aim).toEqual({ x: 1, z: 0 });
  controller.update([pad()]);
  expect(output.aim).toEqual({ x: 0, z: 1 });
  expect(output.fire).toBe(true);
  sources.clear('touch');
  expect(output.move).toEqual({ x: 0, z: 0 });
  expect(output.fire).toBe(false);
});

test('suspend clears immediately and held actions need release after rearm', () => {
  const { controller, output } = setup();
  controller.update([pad([1, 0, 0, 0], [0, 2, 3, 4, 7])]);
  expect(output.actions).toEqual(['slash', 'parry', 'dash', 'special']);
  controller.suspend();
  expect(output.move).toEqual({ x: 0, z: 0 });
  expect(output.fire).toBe(false);
  controller.update([]);
  controller.update([pad([0, 0, 0, 0], [0, 2, 3, 4])]);
  expect(output.actions).toHaveLength(4);
  controller.update([pad()]);
  controller.update([pad([], [0, 2, 3, 4])]);
  expect(output.actions).toHaveLength(8);
});

test('campaign adapter gives pointer ownership and falls back to held analog aim', () => {
  const state = { aim: null as InputVector | null, pointer: false, x: 0, y: 0, fire: false };
  const campaign = new CampaignInput({
    setTouchMove: () => {},
    inputShoot: () => {},
    setTouchAim: (x, z) => { state.aim = x || z ? { x, z } : null; state.fire = false; },
    setTouchFire: (on) => { state.fire = on; if (!on) state.aim = null; },
    setPointerAimActive: (on) => { state.pointer = on; },
    setPointerPosition: (x, y) => { state.x = x; state.y = y; },
  });
  campaign.setAim('controller', 1, 0);
  campaign.pointerActivity(240, 120);
  expect(state.pointer).toBe(true);
  expect(state.aim).toBeNull();
  expect([state.x, state.y]).toEqual([240, 120]);
  campaign.setAim('touch', 0, 1);
  expect(state.pointer).toBe(false);
  expect(state.aim).toEqual({ x: 0, z: 1 });
  campaign.setFire('touch', true);
  campaign.setFire('touch', false);
  expect(state.aim).toEqual({ x: 0, z: 1 });
  campaign.clear('touch');
  expect(state.pointer).toBe(true);
  campaign.clear('mouse');
  expect(state.aim).toEqual({ x: 1, z: 0 });
});

test('actual duel adapter retains keyboard and mouse intent across controller changes', () => {
  const output = { x: 0, z: 0, fire: false, aimX: 0, aimZ: 0, shots: 0 };
  const client = {
    setMove: (x: number, z: number) => { output.x = x; output.z = z; },
    setAim: (x: number, z: number) => { output.aimX = x; output.aimZ = z; },
    setFiring: (on: boolean) => { output.fire = on; },
    action: (kind: string) => { if (kind === 'shoot') output.shots++; },
  };
  const game = { setDuelMove: () => {}, setDuelAim: () => {}, setDuelFiring: () => {}, duelLocalAction: () => {} };
  const duel = new DuelInput(client as unknown as DuelClient, game as unknown as Game);
  duel.setMove(0, -1, 'keyboard');
  duel.setFiring(true, 'mouse');
  duel.setAim(0, 1, 'touch');
  duel.setFiring(true, 'touch');
  duel.setMove(1, 0, 'controller');
  duel.setFiring(true, 'controller');
  duel.clearSource('controller');
  duel.setFiring(false, 'touch');
  expect([output.x, output.z, output.fire, output.aimX, output.aimZ, output.shots]).toEqual([0, -1, true, 0, 1, 1]);
});

test('campaign adapter drives real Game aim methods without converting pointer coordinates to a stick', () => {
  const game = Object.create(Game.prototype) as Game;
  const internals = game as unknown as Record<string, any>;
  Object.assign(internals, {
    touchMove: { x: 0, z: 0 }, touchAim: { x: 0, z: -1, active: false }, touchFire: false,
    pointer: { x: 0, y: 0 }, pointerAimActive: false,
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 200 }) },
    player: { x: 0, z: 0, aimX: 0, aimZ: 0, angle: 0 },
    camera: {}, aimPlane: {}, aimPoint: { x: 0, z: 0 }, halfW: 50, halfH: 50,
    raycaster: { setFromCamera: () => {}, ray: { intersectPlane: (_plane: unknown, point: { x: number; z: number }) => { point.x = 12; point.z = 8; return point; } } },
  });
  const campaign = new CampaignInput(game);
  campaign.setAim('controller', 1, 0);
  expect(internals.touchAim.active).toBe(true);
  campaign.pointerActivity(300, 50);
  expect(internals.touchAim.active).toBe(false);
  expect(internals.pointerAimActive).toBe(true);
  expect([internals.pointer.x, internals.pointer.y]).toEqual([0.5, 0.5]);
  expect([internals.player.aimX, internals.player.aimZ]).toEqual([12, 8]);
  campaign.setAim('touch', 0, 1);
  campaign.setFire('touch', true);
  campaign.setFire('touch', false);
  expect(internals.touchAim.active).toBe(true);
  expect([internals.touchAim.x, internals.touchAim.z]).toEqual([0, 1]);
  campaign.clear('touch');
  expect(internals.pointerAimActive).toBe(true);
  expect([internals.player.aimX, internals.player.aimZ]).toEqual([12, 8]);
});

test('controller replacement and reconnect suppress held actions until released', () => {
  const { controller, output } = setup();
  const other = { ...pad([], [0, 3]), index: 1 };
  controller.update([other]);
  expect(output.actions).toEqual([]);
  controller.update([{ ...pad(), index: 1 }]);
  controller.update([other]);
  expect(output.actions).toEqual(['dash', 'special']);
  controller.update([]);
  controller.update([other]);
  expect(output.actions).toHaveLength(2);
  controller.update([{ ...pad(), index: 1 }]);
  controller.update([other]);
  expect(output.actions).toHaveLength(4);
  controller.suspend();
  controller.update([other]);
  expect(output.actions).toHaveLength(4);
});

test('poller releases on Gamepad API errors and recovers on the next scheduled frame', () => {
  const { controller, output } = setup();
  let fail = false;
  let scheduled: (() => void) | undefined;
  const poller = new ControllerPoller(
    () => { if (fail) throw new Error('Gamepad API unavailable'); return [pad([1, 0, 0, 0], [7])]; },
    (pads) => controller.update(pads),
    () => controller.suspend(),
    (next) => { scheduled = next; },
  );
  poller.frame();
  expect(output.fire).toBe(true);
  fail = true;
  scheduled!();
  expect(output.fire).toBe(false);
  expect(output.move).toEqual({ x: 0, z: 0 });
  fail = false;
  scheduled!();
  expect(output.fire).toBe(false); // A held trigger must be released after an API failure.
  expect(output.move).toEqual({ x: 1, z: 0 });
  expect(scheduled).toBeDefined();
});

test('actual duel mouse event reclaims aim even when the vector is unchanged', () => {
  let aim = { x: 0, z: 0 };
  const client = { setAim: (x: number, z: number) => { aim = { x, z }; } };
  const game = { screenAim: () => ({ x: 1, z: 0 }), setDuelAim: () => {} };
  const duel = new DuelInput(client as unknown as DuelClient, game as unknown as Game);
  const mouseMove = (duel as unknown as { onPointerMove: (e: Partial<PointerEvent>) => void }).onPointerMove;
  mouseMove({ pointerType: 'mouse', clientX: 1, clientY: 1 });
  duel.setAim(0, 1, 'controller');
  expect(aim).toEqual({ x: 0, z: 1 });
  mouseMove({ pointerType: 'mouse', clientX: 2, clientY: 2 });
  expect(aim).toEqual({ x: 1, z: 0 });
  duel.setAim(0, 0, 'mouse');
  expect(aim).toEqual({ x: 0, z: 1 });
});

test('touch aim release never releases a held fire source in campaign or duel', () => {
  let fire = false;
  const campaign = new CampaignInput({
    setTouchMove: () => {}, setTouchAim: () => { fire = false; }, inputShoot: () => {},
    setTouchFire: (on) => { fire = on; },
    setPointerAimActive: () => {}, setPointerPosition: () => {},
  });
  campaign.setFire('touch', true);
  setTouchAim(campaign, null, 0, 1);
  setTouchAim(campaign, null, 0, 0);
  expect(fire).toBe(true);
  const client = { setAim: () => {}, setFiring: (on: boolean) => { fire = on; }, action: () => {} };
  const game = { setDuelAim: () => {}, setDuelFiring: () => {}, duelLocalAction: () => {} };
  const duel = new DuelInput(client as unknown as DuelClient, game as unknown as Game);
  duel.setFiring(true);
  setTouchAim(campaign, duel, 0, 1);
  setTouchAim(campaign, duel, 0, 0);
  expect(fire).toBe(true);
});

test('repeated touch-fire cleanup releases only touch intent in campaign and duel', () => {
  for (const mode of ['campaign', 'duel'] as const) {
    const fireEvents: boolean[] = [];
    let shots = 0;
    const recordFire = (on: boolean) => { fireEvents.push(on); };
    const shoot = () => { shots++; };
    const campaign = new CampaignInput({
      setTouchMove: () => {}, setTouchAim: () => {}, inputShoot: shoot,
      setTouchFire: recordFire, setPointerAimActive: () => {}, setPointerPosition: () => {},
    });
    const client = { setFiring: recordFire, action: (kind: string) => { if (kind === 'shoot') shoot(); } };
    const game = { setDuelFiring: () => {}, duelLocalAction: () => {} };
    const duel = new DuelInput(client as unknown as DuelClient, game as unknown as Game);
    const setFire = (source: 'touch' | 'controller' | 'mouse' | 'keyboard', on: boolean) => {
      if (mode === 'campaign') campaign.setFire(source, on);
      else duel.setFiring(on, source);
    };
    const resetTouchFire = () => {
      setFire('touch', false);
      setFire('touch', false);
    };

    resetTouchFire();
    expect(fireEvents).toEqual([]);
    expect(shots).toBe(0);

    for (const other of ['controller', 'mouse', 'keyboard'] as const) {
      fireEvents.length = 0;
      shots = 0;
      setFire(other, true);
      setFire('touch', true);
      resetTouchFire();
      expect(fireEvents).toEqual([true]);
      expect(shots).toBe(1);
      setFire(other, false);
      expect(fireEvents).toEqual([true, false]); // Touch did not stay latched.
    }

    fireEvents.length = 0;
    shots = 0;
    setFire('touch', true);
    resetTouchFire();
    expect(fireEvents).toEqual([true, false]);
    expect(shots).toBe(1);
  }
});
