import { timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import { posix } from 'node:path';
import { TextDecoder } from 'node:util';

const MAX_FILE = 1024 * 1024;
const MAX_BODY = 2 * MAX_FILE;
const MAX_LIST = 1000;
const MAX_LIST_BYTES = 256 * 1024;
const fail = (status) => Object.assign(new Error('File operation rejected'), { status });
const call = (sftp, method, ...args) => new Promise((resolve, reject) => {
  sftp[method](...args, (error, result) => {
    // SSH_FX_EOF is normal termination of a directory enumeration.
    if (method === 'readdir' && error?.code === 1) return resolve(false);
    if (error) return reject(Object.assign(error, { sftpMethod: method }));
    resolve(result);
  });
});
const reply = (res, status, value) => {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(value));
};
export function validPath(path) {
  return typeof path === 'string' && path.startsWith('/') && path.length <= 2048 &&
    !/[\x00-\x1f]/.test(path) && !path.split('/').some(part => part === '.' || part === '..');
}
export function authorized(value, secret) {
  const a = Buffer.from(typeof value === 'string' ? value : '');
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw fail(413);
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw fail(400); }
}
export async function listFiles(sftp, path) {
  const handle = await call(sftp, 'opendir', path);
  const entries = [];
  let seen = 0;
  try {
    for (;;) {
      const batch = await call(sftp, 'readdir', handle);
      if (batch === false || !batch?.length) break;
      seen += batch.length;
      if (seen > MAX_LIST) throw fail(413);
      for (const { filename: name, attrs } of batch) {
        if (name === '.' || name === '..') continue;
        if (typeof name !== 'string' || name.length > 255 || name.includes('/') || /[\x00-\x1f]/.test(name)) continue;
        if (attrs.isDirectory()) entries.push({ name, kind: 'directory' });
        else if (attrs.isFile()) entries.push({ name, kind: 'file' });
      }
    }
  } finally { await call(sftp, 'close', handle); }
  if (Buffer.byteLength(JSON.stringify({ entries })) > MAX_LIST_BYTES) throw fail(413);
  return { entries };
}
export async function readText(sftp, path) {
  const attrs = await call(sftp, 'lstat', path);
  if (!attrs.isFile()) throw fail(400);
  if (!Number.isSafeInteger(attrs.size) || attrs.size < 0 || attrs.size > MAX_FILE) throw fail(413);
  const handle = await call(sftp, 'open', path, 'r');
  const chunks = [];
  let offset = 0;
  try {
    const opened = await call(sftp, 'fstat', handle);
    if (!opened.isFile() || opened.size > MAX_FILE) throw fail(413);
    while (offset <= MAX_FILE) {
      const buffer = Buffer.alloc(Math.min(32768, MAX_FILE + 1 - offset));
      const count = await new Promise((resolve, reject) => {
        sftp.read(handle, buffer, 0, buffer.length, offset, (error, bytesRead) => error ? reject(error) : resolve(bytesRead));
      });
      if (!count) break;
      chunks.push(buffer.subarray(0, count));
      offset += count;
    }
    if (offset > MAX_FILE) throw fail(413);
  } finally { await call(sftp, 'close', handle); }
  const bytes = Buffer.concat(chunks);
  let content;
  try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw fail(415); }
  return { content, version: createHash('sha256').update(bytes).digest('hex') };
}
export async function writeText(sftp, path, content, version) {
  if (typeof content !== 'string' || typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version)) throw fail(400);
  const bytes = Buffer.from(content, 'utf8');
  if (bytes.length > MAX_FILE) throw fail(413);
  const original = await readText(sftp, path);
  if (original.version !== version) throw fail(409);
  const attrs = await call(sftp, 'lstat', path);
  if (!attrs.isFile()) throw fail(400);
  const temp = posix.join(posix.dirname(path), '.rod-' + randomBytes(16).toString('hex'));
  let created = false;
  try {
    const handle = await call(sftp, 'open', temp, 'wx', { mode: 0o600 });
    created = true;
    try {
      for (let offset = 0; offset < bytes.length; offset += 32768) {
        const length = Math.min(32768, bytes.length - offset);
        await call(sftp, 'write', handle, bytes, offset, length, offset);
      }
      await call(sftp, 'fsetstat', handle, { mode: attrs.mode & 0o777 });
    } finally { await call(sftp, 'close', handle); }
    const latest = await readText(sftp, path);
    if (latest.version !== version) throw fail(409);
    // Require atomic OpenSSH replacement; never fall back to unlink + rename.
    await call(sftp, 'ext_openssh_rename', temp, path);
    created = false;
    return { version: createHash('sha256').update(bytes).digest('hex') };
  } finally {
    if (created) { try { await call(sftp, 'unlink', temp); } catch { /* best-effort cleanup */ } }
  }
}

export function createFilesHandler({ secret, targets, connect }) {
  let active = 0;
  const writes = new Set();
  return async (req, res) => {
    if (!authorized(req.headers['x-terminal-gateway-secret'], secret)) return reply(res, 403, { message: 'Forbidden' });
    if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') return reply(res, 415, { message: 'Expected JSON' });
    if (Number(req.headers['content-length']) > MAX_BODY) return reply(res, 413, { message: 'Request too large' });
    if (active >= 3) return reply(res, 503, { message: 'Gateway busy' });
    active++;
    let ssh;
    let lock;
    let expired = false;
    let stage = 'request';
    const timer = setTimeout(() => { expired = true; ssh?.destroy(); reply(res, 503, { message: 'Timeout' }); req.destroy(); }, 14000);
    try {
      const body = await readBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          !['list', 'read', 'write'].includes(body.operation) || !targets.has(body.targetId) ||
          !validPath(body.path) || typeof body.subject !== 'string' || !body.subject.includes('@'))
        throw fail(400);
      if (body.operation === 'write') {
        if (typeof body.content !== 'string' || typeof body.version !== 'string' || !/^[a-f0-9]{64}$/.test(body.version)) throw fail(400);
        if (Buffer.byteLength(body.content) > MAX_FILE) throw fail(413);
        const key = JSON.stringify([body.targetId, posix.normalize(body.path)]);
        if (writes.has(key)) throw fail(423);
        writes.add(key);
        lock = key;
      } else if ('content' in body || 'version' in body) throw fail(400);
      if (expired) return;
      stage = 'ssh-connect';
      ssh = connect(targets.get(body.targetId));
      const sftp = await new Promise((resolve, reject) => {
        ssh.once('error', reject);
        ssh.once('close', () => reject(fail(503)));
        ssh.once('ready', () => {
          stage = 'sftp-subsystem';
          ssh.sftp((error, client) => error ? reject(error) : resolve(client));
        });
      });
      stage = body.operation;
      const result = body.operation === 'list' ? await listFiles(sftp, body.path) : body.operation === 'read' ? await readText(sftp, body.path) : await writeText(sftp, body.path, body.content, body.version);
      reply(res, 200, result);
    } catch (error) {
      const status = error.status || (error.code === 2 ? 404 : error.code === 3 ? 403 : 503);
      if (status >= 500) console.warn(JSON.stringify({ event: 'sftp.failure', stage, method: error.sftpMethod, code: typeof error.code === 'number' ? error.code : undefined, errorType: error instanceof TypeError ? 'TypeError' : 'Error', status }));
      reply(res, status, { message: 'Remote file operation failed' });
    } finally { clearTimeout(timer); ssh?.destroy(); if (lock) writes.delete(lock); active--; }
  };
}
