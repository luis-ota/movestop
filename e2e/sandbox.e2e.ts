/**
 * Browser checks for the dev sandbox enemies (Estátua and Sombra).
 *
 *   bun run test:e2e
 *
 * Opens `/?sandbox` and drives the game through the dev-only `__MOVESTOP__`
 * handle. See e2e/harness.ts for how the server and browser are started.
 *
 * Not picked up by `bun test` (the file name has no `.test.`).
 */
import type { Page } from 'playwright';
import { runE2E, type E2EContext, type Scenario } from './harness';

let check: E2EContext['check'] = () => {};

/** Adapts a (page) scenario to the harness, keeping its name for error reports. */
function scenario(fn: (page: Page) => Promise<void>): Scenario {
  const run: Scenario = async (ctx) => {
    check = ctx.check;
    await fn(ctx.page);
  };
  Object.defineProperty(run, 'name', { value: fn.name });
  return run;
}

// ---------------------------------------------------------------- page helpers
// Everything below runs against window.__MOVESTOP__ (exposed only in dev builds).

async function resetArena(page: Page, invulnerable: boolean): Promise<void> {
  await page.evaluate((inv) => {
    const g = (window as any).__MOVESTOP__.game;
    g.sandboxClear();
    g.setSandboxOption('invulnerable', inv);
    g.setSandboxOption('infiniteAmmo', true);
  }, invulnerable);
  await page.waitForFunction(() => (window as any).__MOVESTOP__.game.state === 'playing');
  // back to the spawn: earlier scenarios walk the player around, and ending up
  // next to cover changes line of sight for the next one
  await page.evaluate(() => {
    const p = (window as any).__MOVESTOP__.game.player;
    p.x = p.spawnX;
    p.z = p.spawnZ;
    p.vx = 0;
    p.vz = 0;
  });
}

/** Spawns `type` at an offset from the player, already past its spawn grace. */
async function spawnNear(page: Page, type: string, dx: number, dz: number): Promise<void> {
  await page.evaluate(
    ([t, x, z]) => {
      const g = (window as any).__MOVESTOP__.game;
      const p = g.player;
      // sandboxSpawn('cursor') reads the aim point; it is set right before the call
      p.aimX = p.x + (x as number);
      p.aimZ = p.z + (z as number);
      g.sandboxSpawn(t, 'cursor');
      const e = g.enemies.filter((n: any) => n.alive && n.type === t).pop();
      e.grace = 0;
    },
    [type, dx, dz] as const,
  );
}

async function enemy(page: Page, type: string) {
  return page.evaluate((t) => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === t);
    if (!e) return null;
    return { x: e.x, z: e.z, hp: e.hp, visibility: e.visibility, windup: e.windup, attackKind: e.attackKind };
  }, type);
}

async function counters(page: Page) {
  return page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    return { kills: g.kills, deaths: g.deaths, state: g.state };
  });
}

/** Moves the real mouse over an enemy, so the game's own aiming points at it. */
async function pointAt(page: Page, type: string): Promise<boolean> {
  const screen = await page.evaluate((t) => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === t);
    if (!e) return null;
    // the game aims on a plane 0.55 above the ground
    const v = g.camera.position.clone().set(e.x, 0.55, e.z).project(g.camera);
    return { x: ((v.x + 1) / 2) * window.innerWidth, y: ((1 - v.y) / 2) * window.innerHeight };
  }, type);
  if (!screen) return false;
  await page.mouse.move(screen.x, screen.y);
  // the game reads the mouse on its next frame; on a busy machine that can take
  // a while, so wait until its aim really points at the target
  await page
    .waitForFunction(
      (t) => {
        const g = (window as any).__MOVESTOP__.game;
        const p = g.player;
        const e = g.enemies.find((n: any) => n.alive && n.type === t);
        if (!e) return true;
        const want = Math.atan2(e.x - p.x, e.z - p.z);
        const aim = Math.atan2(p.aimX - p.x, p.aimZ - p.z);
        const diff = Math.abs(Math.atan2(Math.sin(want - aim), Math.cos(want - aim)));
        return diff < 0.08;
      },
      type,
      { timeout: 3000 },
    )
    .catch(() => {});
  return true;
}

/**
 * Keeps a target still for a shooting check: a long spawn grace skips its AI
 * (no strafing out of the line of fire, no shooting back). The hit rules being
 * checked do not depend on the AI.
 */
async function holdStill(page: Page, type: string): Promise<void> {
  await page.evaluate((t) => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.filter((n: any) => n.alive && n.type === t).pop();
    e.grace = 999;
  }, type);
}

/**
 * Fires a few shots at `type`, moving between them so the bullets fly. Bullets
 * freeze with the world, so it keeps walking until every player bullet has
 * landed; stopping early used to leave shots hanging in the air (a flaky miss).
 */
async function shootAt(page: Page, type: string, shots: number): Promise<void> {
  for (let i = 0; i < shots; i++) {
    if (!(await pointAt(page, type))) break;
    await page.waitForTimeout(60); // one frame for the aim to follow the mouse
    await page.keyboard.press('Space');
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(220);
    await page.keyboard.up('KeyA');
    await page.waitForTimeout(80);
  }
  await page.keyboard.down('KeyD');
  await page
    .waitForFunction(
      () => !(window as any).__MOVESTOP__.game.bullets.some((b: any) => b.alive && b.owner === 'player'),
      null,
      { timeout: 3000 },
    )
    .catch(() => {});
  await page.keyboard.up('KeyD');
}

const dist = (a: { x: number; z: number } | null, b: { x: number; z: number } | null) =>
  a && b ? Math.hypot(a.x - b.x, a.z - b.z) : NaN;

