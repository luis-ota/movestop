import { describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('production server bundle', () => {
  it('enforces production origin policy without starting a server', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'movestop-bundle-'));
    try {
      // Keep this command identical to the server bundle command in the Dockerfile.
      const dockerfile = await readFile('Dockerfile', 'utf8');
      expect(dockerfile).toContain(`RUN bun build server/index.ts --target=bun --define 'process.env.NODE_ENV="production"' --outdir=/tmp/server-check`);
      const build = Bun.spawnSync(['bun', 'build', 'server/index.ts', '--target=bun', '--define', 'process.env.NODE_ENV="production"', `--outdir=${directory}`], {
        env: { PATH: process.env.PATH, HOME: directory, TMPDIR: directory, NODE_ENV: 'development' },
        stdout: 'pipe', stderr: 'pipe',
      });
      expect(build.exitCode, build.stderr.toString()).toBe(0);
      const bundle = await readFile(join(directory, 'index.js'), 'utf8');
      // Evaluate the real bundled configuration and policy, but omit the boot
      // section so this regression test never creates a listening socket.
      const boot = bundle.indexOf('if (parsedOrigins.invalid > 0) {');
      expect(boot).toBeGreaterThan(0);
      const probe = join(directory, 'policy.mjs');
      await writeFile(probe, `${bundle.slice(0, boot)}\nexport { IS_PRODUCTION, ORIGIN_POLICY, isOriginAllowed };\n`);
      const previous = process.env.ALLOWED_ORIGINS;
      const previousPayments = process.env.PAYMENTS_ENABLED;
      const previousMode = process.env.NODE_ENV;
      process.env.ALLOWED_ORIGINS = 'https://allowed.example';
      process.env.PAYMENTS_ENABLED = '0';
      process.env.NODE_ENV = 'development';
      try {
        const { IS_PRODUCTION, ORIGIN_POLICY, isOriginAllowed } = await import(probe);
        const request = new Request('https://server.example/ws');
        expect(IS_PRODUCTION).toBe(true);
        expect(isOriginAllowed('https://allowed.example', request, ORIGIN_POLICY)).toBe(true);
        for (const origin of [null, '', 'http://localhost:5173', 'https://untrusted.example']) {
          expect(isOriginAllowed(origin, request, ORIGIN_POLICY)).toBe(false);
        }
        const development = { ...ORIGIN_POLICY, production: false };
        expect(isOriginAllowed(null, request, development)).toBe(true);
        expect(isOriginAllowed('http://localhost:5173', request, development)).toBe(true);
        expect(isOriginAllowed('https://untrusted.example', request, development)).toBe(false);
      } finally {
        if (previous === undefined) delete process.env.ALLOWED_ORIGINS;
        else process.env.ALLOWED_ORIGINS = previous;
        if (previousPayments === undefined) delete process.env.PAYMENTS_ENABLED;
        else process.env.PAYMENTS_ENABLED = previousPayments;
        if (previousMode === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousMode;
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
