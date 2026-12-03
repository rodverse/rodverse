export type ErrorRequest = {
  url?: string;
  method?: string;
  contentType?: string | null;
  body?: string | null;
  truncated?: boolean;
};

export type ErrorResponse = {
  status?: number | null;
  contentType?: string | null;
  durationMs?: number | null;
  body?: string | null;
  error?: string | null;
  truncated?: boolean;
};

export type ErrorOccurrence = {
  id: number;
  fingerprint: string;
  script: string;
  source: string;
  message: string;
  stack: string;
  url: string;
  request: ErrorRequest | null;
  response: ErrorResponse | null;
  scripts: string[];
  reportedCount: number;
  occurredAt: string;
};

export type ErrorItem = {
  fingerprint: string;
  script: string;
  source: string;
  message: string;
  stack: string;
  url: string;
  request: ErrorRequest | null;
  response: ErrorResponse | null;
  scripts: string[];
  count: number;
  firstSeen: string;
  lastSeen: string;
  occurrences?: ErrorOccurrence[];
};

export type IssueCategory = 'network' | 'react' | 'runtime' | 'resource' | 'javascript';

export type IssueFamily = {
  id: string;
  category: IssueCategory;
  title: string;
  variants: ErrorItem[];
  primary: ErrorItem;
  occurrences: ErrorOccurrence[];
  ownerScripts: string[];
  runtimeScripts: string[];
  sources: string[];
  urls: string[];
  totalCount: number;
  sampleCount: number;
  firstSeen: string;
  lastSeen: string;
};

function normalizeDynamicTokens(value: string): string {
  return value
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
    .replace(/\b\d{10,}\b/g, '<id>')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstUsefulFrame(stack: string): string {
  const lines = stack
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const frame = lines.find((line) => !/^(error|typeerror|referenceerror|rangeerror|syntaxerror):/i.test(line));
  return normalizeDynamicTokens(frame ?? '');
}

function requestSignature(item: ErrorItem): string {
  const raw = item.request?.url;
  if (!raw) return '';
  try {
    const url = new URL(raw, 'https://invalid.local');
    return `${(item.request?.method || 'GET').toUpperCase()} ${url.hostname}${url.pathname}`;
  } catch {
    return normalizeDynamicTokens(raw);
  }
}

export function issueCategory(item: ErrorItem): IssueCategory {
  const source = item.source.toLowerCase();
  const message = item.message.toLowerCase();
  if (source.includes('network') || item.request || item.response) return 'network';
  if (source.startsWith('react.') || source.includes('react')) return 'react';
  if (source.includes('resource')) return 'resource';
  if (source.includes('runtime') || source.includes('broto') || message.includes('[broto]')) return 'runtime';
  return 'javascript';
}

export function issueFamilyKey(item: ErrorItem): string {
  const category = issueCategory(item);
  const message = normalizeDynamicTokens(item.message);
  const request = requestSignature(item);
  const frame = firstUsefulFrame(item.stack);
  return [category, message, request || frame].join('|');
}

function unique(values: Iterable<string>): string[] {
  return [...new Set([...values].map((value) => value.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
}

function earliest(values: string[]): string {
  return values.reduce((current, value) => (!current || value < current ? value : current), '');
}

function latest(values: string[]): string {
  return values.reduce((current, value) => (!current || value > current ? value : current), '');
}

export function groupErrorFamilies(items: ErrorItem[]): IssueFamily[] {
  const groups = new Map<string, ErrorItem[]>();
  for (const item of items) {
    const key = issueFamilyKey(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  return [...groups.entries()]
    .map(([id, variants]) => {
      const sorted = [...variants].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
      const primary = sorted[0];
      const occurrences = sorted
        .flatMap((item) => item.occurrences ?? [])
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      const ownerScripts = unique(sorted.map((item) => item.script));
      const runtimeScripts = unique(sorted.flatMap((item) => item.scripts ?? []));
      const sources = unique(sorted.map((item) => item.source));
      const urls = unique([
        ...sorted.map((item) => item.url),
        ...occurrences.map((item) => item.url),
      ]);

      return {
        id,
        category: issueCategory(primary),
        title: primary.message,
        variants: sorted,
        primary,
        occurrences,
        ownerScripts,
        runtimeScripts,
        sources,
        urls,
        totalCount: sorted.reduce((sum, item) => sum + Math.max(1, item.count || 1), 0),
        sampleCount: occurrences.length,
        firstSeen: earliest(sorted.map((item) => item.firstSeen)),
        lastSeen: latest(sorted.map((item) => item.lastSeen)),
      };
    })
    .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
}
