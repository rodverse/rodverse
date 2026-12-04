import { ApiError, json, requireOrigin } from '../../auth';
import type { Env, Identity } from '../../auth';
import { vmTargets } from './protocol';
import { boundedText, gatewayConfig, gatewayFetch } from './gateway';

const encoder = new TextEncoder();
function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
async function sign(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(data))));
}
export async function terminalTicketRoute(request: Request, env: Env, identity: Identity): Promise<Response | null> {
  if (new URL(request.url).pathname !== '/api/terminal/ticket') return null;
  if (request.method !== 'POST') throw new ApiError(405, 'TERMINAL_METHOD', 'Método não permitido');
  requireOrigin(request);
  if (!identity.email) throw new ApiError(403, 'TERMINAL_IDENTITY', 'Identidade não autorizada');
  if (request.headers.get('Content-Type')?.split(';')[0]?.trim() !== 'application/json')
    throw new ApiError(415, 'TERMINAL_CONTENT_TYPE', 'Use application/json');
  const config = gatewayConfig(env);
  const body = await boundedText(request, 1024, 413, 'TERMINAL_BODY');
  let value: unknown;
  try { value = JSON.parse(body); } catch { throw new ApiError(400, 'TERMINAL_BODY', 'JSON inválido'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 1 || typeof (value as { targetId?: unknown }).targetId !== 'string')
    throw new ApiError(400, 'TERMINAL_TARGET', 'Informe apenas targetId');
  const targetId = (value as { targetId: string }).targetId;
  if (!vmTargets(env).some(vm => vm.id === targetId)) throw new ApiError(404, 'TERMINAL_TARGET', 'VM não autorizada');
  const payload = base64url(encoder.encode(JSON.stringify({
    v: 1, targetId, sub: identity.email, aud: 'rod-manage-terminal', exp: Math.floor(Date.now() / 1000) + 30,
    jti: crypto.randomUUID(),
  })));
  const signature = await sign(payload, config.secret);
  return json({ ticket: payload + '.' + signature, expiresIn: 30 });
}
export async function terminalWebsocketRoute(request: Request, env: Env, identity: Identity): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== '/api/terminal/ws') return null;
  if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
    throw new ApiError(426, 'TERMINAL_UPGRADE', 'WebSocket necessário');
  const origin = request.headers.get('Origin');
  if (origin !== url.origin) throw new ApiError(403, 'TERMINAL_ORIGIN', 'Origem não autorizada');
  const ticket = url.searchParams.get('ticket');
  if (!ticket || ticket.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(ticket))
    throw new ApiError(400, 'TERMINAL_TICKET', 'Ticket inválido');
  const config = gatewayConfig(env);
  if (!await verifyTicket(ticket, config.secret, identity.email, vmTargets(env).map(vm => vm.id)))
    throw new ApiError(403, 'TERMINAL_TICKET', 'Ticket inválido ou expirado');
  // Preserve the 101 Response and never expose upstream error bodies or cookies.
  const upstream = await gatewayFetch(config, '/ws', {
    headers: { Upgrade: 'websocket', 'X-Terminal-Ticket': ticket },
  });
  if (upstream.status !== 101) {
    await upstream.body?.cancel().catch(() => {});
    throw new ApiError(upstream.status === 403 ? 403 : 502, 'TERMINAL_UPGRADE_FAILED', 'Gateway recusou a conexão');
  }
  return upstream;
}

function decode64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
}
async function verifyTicket(ticket: string, secret: string, subject: string, targets: string[]): Promise<boolean> {
  try {
    const [payload, signature] = ticket.split('.');
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    if (!await crypto.subtle.verify('HMAC', key, decode64(signature), encoder.encode(payload))) return false;
    const claims = JSON.parse(new TextDecoder().decode(decode64(payload)));
    const now = Math.floor(Date.now() / 1000);
    return !!subject && claims.v === 1 && claims.aud === 'rod-manage-terminal' && claims.sub === subject &&
      Number.isInteger(claims.exp) && claims.exp >= now && claims.exp <= now + 30 &&
      typeof claims.jti === 'string' && /^[a-f0-9-]{36}$/i.test(claims.jti) && targets.includes(claims.targetId);
  } catch { return false; }
}
