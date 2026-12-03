import { describe, expect, it } from 'vitest';
import { groupErrorFamilies, issueFamilyKey, type ErrorItem } from './userscript-error-model';

function issue(overrides: Partial<ErrorItem> = {}): ErrorItem {
  return {
    fingerprint: 'fp',
    script: 'standalone',
    source: 'window.error',
    message: '[Broto] Missing provider for required context "UserscriptRuntime".',
    stack: 'requireContext@\nuseRuntime@\n@',
    url: 'https://x.com/home',
    request: null,
    response: null,
    scripts: ['github', 'x2', 'rodx-studio'],
    count: 1,
    firstSeen: '2026-12-03T10:00:00.000Z',
    lastSeen: '2026-12-03T10:01:00.000Z',
    occurrences: [],
    ...overrides,
  };
}

describe('userscript issue families', () => {
  it('groups equivalent root causes across collection surfaces', () => {
    const families = groupErrorFamilies([
      issue({ fingerprint: 'window', script: 'multiple', source: 'window.error', count: 329 }),
      issue({ fingerprint: 'react', source: 'react.uncaught', count: 1 }),
    ]);

    expect(families).toHaveLength(1);
    expect(families[0].totalCount).toBe(330);
    expect(families[0].variants).toHaveLength(2);
    expect(families[0].ownerScripts).toEqual(['multiple', 'standalone']);
    expect(families[0].runtimeScripts).toEqual(['github', 'rodx-studio', 'x2']);
  });

  it('keeps network failures for distinct endpoints in separate families', () => {
    const first = issue({
      fingerprint: 'one',
      source: 'network.fetch',
      message: 'Network failure (fetch)',
      request: { method: 'GET', url: 'https://userscripts.migos.club/manifest.json' },
    });
    const second = issue({
      fingerprint: 'two',
      source: 'network.fetch',
      message: 'Network failure (fetch)',
      request: { method: 'GET', url: 'https://userscripts.migos.club/catalog.json' },
    });

    expect(issueFamilyKey(first)).not.toBe(issueFamilyKey(second));
    expect(groupErrorFamilies([first, second])).toHaveLength(2);
  });

  it('keeps runtime context separate from the actual error owner', () => {
    const family = groupErrorFamilies([issue()])[0];
    expect(family.ownerScripts).toEqual(['standalone']);
    expect(family.runtimeScripts).toEqual(['github', 'rodx-studio', 'x2']);
  });
});