// ---------------------------------------------------------------- scenarios

async function statueClock(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'statue', 0, -7);

  const a = await enemy(page, 'statue');
  await page.waitForTimeout(1200);
  const b = await enemy(page, 'statue');
  check('Estátua anda com o jogador parado', dist(a, b) > 0.6, { metros: dist(a, b) });

  await page.keyboard.down('KeyD');
  await page.waitForTimeout(450); // time scale ramps up
  const c = await enemy(page, 'statue');
  await page.waitForTimeout(600);
  const d = await enemy(page, 'statue');
  await page.keyboard.up('KeyD');
  check('Estátua congela com o jogador andando', dist(c, d) < 0.05, { metros: dist(c, d) });
}

async function bulletsVsStone(page: Page): Promise<void> {
  // control: the same aiming must kill a gunner, otherwise the statue result means nothing
  await resetArena(page, true);
  await spawnNear(page, 'gunner', 0, -5);
  await holdStill(page, 'gunner');
  const before = await counters(page);
  await shootAt(page, 'gunner', 4);
  const after = await counters(page);
  const aimWorks = after.kills > before.kills;
  check('controle: a mesma mira mata um Atirador', aimWorks, { abates: after.kills - before.kills });

  await resetArena(page, true);
  await spawnNear(page, 'statue', 0, -5);
  await holdStill(page, 'statue');
  const s0 = await enemy(page, 'statue');
  await shootAt(page, 'statue', 4);
  const s1 = await enemy(page, 'statue');
  check('Estátua não leva dano de bala', aimWorks && s1 !== null && s1.hp === s0?.hp, { hpAntes: s0?.hp, hpDepois: s1?.hp });
}

async function statueGrab(page: Page): Promise<void> {
  await resetArena(page, false);
  await spawnNear(page, 'statue', 0, -1);
  const hp = () => page.evaluate(() => (window as any).__MOVESTOP__.game.player.hp as number);
  const before = { ...(await counters(page)), hp: await hp() };
  await page.waitForTimeout(1800);
  const after = { ...(await counters(page)), hp: await hp() };
  // a hit: a life lost, or the run ended when it was the last one
  const hit = after.deaths > before.deaths || after.hp < before.hp;
  check('agarrão da Estátua acerta quem fica parado', hit, { mortes: after.deaths - before.deaths, vida: [before.hp, after.hp] });
  await page.waitForFunction(() => (window as any).__MOVESTOP__.game.state === 'playing', null, { timeout: 5000 });
  check('sandbox faz o jogador renascer', true, { estado: 'playing' });
}

async function ninjaCloak(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'ninja', 5, -5);
  await page.waitForTimeout(400);
  const still = await enemy(page, 'ninja');
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(500);
  const moving = await enemy(page, 'ninja');
  const radar = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ninja');
    return e.visibility >= e.def.cloak.radarAbove;
  });
  await page.keyboard.up('KeyS');
  check('Sombra visível com o tempo parado', (still?.visibility ?? 0) > 0.95, { visibilidade: still?.visibility });
  check('Sombra some com o tempo andando', (moving?.visibility ?? 1) < 0.25, { visibilidade: moving?.visibility });
  check('Sombra some do radar quando escondida', !radar, { noRadar: radar });
}

async function ninjaStrike(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'ninja', 0, -1.2);
  // short nudges so world time reaches the strike trigger, then stand still;
  // repeated (not one long press) so a slow machine cannot let the strike land
  const striking = () =>
    page.evaluate(() => {
      const g = (window as any).__MOVESTOP__.game;
      const e = g.enemies.find((n: any) => n.alive && n.type === 'ninja');
      return Boolean(e && e.attackKind === 'strike' && e.windup > 0);
    });
  for (let i = 0; i < 25 && !(await striking()); i++) {
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(80);
    await page.keyboard.up('KeyA');
    await page.waitForTimeout(250);
  }
  if (!(await striking())) throw new Error('a Sombra não começou o golpe');
  // the world slows down smoothly; wait until it has fully stopped
  await page.waitForFunction(() => (window as any).__MOVESTOP__.game.timeScale === 0, null, { timeout: 3000 });
  const a = await enemy(page, 'ninja');
  await page.waitForTimeout(700);
  const b = await enemy(page, 'ninja');
  check('golpe da Sombra congela com o tempo parado', a !== null && b !== null && a.windup === b.windup, {
    windupA: a?.windup,
    windupB: b?.windup,
  });
  check('golpe da Sombra aparece por inteiro', (b?.visibility ?? 0) > 0.95, { visibilidade: b?.visibility });
}

async function ninjaParry(page: Page): Promise<void> {
  await resetArena(page, false);
  await spawnNear(page, 'ninja', 0, -1.2);
  await pointAt(page, 'ninja');
  await page.waitForTimeout(60);
  const before = await counters(page);
  // open the parry window first, then make the strike land a frame or two later,
  // so the check is about "parry kills the ninja", not about frame timing
  await page.keyboard.press('KeyE');
  await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const p = g.player;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ninja');
    e.attackKind = 'strike';
    e.windupClock = 'real';
    e.windup = 0.03;
    e.windupMax = 0.5;
    e.aimAngle = Math.atan2(p.x - e.x, p.z - e.z);
  });
  await page.waitForTimeout(250);
  const after = await counters(page);
  check('aparar o golpe mata a Sombra', after.kills > before.kills && after.deaths === before.deaths, {
    abates: after.kills - before.kills,
    mortes: after.deaths - before.deaths,
  });
}

// ---------------------------------------------------------------- navigation

