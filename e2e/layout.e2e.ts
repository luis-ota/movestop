/**
 * HUD layout (#9): no HUD element covers another, and none spills off the
 * screen, on desktop and on phones held sideways.
 *
 *   bun e2e/layout.e2e.ts        (SHOT_DIR=... also saves a screenshot per case)
 */
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { runE2E, type E2EContext } from './harness';

/** Things that must never overlap. The aim pad is a large invisible touch zone, so it is left out. */
const HUD_PARTS = [
  '.ammo-card',
  '.abilities',
  '.focus-meter',
  '.hud-objective',
  '.hud-right',
  '.boss-bar',
  '.time-meter',
  '.radar',
  '.hud-hints',
  '.touch-stick',
  '.touch-btn',
];

interface Case {
  name: string;
  options: BrowserContextOptions;
}

const phone = (width: number, height: number): BrowserContextOptions => ({
  viewport: { width, height },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
});

const CASES: Case[] = [
  { name: 'desktop 1280×720', options: { viewport: { width: 1280, height: 720 } } },
  { name: 'desktop 1366×768', options: { viewport: { width: 1366, height: 768 } } },
  { name: 'notebook 1024×640', options: { viewport: { width: 1024, height: 640 } } },
  { name: 'desktop full HD 1920×1080', options: { viewport: { width: 1920, height: 1080 } } },
  // short and narrow windows: main reflows the HUD for heights up to 440 px and widths up to 440/680 px
  { name: 'desktop baixo 960×440', options: { viewport: { width: 960, height: 440 } } },
  { name: 'desktop baixo 800×420', options: { viewport: { width: 800, height: 420 } } },
  { name: 'janela estreita 420×800', options: { viewport: { width: 420, height: 800 } } },
  { name: 'celular 740×360', options: phone(740, 360) },
  { name: 'celular 844×390', options: phone(844, 390) },
  { name: 'celular 915×412', options: phone(915, 412) },
];

/** Level 7 shows the boss bar (the Ronin); level 1 shows the wave objective. */
const LEVELS_TO_CHECK = [0, 6];

interface Box {
  sel: string;
  i: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

async function hudBoxes(page: Page): Promise<Box[]> {
  return page.evaluate((parts) => {
    const out: Box[] = [];
    for (const sel of parts) {
      document.querySelectorAll<HTMLElement>(`.hud-screen.active ${sel}, .touch-ui ${sel}`).forEach((el, i) => {
        if (el.closest('[hidden]')) return;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return;
        out.push({ sel, i, x: r.x, y: r.y, w: r.width, h: r.height });
      });
    }
    return out;
  }, HUD_PARTS) as Promise<Box[]>;
}

function overlaps(a: Box, b: Box, slack = 2): boolean {
  return a.x + a.w - slack > b.x && b.x + b.w - slack > a.x && a.y + a.h - slack > b.y && b.y + b.h - slack > a.y;
}

async function openLevel(page: Page, index: number): Promise<void> {
  await page.evaluate((n) => (window as any).__MOVESTOP__.startLevel(n), index);
  await page.waitForFunction(() => (window as any).__MOVESTOP__.game.state === 'briefing', null, { timeout: 15000 });
  await page.evaluate(() => {
    const m = (window as any).__MOVESTOP__;
    m.game.beginPlay();
    m.ui.showHUD();
  });
  await page.waitForFunction(() => (window as any).__MOVESTOP__.game.state === 'playing', null, { timeout: 15000 });
  await page.waitForTimeout(500); // HUD transitions
}

async function checkCase(browser: Browser, base: string, c: Case, check: E2EContext['check']): Promise<void> {
  const context = await browser.newContext(c.options);
  const page = await context.newPage();
  try {
    await page.goto(base, { waitUntil: 'load', timeout: 120_000 });
    await page.waitForFunction(() => (window as any).__MOVESTOP__?.game, null, { timeout: 120_000 });
    // every level open: the layout check needs the late levels too
    await page.evaluate(() => {
      const m = (window as any).__MOVESTOP__;
      m.save.unlocked = m.LEVELS.length;
    });
    await page.locator('[data-action="desktop-ok"]').click({ timeout: 1500 }).catch(() => {});
    const vw = c.options.viewport!.width;
    const vh = c.options.viewport!.height;
    for (const index of LEVELS_TO_CHECK) {
      await openLevel(page, index);
      const boxes = await hudBoxes(page);
      const clash: string[] = [];
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          // a card and its own children are not a clash
          if (overlaps(a, b)) clash.push(`${a.sel}#${a.i} × ${b.sel}#${b.i}`);
        }
      }
      const outside = boxes
        .filter((b) => b.x < -1 || b.y < -1 || b.x + b.w > vw + 1 || b.y + b.h > vh + 1)
        .map((b) => `${b.sel}#${b.i}`);
      check(`${c.name}, fase ${index + 1}: nada do HUD se sobrepõe`, clash.length === 0, { clash });
      check(`${c.name}, fase ${index + 1}: nada do HUD sai da tela`, outside.length === 0, { outside });
      if (process.env.SHOT_DIR) {
        await page.screenshot({ path: `${process.env.SHOT_DIR}/layout-${vw}x${vh}-f${index + 1}.png` });
      }
    }
  } finally {
    await context.close();
  }
}

async function layoutEverywhere({ page, base, check }: E2EContext): Promise<void> {
  const browser = page.context().browser()!;
  for (const c of CASES) await checkCase(browser, base, c, check);
}

/** The app is installable, so a phone can open it from the Home Screen without the browser bar. */
async function installable({ page, check }: E2EContext): Promise<void> {
  const result = await page.evaluate(async () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return { linked: false };
    const manifest = await (await fetch(link.href)).json();
    const icons = await Promise.all(
      (manifest.icons as { src: string; sizes: string }[]).map(async (icon) => {
        const res = await fetch(new URL(icon.src, link.href));
        return { sizes: icon.sizes, ok: res.ok };
      }),
    );
    return { linked: true, display: manifest.display, orientation: manifest.orientation, icons };
  });
  const sizes = (result.icons ?? []).filter((i) => i.ok).map((i) => i.sizes);
  check(
    'manifest de app: tela cheia em paisagem, com ícones 192 e 512',
    result.linked && result.display === 'fullscreen' && result.orientation === 'landscape' && sizes.includes('192x192') && sizes.includes('512x512'),
    result,
  );
}

await runE2E({ path: '', scenarios: [installable, layoutEverywhere] });
