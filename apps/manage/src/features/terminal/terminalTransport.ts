export const toolbarKeys = [
  ['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl+C', '\x03'], ['Ctrl+D', '\x04'],
  ['←', '\x1b[D'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['→', '\x1b[C'],
  ['Home', '\x1bOH'], ['End', '\x1bOF'], ['PgUp', '\x1b[5~'], ['PgDn', '\x1b[6~'],
  ['⌫', '\x7f'], ['Ctrl+R', '\x12'], ['Ctrl+Space', '\x00'],
] as const;

export function encodeCtrl(data: string): string {
  if (data === ' ') return '\x00';
  if (data === '?') return '\x7f';
  const key = /^[\x40-\x5f\x61-\x7a]$/.test(data) ? data.toUpperCase().charCodeAt(0) : 0;
  return key >= 64 && key <= 95 ? String.fromCharCode(key - 64) : data;
}

/** Xterm modifier parameter: Alt=3, Ctrl=5, Ctrl+Alt=7. Plain text pastes
 * and already-encoded sequences are not modified. */
export function encodeModifiedInput(data: string, ctrl: boolean, alt: boolean): string {
  if (!data || (!ctrl && !alt)) return data;
  const modifier = 1 + (alt ? 2 : 0) + (ctrl ? 4 : 0);
  const escapeBody = data.startsWith('\x1b') ? data.slice(1) : '';
  const cursor = /^(?:\[|O)([ABCDHF])$/.exec(escapeBody);
  if (cursor) return `\x1b[1;${modifier}${cursor[1]}`;
  const page = /^\[([56])~$/.exec(escapeBody);
  if (page) return `\x1b[${page[1]};${modifier}~`;
  if (data === '\x7f' || data === '\b') {
    if (ctrl) return `\x1b[127;${modifier}u`;
    return '\x1b\x7f';
  }
  // Do not corrupt multi-character paste, Unicode or a completed escape sequence.
  if (data.length !== 1 || data.charCodeAt(0) > 127 || data === '\x1b') return data;
  const input = ctrl ? encodeCtrl(data) : data;
  return alt ? '\x1b' + input : input;
}

export type ClientFrame = { type: 'stdin'; data: string } | { type: 'resize'; cols: number; rows: number };
type Socket = Pick<WebSocket, 'readyState' | 'bufferedAmount' | 'send'>;
export function sendFrame(socket: Socket | null, connected: boolean, frame: ClientFrame): string | null {
  if (socket?.readyState !== 1 || (frame.type === 'stdin' && !connected))
    return frame.type === 'stdin' ? 'Entrada não enviada: sessão indisponível.' : null;
  const encoder = new TextEncoder();
  if (frame.type === 'stdin' && encoder.encode(frame.data).byteLength > 8192)
    return 'Entrada não enviada: limite de 8192 bytes por mensagem.';
  if (frame.type === 'resize' && (!Number.isInteger(frame.cols) || !Number.isInteger(frame.rows) || frame.cols < 20 || frame.cols > 500 || frame.rows < 5 || frame.rows > 200))
    return null;
  const payload = JSON.stringify(frame);
  const size = encoder.encode(payload).byteLength;
  if (size > 8448 || socket.bufferedAmount + size > 65536)
    return 'Mensagem não enviada: limite de transporte ou conexão congestionada.';
  try { socket.send(payload); } catch { return 'Falha no envio. Nenhuma entrada será reenviada automaticamente.'; }
  return null;
}