/**
 * Traps a statue in an invisible U of solids, open on the side away from the
 * player, and lets it walk (it moves while the player stands still). With the
 * flow field it walks out of the cup and around; straight-line seeking grinds
 * into the bottom of the U forever. `withNav: false` proves the check can fail.
 */
async function escapesCup(page: Page, withNav: boolean): Promise<number> {
  await resetArena(page, true);
  await spawnNear(page, 'statue', 0, -6);
  return page.evaluate(async (nav) => {
    const g = (window as any).__MOVESTOP__.game;
    const p = g.player;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'statue');
    e.x = Math.round(e.x);
    e.z = Math.round(e.z);
    const wall = (x: number, z: number) => ({ minX: x - 0.5, maxX: x + 0.5, minZ: z - 0.5, maxZ: z + 0.5, active: true, kind: 'wall' });
    const cup = [];
    for (let dx = -2; dx <= 2; dx++) cup.push(wall(e.x + dx, e.z + 1.5)); // bottom, toward the player
    for (let dz = -1; dz <= 1; dz++) cup.push(wall(e.x - 2, e.z + dz + 0.5), wall(e.x + 2, e.z + dz + 0.5));
    g.colliders.push(...cup);
    const saved = g.nav;
    if (!nav) g.nav = null;
    const start = Math.hypot(e.x - p.x, e.z - p.z);
    await new Promise((r) => setTimeout(r, 9000));
    const end = Math.hypot(e.x - p.x, e.z - p.z);
    g.nav = saved;
    for (const c of cup) c.active = false;
    return start - end;
  }, withNav);
}

async function navigationAroundCover(page: Page): Promise<void> {
  const withNav = await escapesCup(page, true);
  check('com navegação a Estátua sai da cobertura em U e chega perto', withNav > 3, { aproximou: +withNav.toFixed(2) });
  const without = await escapesCup(page, false);
  check('controle: sem navegação ela fica presa no U', without < 1.5, { aproximou: +without.toFixed(2) });
}

/** #7: slashing in place keeps the world running, so enemies answer. */
async function actionsMoveTime(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'gunner', 0, -7);
  const before = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'gunner');
    return { x: e.x, z: e.z, t: g.levelTime };
  });
  // slash away from it: the swing must not reach it, only the world clock matters
  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 20);
  // wait for the world to settle to a full stop before acting
  await page.waitForFunction(() => (window as any).__MOVESTOP__.game.timeScale === 0, null, { timeout: 3000 });
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('KeyF');
    await page.waitForTimeout(280);
  }
  const after = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'gunner');
    return { x: e.x, z: e.z, t: g.levelTime };
  });
  const worldTime = after.t - before.t;
  const enemyMoved = Math.hypot(after.x - before.x, after.z - before.z);
  check('cortar parado faz o tempo do mundo andar', worldTime > 0.4, { segundosDoMundo: +worldTime.toFixed(2) });
  check('cortar parado dá tempo para o inimigo reagir', enemyMoved > 0.3, { metros: +enemyMoved.toFixed(2) });
  await page.waitForFunction(() => (window as any).__MOVESTOP__.game.timeScale === 0, null, { timeout: 3000 });
  const idle = await page.evaluate(() => (window as any).__MOVESTOP__.game.levelTime);
  await page.waitForTimeout(600);
  const idleAfter = await page.evaluate(() => (window as any).__MOVESTOP__.game.levelTime);
  check('sem agir, o tempo volta a parar', idleAfter === idle, { delta: idleAfter - idle });
}

/**
 * #15 setup: a gunner 7 m away, holding fire, and one of its bullets `gap`
 * metres in front of the player flying at him. The player faces the bullet.
 */
/** `gap` in metres, or 'late': beyond what the bullet can cover inside the deflect window. */
async function bulletAtPlayer(page: Page, gap: number | 'late'): Promise<string> {
  await setDifficulty(page, 'hard');
  await resetArena(page, true);
  await spawnNear(page, 'gunner', 0, -7);
  await holdStill(page, 'gunner');
  // the aim follows the mouse every frame: point it at the gunner, the way the bullet comes from
  await pointAt(page, 'gunner');
  await page.waitForTimeout(60);
  return page.evaluate((d) => {
    const g = (window as any).__MOVESTOP__.game;
    const p = g.player;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'gunner');
    e.fireTimer = 99;
    for (const b of g.bullets) if (b.alive) g.removeBullet(b);
    // a fresh guard: earlier scenarios may have left it cooling down
    p.parryCd = 0;
    p.parryRecovery = 0;
    p.parryTime = 0;
    const a = Math.atan2(e.x - p.x, e.z - p.z); // from the player toward the gunner
    p.aimX = p.x + Math.sin(a) * 5;
    p.aimZ = p.z + Math.cos(a) * 5;
    p.angle = a;
    const speed = e.def.bulletSpeed;
    // the guard's real reach depends on the loadout (skin, upgrades): read it
    const reach = p.parryRadius * 0.45;
    if (d === 'late') d = reach + speed * g.difficulty.bulletParryWindow * 1.6 + 0.25;
    g.spawnBullet(p.x + Math.sin(a) * d, p.z + Math.cos(a) * d, a + Math.PI, speed, 'enemy', 0xff0000, 0xff0000, 1, false, e);
    return g.difficulty.id as string;
  }, gap as number | string);
}

