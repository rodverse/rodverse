// Exercise the real TypeScript Worker modules using Node 24, without a Worker runtime
// or npm dependencies. The resolver mirrors bundler-style extensionless TS imports.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL);
    if (existsSync(fileURLToPath(url))) return next(url.href, context);
  }
  return next(specifier, context);
}});
const { gatewayConfig, gatewayFetch, boundedText } = await import('../src/features/terminal/gateway.ts');
const { terminalPreflightRoute } = await import('../src/features/terminal/preflight.ts');
const { terminalTicketRoute, terminalWebsocketRoute } = await import('../src/features/terminal/ticket.ts');
const { terminalFilesRoute } = await import('../src/features/terminal/files.ts');
const origin = 'https://manage.example.test';
const env = {
  MANAGE_TERMINAL_GATEWAY_URL: 'https://terminal.example.test',
  MANAGE_TERMINAL_GATEWAY_SECRET: 'a'.repeat(64),
  MANAGE_TERMINAL_ACCESS_CLIENT_ID: 'mock-id',
  MANAGE_TERMINAL_ACCESS_CLIENT_SECRET: 'mock-secret',
  MANAGE_TERMINAL_VMS: JSON.stringify([{ id: 'kvm4', label: 'VM', host: 'localhost', port: 22, username: 'rod', hostKeySha256: 'SHA256:' + 'A'.repeat(43) }]),
};
const identity = { email: 'rod@example.test', jwt: 'unused' };
const post = (path, body) => new Request(origin + '/api/terminal/' + path, {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const ws = ticket => new Request(origin + '/api/terminal/ws?ticket=' + encodeURIComponent(ticket), {
  headers: { Origin: origin, Upgrade: 'websocket' },
});
const issue = async () => (await (await terminalTicketRoute(post('ticket', { targetId: 'kvm4' }), env, identity)).json()).ticket;
const fails = (status, code) => error => error.status === status && (!code || error.code === code);
const mockFetch = (t, fn) => t.mock.method(globalThis, 'fetch', fn);

test('all routes fail closed on partial credentials', async () => {
  const incomplete = { ...env, MANAGE_TERMINAL_ACCESS_CLIENT_SECRET: undefined };
  assert.equal((await terminalPreflightRoute(post('preflight', { targetId: 'kvm4' }), incomplete, identity)).status, 503);
  await assert.rejects(terminalTicketRoute(post('ticket', { targetId: 'kvm4' }), incomplete, identity), fails(503));
  await assert.rejects(terminalFilesRoute(post('files', { operation: 'read', targetId: 'kvm4', path: '/tmp/a' }), incomplete, identity), fails(503));
  await assert.rejects(terminalWebsocketRoute(ws(await issue()), incomplete, identity), fails(503));
});
test('rejects unsafe gateway URLs and malformed headers', () => {
  for (const url of ['http://terminal.example.test', 'https://user@terminal.example.test', 'https://terminal.example.test/path', 'https://terminal.example.test?q=1', 'https://terminal.example.test:8443', 'invalid']) {
    assert.throws(() => gatewayConfig({ ...env, MANAGE_TERMINAL_GATEWAY_URL: url }), fails(503));
  }
  assert.throws(() => gatewayConfig({ ...env, MANAGE_TERMINAL_ACCESS_CLIENT_SECRET: 'bad\nheader' }), fails(503));
});
test('preflight returns configured and never reveals credentials', async () => {
  const response = await terminalPreflightRoute(post('preflight', { targetId: 'kvm4' }), env, identity);
  const body = await response.text();
  assert.equal(JSON.parse(body).ready, true);
  assert.ok(!body.includes('mock-secret'));
});
test('stream byte limits work without Content-Length', async () => {
  await assert.rejects(boundedText(new Response('éé'), 3, 502, 'LIMIT'), fails(502, 'LIMIT'));
  assert.equal(await boundedText(new Response('éé'), 4, 502, 'LIMIT'), 'éé');
});
test('gateway fetch never follows redirects or forwards cookies', async t => {
  const fn = mockFetch(t, async (url, init) => {
    assert.equal(url.href, 'https://terminal.example.test/files');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.headers.get('CF-Access-Client-Secret'), 'mock-secret');
    assert.equal(init.headers.get('Cookie'), null);
    assert.equal(init.headers.get('Authorization'), null);
    return new Response(null, { status: 302, headers: { Location: 'https://other.example.test' } });
  });
  await assert.rejects(gatewayFetch(gatewayConfig(env), '/files', { headers: { Cookie: 'browser-cookie', Authorization: 'browser-auth' } }), fails(502, 'TERMINAL_GATEWAY_REDIRECT'));
  assert.equal(fn.mock.callCount(), 1);
});
test('session ticket verifies against the authenticated user and preserves upgrade response', async t => {
  const ticket = await issue();
  const upgrade = { status: 101, webSocket: {} };
  const fn = mockFetch(t, async (url, init) => {
    assert.equal(url.href, 'https://terminal.example.test/ws');
    assert.equal(init.headers.get('X-Terminal-Ticket'), ticket);
    assert.equal(init.headers.get('Upgrade'), 'websocket');
    return upgrade;
  });
  await assert.rejects(terminalWebsocketRoute(ws(ticket), env, { ...identity, email: 'other@example.test' }), fails(403));
  await assert.rejects(terminalWebsocketRoute(ws(ticket.split('.')[0] + '.invalid'), env, identity), fails(403));
  assert.equal(fn.mock.callCount(), 0);
  assert.equal(await terminalWebsocketRoute(ws(ticket), env, identity), upgrade);
});
test('expired signed ticket rejected before gateway connection', async t => {
  const payload = Buffer.from(JSON.stringify({ v: 1, aud: 'rod-manage-terminal', sub: identity.email, targetId: 'kvm4', exp: 1, jti: crypto.randomUUID() })).toString('base64url');
  const sig = createHmac('sha256', env.MANAGE_TERMINAL_GATEWAY_SECRET).update(payload).digest('base64url');
  const fn = mockFetch(t, async () => { throw new Error('unexpected'); });
  await assert.rejects(terminalWebsocketRoute(ws(payload + '.' + sig), env, identity), fails(403));
  assert.equal(fn.mock.callCount(), 0);
});
test('failed upgrade never returns upstream login HTML or Set-Cookie', async t => {
  mockFetch(t, async () => new Response('private upstream body', { status: 200, headers: { 'Set-Cookie': 'mock-secret' } }));
  await assert.rejects(terminalWebsocketRoute(ws(await issue()), env, identity), fails(502, 'TERMINAL_UPGRADE_FAILED'));
});
test('file route rejects forged subject and invalid target/path before fetch', async t => {
  const fn = mockFetch(t, async () => { throw new Error('unexpected'); });
  const input = { operation: 'read', targetId: 'kvm4', path: '/tmp/a' };
  for (const value of [{ ...input, subject: 'other@example.test' }, { ...input, path: '/tmp/../a' }, { ...input, targetId: 'unknown' }]) {
    await assert.rejects(terminalFilesRoute(post('files', value), env, identity));
  }
  assert.equal(fn.mock.callCount(), 0);
});
test('file route sends identity from authenticated request and projects response', async t => {
  mockFetch(t, async (url, init) => {
    assert.equal(url.href, 'https://terminal.example.test/files');
    assert.equal(JSON.parse(init.body).subject, identity.email);
    return Response.json({ entries: [{ name: 'a', kind: 'file', private: 'mock-secret' }], internal: 'mock-secret' });
  });
  const response = await terminalFilesRoute(post('files', { operation: 'list', targetId: 'kvm4', path: '/tmp' }), env, identity);
  assert.deepEqual(await response.json(), { entries: [{ name: 'a', kind: 'file' }] });
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});
test('file route rejects dangerous entries and preserves conflict status', async t => {
  const fn = mockFetch(t, async () => Response.json({ entries: [{ name: '../escape', kind: 'file' }] }));
  await assert.rejects(terminalFilesRoute(post('files', { operation: 'list', targetId: 'kvm4', path: '/tmp' }), env, identity), fails(502));
  fn.mock.mockImplementation(async () => new Response('private details', { status: 409 }));
  await assert.rejects(terminalFilesRoute(post('files', { operation: 'write', targetId: 'kvm4', path: '/tmp/a', content: 'x', version: 'a'.repeat(64) }), env, identity), fails(409));
});
