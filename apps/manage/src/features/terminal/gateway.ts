import { ApiError } from '../../auth';
import type { Env } from '../../auth';

export function gatewayConfig(env: Env) {
  const secret = env.MANAGE_TERMINAL_GATEWAY_SECRET;
  const clientId = env.MANAGE_TERMINAL_ACCESS_CLIENT_ID;
  const clientSecret = env.MANAGE_TERMINAL_ACCESS_CLIENT_SECRET;
  if (!env.MANAGE_TERMINAL_GATEWAY_URL || !secret || secret.length < 32)
    throw new ApiError(503, 'TERMINAL_GATEWAY_NOT_CONFIGURED', 'Gateway SSH não configurado');
  if (!clientId || !clientSecret || [secret, clientId, clientSecret].some(value => /[^\x21-\x7e]/.test(value)))
    throw new ApiError(503, 'TERMINAL_ACCESS', 'Credenciais do gateway inválidas ou ausentes');
  let origin: URL;
  try { origin = new URL(env.MANAGE_TERMINAL_GATEWAY_URL); }
  catch { throw new ApiError(503, 'TERMINAL_GATEWAY', 'URL do gateway inválida'); }
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash ||
      origin.pathname !== '/' || origin.port)
    throw new ApiError(503, 'TERMINAL_GATEWAY', 'URL do gateway deve ser uma origem HTTPS');
  return { origin, secret, headers: {
    'X-Terminal-Gateway-Secret': secret,
    'CF-Access-Client-Id': clientId,
    'CF-Access-Client-Secret': clientSecret,
  } };
}

/** Bound actual bytes, not only Content-Length or UTF-16 string length. */
export async function boundedText(message: Request | Response, limit: number, status: number, code: string): Promise<string> {
  const error = () => new ApiError(status, code, 'Corpo excede limite');
  if (Number(message.headers.get('Content-Length') || 0) > limit) {
    await message.body?.cancel().catch(() => {});
    throw error();
  }
  if (!message.body) return '';
  const reader = message.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let output = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return output + decoder.decode();
      size += value.byteLength;
      if (size > limit) throw error();
      output += decoder.decode(value, { stream: true });
    }
  } catch (cause) {
    await reader.cancel().catch(() => {});
    if (cause instanceof ApiError) throw cause;
    throw new ApiError(status === 413 ? 400 : status, code, 'Corpo inválido');
  } finally { reader.releaseLock(); }
}

/** Never follow redirects carrying service credentials, even during WebSocket upgrades. */
export async function gatewayFetch(config: ReturnType<typeof gatewayConfig>, path: '/ws' | '/files' | '/health', options: RequestInit = {}) {
  const headers = new Headers();
  const input = new Headers(options.headers);
  for (const name of ['Content-Type', 'Upgrade', 'X-Terminal-Ticket']) {
    const value = input.get(name);
    if (value) headers.set(name, value);
  }
  for (const [name, value] of Object.entries(config.headers)) headers.set(name, value);
  try {
    const response = await fetch(new URL(path, config.origin), { ...options, headers, redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      throw new ApiError(502, 'TERMINAL_GATEWAY_REDIRECT', 'Gateway redirecionou a requisição');
    }
    return response;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, 'TERMINAL_GATEWAY_UNREACHABLE', 'Gateway SSH indisponível');
  }
}