async function deflectNeedsTiming(page: Page): Promise<void> {
  // the old exploit: a bullet frozen inside the old 1.9 m guard, parry at leisure.
  // Now it must reach the blade within the short bullet window: from 1.8 m it does not.
  const difficulty = await bulletAtPlayer(page, 'late');
  await page.waitForFunction(() => (window as any).__MOVESTOP__.game.timeScale === 0, null, { timeout: 3000 });
  const guardUp = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    g.tryParry();
    return g.player.parryTime > 0;
  });
  await page.waitForTimeout(700);
  const frozen = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    return { parried: g.bullets.filter((b: any) => b.alive && b.owner === 'parried').length };
  });
  check('bala congelada perto não é rebatida só por apertar aparar', guardUp && frozen.parried === 0, { difficulty, guardUp, ...frozen });

  // the real thing: guard up as the bullet arrives
  await bulletAtPlayer(page, 1.3);
  await page.evaluate(() => (window as any).__MOVESTOP__.game.tryParry());
  await page
    .waitForFunction(() => (window as any).__MOVESTOP__.game.bullets.some((b: any) => b.alive && b.owner === 'parried'), null, { timeout: 3000 })
    .catch(() => {});
  const timed = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const b = g.bullets.find((n: any) => n.alive && n.owner === 'parried');
    const e = g.enemies.find((n: any) => n.alive && n.type === 'gunner');
    if (!b || !e) return { parried: false, towardShooter: false };
    const toShooter = Math.atan2(e.x - b.x, e.z - b.z);
    const flying = Math.atan2(b.vx, b.vz);
    const off = Math.abs(Math.atan2(Math.sin(toShooter - flying), Math.cos(toShooter - flying)));
    return { parried: true, towardShooter: off < 0.1, off: +off.toFixed(3) };
  });
  check('aparo no tempo certo deflete e manda a bala em quem atirou', timed.parried && timed.towardShooter, timed);
  await page.keyboard.down('KeyA');
  await page
    .waitForFunction(() => !(window as any).__MOVESTOP__.game.enemies.some((n: any) => n.alive && n.type === 'gunner'), null, { timeout: 4000 })
    .catch(() => {});
  await page.keyboard.up('KeyA');
  const dead = await page.evaluate(() => !(window as any).__MOVESTOP__.game.enemies.some((n: any) => n.alive && n.type === 'gunner'));
  check('a bala defletida mata com um acerto', dead, {});
}

async function slashCutsBullets(page: Page): Promise<void> {
  await bulletAtPlayer(page, 1.2);
  await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    g.player.slashCombo = 2; // the finisher used to send one back
    g.player.slashWindow = 0.5;
    g.trySlash();
  });
  await page.waitForTimeout(200);
  const after = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    return {
      parried: g.bullets.filter((b: any) => b.alive && b.owner === 'parried').length,
      enemy: g.bullets.filter((b: any) => b.alive && b.owner === 'enemy').length,
    };
  });
  check('o corte destrói a bala mas não rebate (só o aparo rebate)', after.parried === 0 && after.enemy === 0, after);
}

/** Counts how many dodges start while shooting at a gunner `range` metres away. */
async function dodgesOn(page: Page, difficulty: 'hard' | 'impossible', range = 10): Promise<number> {
  await page.evaluate((d) => {
    const m = (window as any).__MOVESTOP__;
    m.save.difficulty = d;
    m.applyLoadout();
    const g = m.game;
    g.__dodges = 0;
    const original = Object.getPrototypeOf(g).updateDodge;
    g.updateDodge = function (e: any, dt: number, threats: any) {
      const before = e.dodgeTime > 0;
      const r = original.call(this, e, dt, threats);
      if (!before && e.dodgeTime > 0) g.__dodges++;
      return r;
    };
  }, difficulty);
  await resetArena(page, true);
  await spawnNear(page, 'gunner', 0, -range);
  await shootAt(page, 'gunner', range < 5 ? 2 : 6);
  return page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    delete g.updateDodge; // back to the prototype method
    return g.__dodges;
  });
}

async function dodgeOnlyOnImpossible(page: Page): Promise<void> {
  const hard = await dodgesOn(page, 'hard');
  const impossible = await dodgesOn(page, 'impossible');
  // point blank: the bullet lands before the gunner can read it
  const close = await dodgesOn(page, 'impossible', 3);
  await page.evaluate(() => {
    const m = (window as any).__MOVESTOP__;
    m.save.difficulty = 'hard';
    m.applyLoadout();
  });
  check('no Difícil os inimigos não desviam de tiro', hard === 0, { desvios: hard });
  check('no Impossível os inimigos desviam de tiro de longe', impossible > 0, { desvios: impossible });
  check('no Impossível um tiro à queima-roupa não dá tempo de reagir', close === 0, { desvios: close });
}

// ---------------------------------------------------------------- ronin and boss

async function ronin(page: Page) {
  return page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
    if (!e) return null;
    return { x: e.x, z: e.z, hp: e.hp, phase: e.ronin.phase, mode: e.ronin.mode, attack: e.ronin.attack };
  });
}

/** Puts the ronin in a given state, e.g. the vulnerable recovery after his heavy cut. */
async function setRonin(page: Page, patch: Record<string, unknown>, hp?: number): Promise<void> {
  await page.evaluate(
    ([p, h]) => {
      const g = (window as any).__MOVESTOP__.game;
      const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
      Object.assign(e.ronin, p);
      if (typeof h === 'number') e.hp = h;
    },
    [patch, hp] as const,
  );
}

/** One katana swing aimed at the ronin. */
async function slashRonin(page: Page): Promise<void> {
  await pointAt(page, 'ronin');
  await page.waitForTimeout(60);
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(80);
}

