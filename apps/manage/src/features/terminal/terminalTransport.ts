export const toolbarKeys = [
  ['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl+C', '\x03'], ['Ctrl+D', '\x04'],
  ['←', '\x1b[D'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['→', '\x1b[C'],
  ['Home', '\x1b[H'], ['End', '\x1b[F'], ['PgUp', '\x1b[5~'], ['PgDn', '\x1b[6~'],
] as const;

export function encodeCtrl(data: string): string {
  const key = /^[\x40-\x5f\x61-\x7a]$/.test(data) ? data.toUpperCase().charCodeAt(0) : 0;
  return key >= 64 && key <= 95 ? String.fromCharCode(key - 64) : data;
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
