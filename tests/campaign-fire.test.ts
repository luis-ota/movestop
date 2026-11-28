import { expect, test } from 'bun:test';
import { CampaignInput } from '../src/game/campaign-input';
import { Game } from '../src/game/game';

function setup() {
  const game = Object.create(Game.prototype) as Game;
  const g = game as unknown as Record<string, any>;
  let attempts = 0;
  let bullets = 0;
  const tryShoot = g.tryShoot.bind(game);
  Object.assign(g, {
    mode: 'campaign', state: 'playing', sandbox: null, keys: new Set(),
    player: { x: 0, z: 0, aimX: 0, aimZ: -7, angle: 0, ammo: 10, fireCd: 0 },
    touchMove: { x: 0, z: 0 }, touchAim: { x: 0, z: -1, active: false }, touchFire: false,
    pointerAimActive: false, pointer: { x: 0, y: 0 }, loadout: { trail: { color: 0xffffff } },
    fx: { sparks: () => {} }, shake: 0, emitHud: () => {},
    spawnBullet: () => { bullets++; },
    tryShoot: () => { attempts++; tryShoot(); },
  });
  return { game, g, campaign: new CampaignInput(game), attempts: () => attempts, bullets: () => bullets };
}

test('quick tap fires immediately using the latest aim without a frame', () => {
  const { g, campaign, attempts, bullets } = setup();
  campaign.setAim('touch', 1, 0);
  campaign.setFire('touch', true);
  campaign.setFire('touch', false);
  expect(attempts()).toBe(1);
  expect(bullets()).toBe(1);
  expect(g.player.ammo).toBe(9);
  expect(g.player.fireCd).toBe(0.2);
  expect(g.player.angle).toBeCloseTo(Math.PI / 2);
  expect(g.touchAim.active).toBe(true);
  expect(g.touchFire).toBe(false);
});

test('releasing touch aim preserves controller aim and firing without another attempt', () => {
  const { g, campaign, attempts } = setup();
  campaign.setAim('controller', 1, 0);
  campaign.setAim('touch', 0, 1);
  campaign.setFire('touch', true);
  campaign.setFire('controller', true);
  campaign.setAim('touch', 0, 0);
  expect(g.touchAim.active).toBe(true);
  expect(g.touchAim.x).toBe(1);
  expect(g.touchFire).toBe(true);
  campaign.setFire('touch', false);
  expect(g.touchFire).toBe(true);
  campaign.setFire('controller', false);
  expect(g.touchFire).toBe(false);
  expect(g.touchAim.active).toBe(true);
  expect(attempts()).toBe(1);
});

test('aggregate edge fires once, held ticks respect cooldown, releases never shoot', () => {
  const { g, campaign, attempts, bullets } = setup();
  campaign.setAim('touch', 0, 1);
  campaign.setFire('touch', true);
  campaign.setFire('touch', true);
  campaign.setFire('controller', true);
  campaign.setAim('controller', 1, 0);
  campaign.setAim('controller', 0, 0);
  campaign.setFire('touch', false);
  expect(attempts()).toBe(1);
  g.updateHeldFire();
  expect(bullets()).toBe(1);
  g.player.fireCd = 0;
  g.updateHeldFire();
  expect(bullets()).toBe(2);
  expect(g.player.ammo).toBe(8);
  const before = attempts();
  campaign.clear('controller');
  campaign.clear('touch');
  g.releaseInputs();
  g.updateHeldFire();
  expect(attempts()).toBe(before);
});

test('existing mouse pointerdown still attempts exactly one shot', () => {
  const { game, g, attempts, bullets } = setup();
  const listeners = new Map<string, (event: any) => void>();
  g.keys = new Set();
  g.canvas = { addEventListener: (name: string, callback: (event: any) => void) => listeners.set(name, callback) };
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  Object.assign(globalThis, { window: { addEventListener: () => {} }, document: { body: { classList: { contains: () => false } } } });
  try {
    g.bindInput();
    listeners.get('pointerdown')!({ button: 0 });
    expect(attempts()).toBe(1);
    expect(bullets()).toBe(1);
    expect(g.player.ammo).toBe(9);
  } finally {
    if (previousWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
    else Object.assign(globalThis, { window: previousWindow });
    if (previousDocument === undefined) Reflect.deleteProperty(globalThis, 'document');
    else Object.assign(globalThis, { document: previousDocument });
  }
});
