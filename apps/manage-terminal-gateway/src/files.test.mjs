import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { validPath, authorized, listFiles, readText, writeText, createFilesHandler } from './files.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const attrs = (size, kind = 'file', mode = 0o640) => ({
  size, mode, isFile: () => kind === 'file', isDirectory: () => kind === 'directory',
});
function fixture({ original = Buffer.from('old'), failWrite = false, failRename = false, conflict = false } = {}) {
  const files = new Map([['/file', { bytes: original, mode: 0o640 }]]);
  const events = [];
  const missing = () => Object.assign(new Error('missing'), { code: 2 });
  const stat = (path, cb) => files.has(path) ? cb(null, attrs(files.get(path).bytes.length, 'file', files.get(path).mode)) : cb(missing());
  const sftp = {
    lstat: stat, fstat: stat,
    open(path, flags, ...args) {
      const cb = args.at(-1);
      if (flags === 'wx') {
        if (files.has(path)) return cb(new Error('exists'));
        files.set(path, { bytes: Buffer.alloc(0), mode: args[0].mode });
        events.push('create');
      }
      if (!files.has(path)) return cb(missing());
      cb(null, path);
    },
    read(path, buffer, offset, length, position, cb) {
      const count = files.get(path).bytes.copy(buffer, offset, position, position + length);
      cb(null, count, buffer, position);
    },
    write(path, buffer, offset, length, position, cb) {
      if (failWrite) return cb(new Error('write failed'));
      const entry = files.get(path);
      entry.bytes = Buffer.concat([entry.bytes, buffer.subarray(offset, offset + length)]);
      if (conflict) files.get('/file').bytes = Buffer.from('external');
      cb(null);
    },
    fsetstat(path, value, cb) { files.get(path).mode = value.mode; cb(null); },
    close(path, cb) { events.push('close'); cb(null); },
    unlink(path, cb) { events.push('unlink'); files.delete(path); cb(null); },
    ext_openssh_rename(from, to, cb) {
      events.push('rename');
      if (failRename) return cb(new Error('unsupported'));
      files.set(to, files.get(from)); files.delete(from); cb(null);
    },
  };
  return { sftp, files, events };
}
test('rejects traversal, relative paths and actual control bytes', () => {
  for (const path of ['relative', '/a/../b', '/a/./b', '/a\0b', '/a\nb', '/' + 'a'.repeat(2048), null]) assert.equal(validPath(path), false);
  assert.equal(validPath('/home/rod/arquivo.txt'), true);
});
test('gateway secret must match exactly', () => {
  assert.equal(authorized('secret', 'secret'), true);
  for (const value of ['secreT', '', undefined, ['secret']]) assert.equal(authorized(value, 'secret'), false);
});
test('reads UTF-8 and hashes original bytes including BOM', async () => {
  const original = Buffer.from('\ufeffolá');
  const { sftp } = fixture({ original });
  assert.deepEqual(await readText(sftp, '/file'), { content: '\ufeffolá', version: hash(original) });
});
test('rejects binary and oversized reads', async () => {
  await assert.rejects(readText(fixture({ original: Buffer.from([255]) }).sftp, '/file'), { status: 415 });
  await assert.rejects(readText(fixture({ original: Buffer.alloc(1048577) }).sftp, '/file'), { status: 413 });
});
test('atomic replacement preserves ordinary mode and writes multiple chunks', async () => {
  const { sftp, files, events } = fixture();
  const content = 'é'.repeat(40000);
  assert.deepEqual(await writeText(sftp, '/file', content, hash('old')), { version: hash(content) });
  assert.equal(files.get('/file').bytes.toString(), content);
  assert.equal(files.get('/file').mode, 0o640);
  assert.equal(files.size, 1);
  assert.equal(events.filter(x => x === 'rename').length, 1);
});
test('stale version does not create a temporary file', async () => {
  const { sftp, files, events } = fixture();
  await assert.rejects(writeText(sftp, '/file', 'new', hash('stale')), { status: 409 });
  assert.equal(files.size, 1);
  assert.ok(!events.includes('create'));
});
test('external modification before rename is preserved', async () => {
  const { sftp, files, events } = fixture({ conflict: true });
  await assert.rejects(writeText(sftp, '/file', 'new', hash('old')), { status: 409 });
  assert.equal(files.get('/file').bytes.toString(), 'external');
  assert.equal(files.size, 1);
  assert.ok(!events.includes('rename'));
});
for (const option of ['failWrite', 'failRename']) test('cleans temporary file on ' + option, async () => {
  const { sftp, files, events } = fixture({ [option]: true });
  await assert.rejects(writeText(sftp, '/file', 'new', hash('old')));
  assert.equal(files.get('/file').bytes.toString(), 'old');
  assert.equal(files.size, 1);
  assert.ok(events.includes('unlink'));
});
test('rejects invalid version and oversized write', async () => {
  const { sftp } = fixture();
  await assert.rejects(writeText(sftp, '/file', 'new', 'bad'), { status: 400 });
  await assert.rejects(writeText(sftp, '/file', 'é'.repeat(524289), hash('old')), { status: 413 });
});
test('directory listing filters special entries and closes handle', async () => {
  let closed = false;
  const batches = [[{ filename: '.', attrs: attrs(0, 'directory') }, { filename: 'a', attrs: attrs(1) }, { filename: 'b', attrs: attrs(0, 'directory') }, { filename: 'link', attrs: attrs(0, 'link') }], false];
  const sftp = { opendir: (_, cb) => cb(null, 'dir'), readdir: (_, cb) => cb(null, batches.shift()), close: (_, cb) => { closed = true; cb(null); } };
  assert.deepEqual(await listFiles(sftp, '/'), { entries: [{ name: 'a', kind: 'file' }, { name: 'b', kind: 'directory' }] });
  assert.equal(closed, true);
});
test('directory limit closes handle on rejection', async () => {
  let closed = false;
  const sftp = { opendir: (_, cb) => cb(null, 'dir'), readdir: (_, cb) => cb(null, Array.from({length:1001}, () => ({filename:'a', attrs:attrs(0)}))), close: (_, cb) => { closed = true; cb(null); } };
  await assert.rejects(listFiles(sftp, '/'), { status: 413 });
  assert.equal(closed, true);
});
function request(body, secret = 'secret') {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.headers = { 'content-type': 'application/json', 'x-terminal-gateway-secret': secret };
  return req;
}
function response() {
  return { status: 0, writableEnded: false, writeHead(status) { this.status = status; }, end(body) { this.body = JSON.parse(body); this.writableEnded = true; } };
}
test('HTTP handler rejects unauthorized and unknown targets before SSH', async () => {
  let connections = 0;
  const handler = createFilesHandler({ secret: 'secret', targets: new Map(), connect() { connections++; } });
  const body = { operation: 'read', targetId: 'unknown', path: '/file', subject: 'test@example.test' };
  const a = response(), b = response();
  await handler(request(body, 'wrong'), a);
  await handler(request(body), b);
  assert.equal(a.status, 403); assert.equal(b.status, 400); assert.equal(connections, 0);
});
test('concurrent same-path writes return 423 and release lock', async () => {
  const { sftp } = fixture();
  let signal;
  const entered = new Promise(resolve => { signal = resolve; });
  let client;
  const handler = createFilesHandler({ secret: 'secret', targets: new Map([['vm', {}]]), connect() {
    client = new EventEmitter();
    client.sftp = cb => cb(null, sftp);
    client.destroy = () => {};
    signal();
    return client;
  } });
  const body = { operation: 'write', targetId: 'vm', path: '/file', subject: 'test@example.test', content: 'new', version: hash('old') };
  const a = response(), b = response();
  const first = handler(request(body), a);
  await entered;
  await handler(request(body), b);
  assert.equal(b.status, 423);
  client.emit('ready');
  await first;
  assert.equal(a.status, 200);
});


test('directory enumeration treats SSH_FX_EOF as success and closes handle', async () => {
  let reads = 0;
  let closed = false;
  const sftp = {
    opendir: (_path, cb) => cb(null, 'handle'),
    readdir: (_handle, cb) => ++reads === 1
      ? cb(null, [{ filename: 'fixture.txt', attrs: attrs(1) }])
      : cb(Object.assign(new Error('EOF'), { code: 1 })),
    close: (_handle, cb) => { closed = true; cb(null); },
  };
  assert.deepEqual(await listFiles(sftp, '/fixture'), { entries: [{ name: 'fixture.txt', kind: 'file' }] });
  assert.equal(closed, true);
});