async function roninParriesBullets(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'ronin', 0, -6);
  const before = await ronin(page);
  await shootAt(page, 'ronin', 4);
  const after = await ronin(page);
  check('Ronin apara todas as balas', after !== null && after.hp === before?.hp && after.phase === 1, {
    hpAntes: before?.hp,
    hpDepois: after?.hp,
  });
  const bar = await page.evaluate(() => (window as any).__MOVESTOP__.game.bossBar());
  check('Ronin aparece na barra de chefe com 6 acertos', bar.max === 6 && bar.hp === 6, bar);
}

/** Parry animations: the player's guard pose and the Ronin's blade guard. */
async function parryAnimations(page: Page): Promise<void> {
  await resetArena(page, true);
  await page.waitForTimeout(400); // parry cooldown from earlier scenarios
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(90);
  const player = await page.evaluate(() => {
    const a = (window as any).__MOVESTOP__.game.player.avatar;
    return { guard: +a.guardAmount().toFixed(2), bladeOut: a.blade.visible, katanaYaw: +a.katana.rotation.y.toFixed(2) };
  });
  check('aparo do jogador: lâmina sacada e atravessada na guarda', player.bladeOut && player.katanaYaw > 1.2, player);

  await spawnNear(page, 'ronin', 0, -6);
  await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
    e.ronin.cooldown = 99; // keep him from attacking during the check
    g.__guards = 0;
    g.__maxYaw = 0;
    const original = e.avatar.guard.bind(e.avatar);
    e.avatar.guard = () => {
      g.__guards++;
      original();
    };
    const blade = e.avatar.guardBlade;
    const watch = () => {
      g.__maxYaw = Math.max(g.__maxYaw, blade.rotation.y);
      if (e.alive) requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  await shootAt(page, 'ronin', 3);
  const ronin = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    return { guards: g.__guards, maxBladeYaw: +g.__maxYaw.toFixed(2) };
  });
  check('Ronin apara com a lâmina na guarda', ronin.guards > 0 && ronin.maxBladeYaw > 1, ronin);
}

async function roninShurikenFan(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'ronin', 0, -6);
  const fan = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const p = g.player;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
    const t = e.ronin.tuning;
    const before = new Set(g.bullets);
    g.startRoninAttack(e, e.ronin, 'shuriken', Math.atan2(p.x - e.x, p.z - e.z));
    g.releaseRoninAttack(e, e.ronin, Math.hypot(p.x - e.x, p.z - e.z));
    const stars = g.bullets.filter((b: any) => !before.has(b));
    const angles = stars.map((b: any) => Math.atan2(b.vx, b.vz)).sort((a: number, b: number) => a - b);
    const gaps = angles.slice(1).map((a: number, i: number) => a - angles[i]);
    return {
      count: stars.length,
      expected: t.shuriken.count[0],
      fromCentre: stars.map((b: any) => +Math.hypot(b.x - e.x, b.z - e.z).toFixed(3)),
      throwOffset: t.throwOffset,
      gaps: gaps.map((x: number) => +x.toFixed(3)),
      spread: t.shuriken.spread,
    };
  });
  check(
    'shurikens saem a throwOffset do centro',
    fan.count === fan.expected && fan.fromCentre.every((d: number) => Math.abs(d - fan.throwOffset) < 0.01),
    fan,
  );
  check('shurikens espaçadas pelo spread', fan.gaps.every((gap: number) => Math.abs(gap - fan.spread) < 0.01), fan);
}

/** Walks left and right for `ms` so world time runs without drifting far. */
async function pace(page: Page, ms: number): Promise<void> {
  const end = Date.now() + ms;
  let left = true;
  while (Date.now() < end) {
    const key = left ? 'KeyA' : 'KeyD';
    await page.keyboard.down(key);
    await page.waitForTimeout(250);
    await page.keyboard.up(key);
    left = !left;
  }
}

async function setDifficulty(page: Page, d: 'hard' | 'impossible'): Promise<void> {
  await page.evaluate((diff) => {
    const m = (window as any).__MOVESTOP__;
    m.save.difficulty = diff;
    m.applyLoadout();
  }, d);
}

/** Logs every Ronin attack start (and fan size) for a few seconds of play. */
async function roninAttackLog(page: Page, difficulty: 'hard' | 'impossible') {
  await setDifficulty(page, difficulty);
  await resetArena(page, true);
  await spawnNear(page, 'ronin', 0, -6);
  await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
    e.ronin.cooldown = 0;
    e.ronin.comboCd = 0;
    e.ronin.rushCd = 0;
    g.__log = [];
    const proto = Object.getPrototypeOf(g);
    g.startRoninAttack = function (en: any, r: any, attack: string, aim: number) {
      g.__log.push(attack);
      return proto.startRoninAttack.call(this, en, r, attack, aim);
    };
    g.fireRoninProjectile = function (en: any, kind: string, count?: number, spread?: number, speed?: number) {
      if (count !== undefined) g.__log.push(`fan:${count}`);
      return proto.fireRoninProjectile.call(this, en, kind, count, spread, speed);
    };
  });
  await pace(page, 3500);
  const log: string[] = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    delete g.startRoninAttack;
    delete g.fireRoninProjectile;
    return g.__log;
  });
  await setDifficulty(page, 'hard');
  return log;
}

