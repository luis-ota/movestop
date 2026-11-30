import { readFile, writeFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';

// Evaluate the image's actual bundle only up to the boot boundary; never start a server.
const bundle = await readFile('/app/server/index.js', 'utf8');
const boot = bundle.indexOf('if (parsedOrigins.invalid > 0) {');
assert.ok(boot > 0, 'Server boot boundary must exist');
await writeFile('/tmp/policy.mjs', `${bundle.slice(0, boot)}\nexport { IS_PRODUCTION, ORIGIN_POLICY, isOriginAllowed };\n`);
const { IS_PRODUCTION, ORIGIN_POLICY, isOriginAllowed } = await import('/tmp/policy.mjs');
const request = new Request('https://server.example/ws');
assert.equal(IS_PRODUCTION, true, 'Image must enforce production mode');
assert.equal(isOriginAllowed('https://allowed.example', request, ORIGIN_POLICY), true);
assert.equal(isOriginAllowed('https://server.example', request, ORIGIN_POLICY), true);
for (const origin of [null, '', 'http://localhost:5173', 'https://untrusted.example']) {
  assert.equal(isOriginAllowed(origin, request, ORIGIN_POLICY), false, `Unexpectedly allowed origin: ${origin}`);
}
const clientConfig = JSON.parse(await readFile('/app/stripe-client-enabled.json', 'utf8'));
assert.equal(clientConfig.enabled, false, 'Release image must disable client Stripe payments');
const clients = await Array.fromAsync(new Bun.Glob('assets/*.js').scan({ cwd: '/app/dist', onlyFiles: true }));
assert.ok(clients.length > 0, 'Image must contain a client JavaScript bundle');
for (const path of clients) {
  const client = await readFile(`/app/dist/${path}`, 'utf8');
  assert.match(client, /__MOVESTOP_STRIPE_ENABLED__\s*=\s*(?:!1|false)/, 'Client bundle must gate Stripe off');
}
console.log(`Production image origin policy passed; server bundle SHA-256: ${new Bun.CryptoHasher('sha256').update(bundle).digest('hex')}; client Stripe disabled`);
