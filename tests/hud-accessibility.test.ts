import { expect, test } from 'bun:test';

test('HUD binding labels have no competing desktop 0.625rem override', async () => {
  const css = await Bun.file(new URL('../src/styles/hud.css', import.meta.url)).text();
  expect(css).not.toContain('font-size: 0.625rem');
  expect(css).toMatch(/\.hud-screen \.ab-key,[\s\S]*?\.hud-screen \.focus-key,[\s\S]*?font-size: 0\.75rem/);
});