/** #13: the dash charges, then runs the lane over several frames. */
async function roninDashIsARun(page: Page): Promise<void> {
  await setDifficulty(page, 'impossible');
  await resetArena(page, true);
  await spawnNear(page, 'ronin', 0, -6);
  const charge = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const p = g.player;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
    e.ronin.queue = [];
    g.startRoninAttack(e, e.ronin, 'rush', Math.atan2(p.x - e.x, p.z - e.z));
    return e.ronin.timer;
  });
  check('no Impossível o dash carrega 0,7 s antes de sair (antes ~0,29 s)', Math.abs(charge - 0.7) < 1e-6, { carga: charge });
  // skip the charge, then watch the run frame by frame while time moves
  const run = await page.evaluate(async () => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
    e.ronin.timer = 0.001;
    let last = { x: e.x, z: e.z };
    const start = { ...last };
    let maxStep = 0;
    let frames = 0;
    let runFrames = 0;
    while (frames < 240) {
      g.player.actionPulse = 1; // keep the world running, as if the player kept acting
      await new Promise((r) => requestAnimationFrame(r));
      frames++;
      const step = Math.hypot(e.x - last.x, e.z - last.z);
      maxStep = Math.max(maxStep, step);
      last = { x: e.x, z: e.z };
      if (e.ronin.mode === 'run') runFrames++;
      if (runFrames > 0 && e.ronin.mode !== 'run') break;
    }
    return { runFrames, maxStep: +maxStep.toFixed(3), total: +Math.hypot(e.x - start.x, e.z - start.z).toFixed(2) };
  });
  check('o dash percorre a faixa em vários quadros (não teleporta)', run.runFrames >= 4 && run.maxStep < 1 && run.total > 2, run);
  // and it is world time: with the world stopped he hangs mid-run
  const frozen = await page.evaluate(async () => {
    const g = (window as any).__MOVESTOP__.game;
    const p = g.player;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
    p.x = e.x + Math.sin(e.angle + Math.PI) * 6; // in front of him again
    p.z = e.z + Math.cos(e.angle + Math.PI) * 6;
    e.ronin.queue = [];
    g.startRoninAttack(e, e.ronin, 'rush', Math.atan2(p.x - e.x, p.z - e.z));
    e.ronin.timer = 0;
    p.actionPulse = 0;
    g.timeScale = 0.3;
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    while (g.timeScale > 0) await new Promise((r) => requestAnimationFrame(r));
    const at = { x: e.x, z: e.z, mode: e.ronin.mode };
    for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
    return { mode: at.mode, moved: +Math.hypot(e.x - at.x, e.z - at.z).toFixed(4) };
  });
  check('com o tempo parado o dash congela no meio do caminho', frozen.mode === 'run' && frozen.moved === 0, frozen);
  await setDifficulty(page, 'hard');
}

/** #13: stepping out of the lane while he runs makes him miss; standing in it does not. */
async function roninDashCanBeSidestepped(page: Page): Promise<void> {
  const hitsWith = async (sidestep: boolean) => {
    await resetArena(page, true);
    await spawnNear(page, 'ronin', 0, -6);
    return page.evaluate(async (side) => {
      const g = (window as any).__MOVESTOP__.game;
      const p = g.player;
      const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
      let hits = 0;
      const original = g.events.onPlayerHit;
      g.events.onPlayerHit = () => {
        hits++;
        original();
      };
      p.invuln = 0;
      e.ronin.queue = [];
      e.ronin.meleeCd = 99; // only the dash counts here
      g.startRoninAttack(e, e.ronin, 'rush', Math.atan2(p.x - e.x, p.z - e.z));
      e.ronin.timer = 0.001;
      // keep the world running (the player "moves") until the run is over
      g.slowmo = 0;
      for (let i = 0; i < 300 && e.ronin.mode !== 'stalk'; i++) {
        if (side && e.ronin.mode === 'run' && !g.__stepped) {
          g.__stepped = true;
          p.x += 2.2; // a sidestep out of the 0.9 m lane
        }
        p.actionPulse = 1;
        await new Promise((r) => requestAnimationFrame(r));
      }
      delete g.__stepped;
      g.events.onPlayerHit = original;
      return hits;
    }, sidestep);
  };
  const stood = await hitsWith(false);
  const stepped = await hitsWith(true);
  check('ficar na faixa do dash leva o golpe', stood === 1, { golpes: stood });
  check('desviar para o lado durante o dash escapa', stepped === 0, { golpes: stepped });
}

/** #13: glued to him, the sword comes even while his attack pause runs. */
async function roninCutsUpClose(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'ronin', 0, -1.9);
  await setRonin(page, { mode: 'stalk', cooldown: 99, meleeCd: 0 });
  await page.keyboard.down('KeyA');
  await page
    .waitForFunction(() => (window as any).__MOVESTOP__.game.enemies.find((n: any) => n.alive && n.type === 'ronin')?.ronin.mode !== 'stalk', null, {
      timeout: 3000,
    })
    .catch(() => {});
  await page.keyboard.up('KeyA');
  const r = await ronin(page);
  check('colado no Ronin, ele corta mesmo durante a pausa entre ataques', r?.attack === 'heavy' || r?.mode === 'recover', r);
}

/** A barrel blast costs the Ronin one hit, even outside his opening; it is never a one-shot. */
async function barrelHurtsRonin(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'ronin', 0, -6);
  const result = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
    const b = g.barrels.find((n: any) => n.alive);
    if (!b) return { barrel: false };
    Object.assign(e.ronin, { mode: 'stalk', cooldown: 99, meleeCd: 99, rushCd: 99 });
    // stand him right next to it, inside the blast
    e.x = b.x + 1;
    e.z = b.z;
    const before = { hp: e.hp, phase: e.ronin.phase };
    g.explodeBarrel(b);
    return { barrel: true, alive: e.alive, before, after: { hp: e.hp, phase: e.ronin.phase, mode: e.ronin.mode } };
  });
  check(
    'barril tira 1 acerto do Ronin (mesmo fora da janela), sem matar',
    result.barrel === true && result.alive === true && result.after!.hp === result.before!.hp - 1 && result.after!.mode === 'dash',
    result,
  );
}

