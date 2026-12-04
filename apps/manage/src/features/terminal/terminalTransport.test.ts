import { describe, expect, it, vi } from 'vitest';
import { encodeCtrl, sendFrame, toolbarKeys } from './terminalTransport';

describe('terminal control bytes', () => {
  it('encodes every toolbar key', () => {
    expect(toolbarKeys.map(([, value]) => [...new TextEncoder().encode(value)])).toEqual([
      [27], [9], [3], [4], [27,91,68], [27,91,65], [27,91,66], [27,91,67],
      [27,79,72], [27,79,70], [27,91,53,126], [27,91,54,126],
      [127], [18], [0],
    ]);
  });
  it('preserves Unicode and multi-character input', () => {
    expect(encodeCtrl('c')).toBe('\x03');
    expect(encodeCtrl('@')).toBe('\x00');
    expect(encodeCtrl('ß')).toBe('ß');
    expect(encodeCtrl('abc')).toBe('abc');
  });
});
describe('terminal transport', () => {
  const frame = { type: 'stdin', data: 'hello' } as const;
  const socket = () => ({ readyState: 1, bufferedAmount: 0, send: vi.fn() });
  it('rejects disconnected input without sending', () => {
    const s = socket();
    expect(sendFrame(s, false, frame)).toBeTruthy();
    expect(sendFrame(null, true, frame)).toBeTruthy();
    expect(s.send).not.toHaveBeenCalled();
  });
  it('sends exactly once when ready', () => {
    const s = socket();
    expect(sendFrame(s, true, frame)).toBeNull();
    expect(s.send).toHaveBeenCalledExactlyOnceWith(JSON.stringify(frame));
  });
  it('rejects congestion and oversized UTF-8 input', () => {
    const s = socket();
    expect(sendFrame({...s, bufferedAmount: 65535}, true, frame)).toBeTruthy();
    expect(sendFrame(s, true, {type:'stdin', data:'é'.repeat(4097)})).toBeTruthy();
    expect(s.send).not.toHaveBeenCalled();
  });
  it('does not retry failed sends', () => {
    const s = socket();
    s.send.mockImplementation(() => { throw new Error('closed'); });
    expect(sendFrame(s, true, frame)).toBeTruthy();
    expect(s.send).toHaveBeenCalledTimes(1);
  });
  it('allows valid resize before ready and ignores hidden zero dimensions', () => {
    const s = socket();
    expect(sendFrame(s, false, {type:'resize', cols:80, rows:24})).toBeNull();
    expect(sendFrame(s, true, {type:'resize', cols:0, rows:0})).toBeNull();
    expect(s.send).toHaveBeenCalledTimes(1);
  });
});
