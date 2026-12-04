import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeModifiedInput, toolbarKeys } from '../src/features/terminal/terminalTransport.ts';

test('virtual Ctrl and Alt arrows match Zsh bindings', () => {
  for (const key of 'ABCDHF') {
    for (const prefix of ['\x1b[', '\x1bO']) {
      assert.equal(encodeModifiedInput(prefix + key, true, false), '\x1b[1;5' + key);
      assert.equal(encodeModifiedInput(prefix + key, false, true), '\x1b[1;3' + key);
      assert.equal(encodeModifiedInput(prefix + key, true, true), '\x1b[1;7' + key);
    }
  }
});

test('virtual Ctrl+Space, Ctrl+R, Ctrl+W and Alt letters send actual bytes', () => {
  for (const [key, expected] of [[' ', '\x00'], ['r', '\x12'], ['w', '\x17'], ['x', '\x18'], ['q', '\x11'], ['?', '\x7f']])
    assert.equal(encodeModifiedInput(key, true, false), expected);
  assert.equal(encodeModifiedInput('b', false, true), '\x1bb');
  assert.equal(encodeModifiedInput('f', false, true), '\x1bf');
  assert.equal(encodeModifiedInput('r', true, true), '\x1b\x12');
});

test('backspace and page shortcuts use distinct modified sequences', () => {
  for (const key of ['\b', '\x7f']) {
    assert.equal(encodeModifiedInput(key, true, false), '\x1b[127;5u');
    assert.equal(encodeModifiedInput(key, false, true), '\x1b\x7f');
    assert.equal(encodeModifiedInput(key, true, true), '\x1b[127;7u');
  }
  assert.equal(encodeModifiedInput('\x1b[5~', true, false), '\x1b[5;5~');
  assert.equal(encodeModifiedInput('\x1b[6~', false, true), '\x1b[6;3~');
});

test('preserve ordinary input, Unicode, pasted commands and pre-encoded sequences', () => {
  for (const value of ['git status', 'olá', '🚀', '\x1b[1;5D', '\x1b[200~git status\x1b[201~', '']) {
    assert.equal(encodeModifiedInput(value, true, true), value);
  }
  assert.equal(encodeModifiedInput('\x1b[D', false, false), '\x1b[D');
  assert.equal(encodeModifiedInput('\x1b', true, true), '\x1b');
  assert.equal(encodeModifiedInput('r', false, false), 'r');
});

test('dedicated toolbar shortcuts contain raw control bytes', () => {
  const keys = new Map(toolbarKeys);
  assert.equal(keys.get('Ctrl+Space'), '\x00');
  assert.equal(keys.get('Ctrl+R'), '\x12');
  assert.equal(keys.get('⌫'), '\x7f');
  assert.equal(keys.get('Home'), '\x1bOH');
  assert.equal(keys.get('End'), '\x1bOF');
});