/** The Iai costs the Ronin 3 hits with his guard down and 2 with it up; never a one-shot. */
async function iaiHurtsRonin(page: Page): Promise<void> {
  const hpAfterIai = async (mode: string) => {
    await resetArena(page, true);
    await spawnNear(page, 'ronin', 0, -2.5);
    return page.evaluate((m) => {
      const g = (window as any).__MOVESTOP__.game;
      const p = g.player;
      const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
      Object.assign(e.ronin, { phase: 2, mode: m, timer: 2, cooldown: 99, meleeCd: 99, rushCd: 99 });
      e.hp = 3;
      p.aimX = e.x;
      p.aimZ = e.z;
      p.specialCd = 0;
      g.focus = 100;
      g.trySpecial();
      return { alive: e.alive, hp: e.hp };
    }, mode);
  };
  const guarded = await hpAfterIai('stalk');
  const open = await hpAfterIai('recover');
  check('Iai com a guarda alta tira 2 acertos do Ronin', guarded.alive && guarded.hp === 1, guarded);
  check('Iai com a guarda baixa tira 3 acertos (aqui, o último)', !open.alive, open);
}

async function roninComboOnImpossible(page: Page): Promise<void> {
  const impossible = await roninAttackLog(page, 'impossible');
  check(
    'no Impossível o Ronin abre com o combo: avanço → 2 shurikens → golpe pesado',
    impossible.slice(0, 4).join(' ') === 'rush flank fan:2 heavy',
    { ataques: impossible },
  );
  const hard = await roninAttackLog(page, 'hard');
  check('no Difícil ele usa o dash para se aproximar, mas sem combo', hard[0] === 'rush' && !hard.includes('flank'), { ataques: hard });
}

/** Phase 2: the dash after a hit also marks three sky arrows; phase 1 marks none. */
async function roninSkyArrows(page: Page): Promise<void> {
  const arrowsAfterDash = async (phase: 1 | 2) => {
    await resetArena(page, true);
    await spawnNear(page, 'ronin', 0, -6);
    await setRonin(page, { phase, mode: 'dash', timer: 0.001, cooldown: 99 });
    await page.keyboard.down('KeyA');
    await page
      .waitForFunction(() => (window as any).__MOVESTOP__.game.enemies.find((n: any) => n.alive && n.type === 'ronin')?.ronin.mode !== 'dash', null, {
        timeout: 3000,
      })
      .catch(() => {});
    await page.keyboard.up('KeyA');
    return page.evaluate(() => {
      const g = (window as any).__MOVESTOP__.game;
      const arrows = g.hazards.filter((h: any) => h.active && h.kind === 'skyarrow');
      return { count: arrows.length, falling: arrows.every((h: any) => h.drop && h.drop.position.y > 1) };
    });
  };
  const one = await arrowsAfterDash(1);
  check('fase 1: o salto não chama flechas do céu', one.count === 0, one);
  const two = await arrowsAfterDash(2);
  check('fase 2: o salto marca 3 flechas caindo do céu', two.count === 3 && two.falling, two);
  // they fall in world time: standing still keeps them up
  const still = await page.evaluate(() => (window as any).__MOVESTOP__.game.hazards.filter((h: any) => h.kind === 'skyarrow').length);
  await page.waitForTimeout(1200);
  const stillAfter = await page.evaluate(() => (window as any).__MOVESTOP__.game.hazards.filter((h: any) => h.kind === 'skyarrow').length);
  check('com o tempo parado as flechas ficam no ar', still === 3 && stillAfter === 3, { antes: still, depois: stillAfter });
  await pace(page, 2500);
  const landed = await page.evaluate(() => (window as any).__MOVESTOP__.game.hazards.filter((h: any) => h.kind === 'skyarrow').length);
  check('andando, elas caem e somem', landed === 0, { restantes: landed });
}

async function roninOnlyHurtWhenOpen(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'ronin', 0, -1.7);
  await setRonin(page, { mode: 'stalk', cooldown: 99 });
  await slashRonin(page);
  const guarded = await ronin(page);
  check('fora da abertura o corte é bloqueado', guarded?.hp === 3, { hp: guarded?.hp });

  await page.waitForTimeout(350); // slash cooldown
  await setRonin(page, { mode: 'recover', timer: 2, timerMax: 2 });
  await slashRonin(page);
  const hit = await ronin(page);
  check('depois do golpe pesado o corte acerta e ele dá o dash', hit?.hp === 2 && hit?.mode === 'dash', hit);

  // the dash and the volley run in world time: keep moving until the arrows are out
  const arrowsBefore = await page.evaluate(() => (window as any).__MOVESTOP__.game.bullets.filter((b: any) => b.alive && b.owner === 'enemy').length);
  await page.keyboard.down('KeyS');
  await page.waitForFunction(
    () => {
      const g = (window as any).__MOVESTOP__.game;
      const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
      return e && e.ronin.mode === 'stalk';
    },
    null,
    { timeout: 5000 },
  );
  await page.keyboard.up('KeyS');
  const shots = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    return g.bullets.filter((b: any) => b.alive && b.owner === 'enemy').length;
  });
  check('após o dash ele atira a rajada de flechas', shots - arrowsBefore >= 1, { flechasNoAr: shots - arrowsBefore });
}

async function roninPhaseTwo(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'ronin', 0, -1.7);
  await setRonin(page, { mode: 'recover', timer: 2, timerMax: 2 }, 1);
  await slashRonin(page);
  const r = await ronin(page);
  check('o último acerto da fase 1 abre a fase 2 com 3 acertos', r?.phase === 2 && r?.hp === 3, r);
  const bar = await page.evaluate(() => (window as any).__MOVESTOP__.game.bossBar());
  check('barra mostra a fase 2', bar.hp === 3 && bar.name.includes('II'), bar);
}

