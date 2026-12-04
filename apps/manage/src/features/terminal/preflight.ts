import { ApiError, json, requireOrigin } from '../../auth';
import type { Env, Identity } from '../../auth';
import { vmTargets } from './protocol';
import { boundedText, gatewayConfig } from './gateway';

const SESSION_MAX_AGE_SECONDS = 60;
const SESSION_LIMIT = 3;

/**
 * Preflight checks only. Session tickets are issued separately after gateway configuration.
 * This endpoint must never leak SSH addresses, usernames, keys or fingerprints.
 */
export async function terminalPreflightRoute(request: Request, env: Env, identity: Identity): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path !== '/api/terminal/preflight') return null;
  if (request.method !== 'POST') throw new ApiError(405, 'TERMINAL_METHOD', 'Método não permitido');
  requireOrigin(request);
  if (!identity.email) throw new ApiError(403, 'TERMINAL_IDENTITY', 'Identidade não autorizada');
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json')
    throw new ApiError(415, 'TERMINAL_CONTENT_TYPE', 'Use application/json');
  if (Number(request.headers.get('Content-Length') || 0) > 1024)
    throw new ApiError(413, 'TERMINAL_BODY_LIMIT', 'Corpo excede limite');
  const raw = await boundedText(request, 1024, 413, 'TERMINAL_BODY_LIMIT');
  let payload: unknown;
  try { payload = JSON.parse(raw); }
  catch { throw new ApiError(400, 'TERMINAL_BODY', 'JSON inválido'); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    throw new ApiError(400, 'TERMINAL_BODY', 'Corpo inválido');
  const value = payload as Record<string, unknown>;
  if (Object.keys(value).length !== 1 || typeof value.targetId !== 'string')
    throw new ApiError(400, 'TERMINAL_TARGET', 'Informe apenas targetId');
  if (!vmTargets(env).some(vm => vm.id === value.targetId))
    throw new ApiError(404, 'TERMINAL_TARGET', 'VM não autorizada');
  try { gatewayConfig(env); }
  catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return json({
      ready: false, code: error.code,
      message: 'Destino autorizado, mas o gateway SSH não está totalmente configurado.',
      requirements: { maxSessionAgeSeconds: SESSION_MAX_AGE_SECONDS, maxConcurrentSessions: SESSION_LIMIT },
    }, 503);
  }
  return json({
    ready: true,
    message: 'Destino autorizado e gateway configurado. A conexão será validada ao abrir a sessão.',
    requirements: { maxSessionAgeSeconds: SESSION_MAX_AGE_SECONDS, maxConcurrentSessions: SESSION_LIMIT },
  });
}
