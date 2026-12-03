import { timingSafeEqual, createHash } from 'node:crypto';
import { TextDecoder } from 'node:util';

const MAX_FILE = 1024 * 1024;
const MAX_BODY = 2 * MAX_FILE;
const MAX_LIST = 1000;
const MAX_LIST_BYTES = 256 * 1024;
const fail = (status) => Object.assign(new Error('File operation rejected'), { status });
const call = (sftp, method, ...args) => new Promise((resolve, reject) => {
  sftp[method](...args, (error, result) => error ? reject(error) : resolve(result));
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
export function createFilesHandler({ secret, targets, connect }) {
  let active = 0;
  return async (req, res) => {
    if (!authorized(req.headers['x-terminal-gateway-secret'], secret)) return reply(res, 403, { message: 'Forbidden' });
    if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') return reply(res, 415, { message: 'Expected JSON' });
    if (Number(req.headers['content-length']) > MAX_BODY) return reply(res, 413, { message: 'Request too large' });
    if (active >= 3) return reply(res, 503, { message: 'Gateway busy' });
    active++;
    let ssh;
    let expired = false;
    const timer = setTimeout(() => { expired = true; ssh?.destroy(); reply(res, 503, { message: 'Timeout' }); req.destroy(); }, 14000);
    try {
      const body = await readBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          !['list', 'read', 'write'].includes(body.operation) || !targets.has(body.targetId) ||
          !validPath(body.path) || typeof body.subject !== 'string' || !body.subject.includes('@'))
        throw fail(400);
      if (body.operation === 'write') throw fail(503);
      if ('content' in body || 'version' in body) throw fail(400);
      if (expired) return;
      ssh = connect(targets.get(body.targetId));
      const sftp = await new Promise((resolve, reject) => {
        ssh.once('error', reject);
        ssh.once('close', () => reject(fail(503)));
        ssh.once('ready', () => ssh.sftp((error, client) => error ? reject(error) : resolve(client)));
      });
      const result = body.operation === 'list' ? await listFiles(sftp, body.path) : await readText(sftp, body.path);
      reply(res, 200, result);
    } catch (error) {
      reply(res, error.status || (error.code === 2 ? 404 : error.code === 3 ? 403 : 503), { message: 'Remote file operation failed' });
    } finally { clearTimeout(timer); ssh?.destroy(); active--; }
  };
}