async function roninCreepsOnlyInPhaseTwo(page: Page): Promise<void> {
  for (const phase of [1, 2] as const) {
    await resetArena(page, true);
    await spawnNear(page, 'ronin', 0, -7);
    await setRonin(page, { phase, mode: 'stalk', cooldown: 99 });
    await page.waitForFunction(() => (window as any).__MOVESTOP__.game.timeScale === 0, null, { timeout: 3000 });
    const a = await ronin(page);
    await page.waitForTimeout(1000);
    const b = await ronin(page);
    const moved = dist(a, b);
    if (phase === 1) check('fase 1: parado com o tempo parado', moved < 0.02, { metros: moved });
    else check('fase 2: avança devagar com o tempo parado', moved > 0.4 && moved < 1.5, { metros: moved });
  }
}

async function roninHeavyCut(page: Page): Promise<void> {
  await resetArena(page, true);
  await spawnNear(page, 'ronin', 0, -2);
  await setRonin(page, { mode: 'stalk', cooldown: 0, phase: 1 });
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(150);
  await page.keyboard.up('KeyA');
  await page.waitForFunction(
    () => {
      const g = (window as any).__MOVESTOP__.game;
      const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
      return e && e.ronin.mode === 'windup';
    },
    null,
    { timeout: 4000 },
  );
  const marked = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
    return { attack: e.ronin.attack, area: e.ronin.marks.heavy.visible };
  });
  check('o golpe pesado marca a área no chão', marked.attack === 'heavy' && marked.area, marked);
  await page.keyboard.down('KeyD');
  await page.waitForFunction(
    () => {
      const g = (window as any).__MOVESTOP__.game;
      const e = g.enemies.find((n: any) => n.alive && n.type === 'ronin');
      return e && e.ronin.mode === 'recover';
    },
    null,
    { timeout: 5000 },
  );
  await page.keyboard.up('KeyD');
  check('depois do golpe pesado ele fica vulnerável', true, { modo: 'recover' });
}

async function finalBossInSandbox(page: Page): Promise<void> {
  await resetArena(page, true);
  await page.keyboard.press('KeyB');
  const spawned = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    return { alive: Boolean(g.boss?.alive), bar: g.bossBar() };
  });
  check('B spawns Clockmaker', spawned.alive && spawned.bar.name === 'O Relojoeiro', spawned);
  const killed = await page.evaluate(() => {
    const g = (window as any).__MOVESTOP__.game;
    // Stage one hit left in the final opening; a guarded Clockmaker cannot take damage.
    g.boss.phase = 3;
    g.boss.hp = 1;
    g.boss.recovery = 1;
    g.damageBoss();
    return { state: g.state, bossAlive: g.boss.alive };
  });
  check('defeating Clockmaker does not end the sandbox', killed.state === 'playing' && !killed.bossAlive, killed);
  await page.evaluate(() => (window as any).__MOVESTOP__.game.sandboxClear());
  const cleared = await page.evaluate(() => (window as any).__MOVESTOP__.game.boss);
  check('clearing the arena removes Clockmaker', cleared === null, {});
}

/** The special's charge carries into the next level, a share per difficulty (70% on Hard). */
async function focusCarriesOver(page: Page): Promise<void> {
  const result = await page.evaluate(async () => {
    const m = (window as any).__MOVESTOP__;
    const g = m.game;
    m.save.difficulty = 'hard';
    m.applyLoadout();
    const playing = () =>
      new Promise<void>((resolve) => {
        const tick = () => (g.state === 'briefing' || g.state === 'playing' ? resolve() : requestAnimationFrame(tick));
        tick();
      });
    m.startLevel(0);
    await playing();
    g.beginPlay();
    await new Promise((r) => requestAnimationFrame(r));
    g.focus = 80;
    g.completeLevel();
    m.startLevel(1);
    await playing();
    const next = g.focus;
    // a restart of that level starts from the same carried charge
    g.focus = 5;
    g.restartLevel();
    await playing();
    return { next, restart: g.focus };
  });
  check('o especial passa de fase: 80 no Difícil viram 56 na próxima', result.next === 56 && result.restart === 56, result);
}

// ---------------------------------------------------------------- runner

async function sandboxLoaded(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as any).__MOVESTOP__.game.isSandbox(), null, { timeout: 15000 });
  // the scenarios are tuned on Hard; the default difficulty is Normal
  await page.evaluate(() => {
    const m = (window as any).__MOVESTOP__;
    m.save.difficulty = 'hard';
    m.applyLoadout();
  });
}

await runE2E({
  path: '?sandbox',
  scenarios: [
    sandboxLoaded,
    statueClock,
    bulletsVsStone,
    statueGrab,
    ninjaCloak,
    ninjaStrike,
    ninjaParry,
    navigationAroundCover,
    actionsMoveTime,
    deflectNeedsTiming,
    slashCutsBullets,
    dodgeOnlyOnImpossible,
    roninParriesBullets,
    roninShurikenFan,
    roninComboOnImpossible,
    barrelHurtsRonin,
    iaiHurtsRonin,
    roninDashIsARun,
    roninDashCanBeSidestepped,
    roninCutsUpClose,
    roninSkyArrows,
    parryAnimations,
    roninOnlyHurtWhenOpen,
    roninPhaseTwo,
    roninCreepsOnlyInPhaseTwo,
    roninHeavyCut,
    finalBossInSandbox,
    focusCarriesOver,
  ].map(scenario),
});
