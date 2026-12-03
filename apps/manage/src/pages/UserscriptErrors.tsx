import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Boxes,
  Bug,
  ChevronDown,
  Clock3,
  Copy,
  Fingerprint,
  Layers3,
  Network,
  RefreshCw,
  Route,
  TimerReset,
} from 'lucide-react';
import { Badge, Button, Card, Input, Select } from '../components/ui';
import { IssueBanner, Spinner } from '../components/shared';
import { useProject } from '../context/ProjectContext';
import { api } from '../lib/client';
import {
  groupErrorFamilies,
  type ErrorItem,
  type ErrorOccurrence,
  type IssueCategory,
  type IssueFamily,
} from '../userscript-error-model';

const CATEGORY: Record<
  IssueCategory,
  { label: string; tone: 'danger' | 'warning' | 'info' | 'neutral'; icon: typeof Bug }
> = {
  runtime: { label: 'Runtime', tone: 'danger', icon: Boxes },
  react: { label: 'React', tone: 'warning', icon: Layers3 },
  network: { label: 'Network', tone: 'info', icon: Network },
  resource: { label: 'Resource', tone: 'warning', icon: Route },
  javascript: { label: 'JavaScript', tone: 'danger', icon: Bug },
};

const WINDOW_MS = {
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '24h': 24 * 60 * 60_000,
  all: Infinity,
} as const;

type TimeWindow = keyof typeof WINDOW_MS;
type SortMode = 'recent' | 'volume' | 'first';

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'medium',
        timeStyle: 'medium',
      }).format(date);
}

function formatRelative(value: string, now: number) {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return value;
  const delta = Math.max(0, now - time);
  if (delta < 60_000) return 'agora';
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} min`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)} h`;
  return `${Math.floor(delta / 86_400_000)} d`;
}

function scriptLabel(value: string) {
  return value === 'multiple' ? 'runtime collector' : value;
}

function PayloadBlock({ title, value }: { title: string; value: unknown }) {
  if (value == null || value === '') return null;
  const content = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return (
    <section className="space-y-2">
      <h4 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-carbon-500">{title}</h4>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-carbon-800 bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-carbon-200">
        {content}
      </pre>
    </section>
  );
}

function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: string | number;
  detail: string;
}) {
  return (
    <div className="rounded-xl border border-carbon-800 bg-carbon-950/70 p-3">
      <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-carbon-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tracking-tight text-carbon-100">{value}</p>
      <p className="mt-0.5 text-[10px] text-carbon-500">{detail}</p>
    </div>
  );
}

function MetadataPill({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex max-w-full items-center rounded-md border border-carbon-800 bg-carbon-900/70 px-2 py-1 font-mono text-[10px] text-carbon-300">
      <span className="truncate">{children}</span>
    </span>
  );
}

function Evidence({
  item,
}: {
  item: Pick<ErrorItem, 'stack' | 'url' | 'request' | 'response' | 'script' | 'source'>;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-carbon-800 bg-carbon-950/70 p-3">
          <p className="text-[10px] uppercase tracking-wider text-carbon-500">Owner</p>
          <p className="mt-1 font-mono text-xs text-carbon-200">{scriptLabel(item.script)}</p>
        </div>
        <div className="rounded-lg border border-carbon-800 bg-carbon-950/70 p-3">
          <p className="text-[10px] uppercase tracking-wider text-carbon-500">Source</p>
          <p className="mt-1 font-mono text-xs text-carbon-200">{item.source}</p>
        </div>
      </div>
      {item.url && (
        <div>
          <p className="mb-1 text-[10px] uppercase tracking-wider text-carbon-500">Page URL</p>
          <p className="break-all rounded-lg border border-carbon-800 bg-carbon-950/70 p-3 font-mono text-[11px] text-sky-300">
            {item.url}
          </p>
        </div>
      )}
      <PayloadBlock title="Stack trace" value={item.stack || 'Stack trace indisponível'} />
      {item.request && (
        <section className="space-y-2">
          <h4 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-carbon-500">Request</h4>
          <div className="rounded-lg border border-carbon-800 bg-carbon-950/70 p-3">
            <p className="break-all font-mono text-xs text-sky-300">
              {item.request.method || 'GET'} {item.request.url || 'URL indisponível'}
            </p>
            <p className="mt-1 text-[10px] text-carbon-500">
              {item.request.contentType || 'content type indisponível'}
            </p>
          </div>
          <PayloadBlock title="Request body" value={item.request.body} />
          {item.request.truncated && (
            <p className="text-[10px] text-amber-400">Corpo truncado no coletor.</p>
          )}
        </section>
      )}
      {item.response && (
        <section className="space-y-2">
          <h4 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-carbon-500">
            Response
            {item.response.status != null ? ` · HTTP ${item.response.status}` : ''}
            {item.response.durationMs != null ? ` · ${item.response.durationMs} ms` : ''}
          </h4>
          {(item.response.contentType || item.response.error) && (
            <p className="text-[10px] text-carbon-500">
              {[item.response.contentType, item.response.error].filter(Boolean).join(' · ')}
            </p>
          )}
          <PayloadBlock title="Response body" value={item.response.body} />
          {item.response.truncated && (
            <p className="text-[10px] text-amber-400">Corpo truncado no coletor.</p>
          )}
        </section>
      )}
    </div>
  );
}

function Occurrence({
  occurrence,
  index,
  now,
}: {
  occurrence: ErrorOccurrence;
  index: number;
  now: number;
}) {
  return (
    <details className="group rounded-lg border border-carbon-800 bg-carbon-950/50" open={index === 0}>
      <summary className="flex cursor-pointer list-none items-start gap-3 p-3">
        <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-rose-400" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono text-[11px] text-carbon-200">{scriptLabel(occurrence.script)}</span>
            <span className="font-mono text-[10px] text-carbon-500">{occurrence.source}</span>
            {occurrence.response?.status != null && (
              <Badge tone={occurrence.response.status >= 400 ? 'danger' : 'neutral'}>
                HTTP {occurrence.response.status}
              </Badge>
            )}
            {occurrence.response?.durationMs != null && (
              <span className="text-[10px] text-carbon-500">{occurrence.response.durationMs} ms</span>
            )}
          </div>
          <p className="mt-1 truncate font-mono text-[10px] text-carbon-500">
            {occurrence.url || occurrence.request?.url || 'URL indisponível'}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[10px] text-carbon-400">{formatRelative(occurrence.occurredAt, now)}</p>
          <p className="mt-1 text-[9px] text-carbon-600">sample #{occurrence.id}</p>
        </div>
        <ChevronDown
          size={14}
          className="mt-1 shrink-0 text-carbon-600 transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="space-y-4 border-t border-carbon-800 p-3">
        <p className="text-[10px] text-carbon-500">{formatDate(occurrence.occurredAt)}</p>
        <Evidence item={occurrence} />
        {occurrence.scripts.length > 0 && (
          <section className="space-y-2">
            <h4 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-carbon-500">
              Runtime modules
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {occurrence.scripts.map((script) => (
                <MetadataPill key={script}>{script}</MetadataPill>
              ))}
            </div>
          </section>
        )}
      </div>
    </details>
  );
}

function IssueDetails({ family, now }: { family: IssueFamily; now: number }) {
  const latest = family.occurrences[0] ?? family.primary;
  return (
    <div className="space-y-5 border-t border-carbon-800 bg-carbon-950/45 p-4 sm:p-5">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-carbon-800 bg-black/20 p-3">
          <p className="text-[10px] uppercase tracking-wider text-carbon-500">Primeiro visto</p>
          <p className="mt-1 text-xs text-carbon-200">{formatDate(family.firstSeen)}</p>
        </div>
        <div className="rounded-lg border border-carbon-800 bg-black/20 p-3">
          <p className="text-[10px] uppercase tracking-wider text-carbon-500">Último visto</p>
          <p className="mt-1 text-xs text-carbon-200">{formatDate(family.lastSeen)}</p>
        </div>
        <div className="rounded-lg border border-carbon-800 bg-black/20 p-3">
          <p className="text-[10px] uppercase tracking-wider text-carbon-500">Variantes</p>
          <p className="mt-1 text-xs text-carbon-200">{family.variants.length} fingerprints</p>
        </div>
        <div className="rounded-lg border border-carbon-800 bg-black/20 p-3">
          <p className="text-[10px] uppercase tracking-wider text-carbon-500">Amostras</p>
          <p className="mt-1 text-xs text-carbon-200">{family.sampleCount} ocorrências retidas</p>
        </div>
      </div>

      <section className="space-y-2">
        <h3 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-carbon-500">
          Owners reais
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {family.ownerScripts.map((script) => (
            <MetadataPill key={script}>{scriptLabel(script)}</MetadataPill>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-carbon-500">
          Sources observados
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {family.sources.map((source) => (
            <MetadataPill key={source}>{source}</MetadataPill>
          ))}
        </div>
      </section>

      {family.runtimeScripts.length > 0 && (
        <details className="rounded-lg border border-carbon-800 bg-black/20">
          <summary className="cursor-pointer px-3 py-2 text-xs text-carbon-300">
            Contexto do runtime · {family.runtimeScripts.length} módulos ativos
          </summary>
          <div className="flex flex-wrap gap-1.5 border-t border-carbon-800 p-3">
            {family.runtimeScripts.map((script) => (
              <MetadataPill key={script}>{script}</MetadataPill>
            ))}
          </div>
        </details>
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xs font-semibold text-carbon-200">Evidência mais recente</h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void navigator.clipboard?.writeText(JSON.stringify(family, null, 2))}
          >
            <Copy size={13} />
            Copiar JSON
          </Button>
        </div>
        <Evidence item={latest} />
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xs font-semibold text-carbon-200">Variantes da issue</h3>
          <span className="text-[10px] text-carbon-500">
            agrupadas por mensagem + endpoint/frame raiz
          </span>
        </div>
        <div className="grid gap-2">
          {family.variants.map((variant) => (
            <div
              key={variant.fingerprint}
              className="grid gap-2 rounded-lg border border-carbon-800 bg-black/20 p-3 sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <div className="min-w-0">
                <p className="font-mono text-[11px] text-carbon-300">
                  {scriptLabel(variant.script)} · {variant.source}
                </p>
                <p className="mt-1 truncate font-mono text-[9px] text-carbon-600">{variant.fingerprint}</p>
              </div>
              <div className="flex items-center gap-2 text-[10px] text-carbon-500">
                <Fingerprint size={12} />
                {variant.count} reports
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xs font-semibold text-carbon-200">Timeline de ocorrências</h3>
          <span className="text-[10px] text-carbon-500">até 20 amostras por fingerprint</span>
        </div>
        {family.occurrences.length > 0 ? (
          <div className="space-y-2">
            {family.occurrences.map((occurrence, index) => (
              <Occurrence key={occurrence.id} occurrence={occurrence} index={index} now={now} />
            ))}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-carbon-800 p-3 text-xs text-carbon-500">
            Esta issue é anterior à retenção de ocorrências. Novos eventos já aparecerão aqui com payload
            completo.
          </p>
        )}
      </section>
    </div>
  );
}

export function UserscriptErrors() {
  const { project } = useProject();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'all' | IssueCategory>('all');
  const [script, setScript] = useState('all');
  const [windowName, setWindowName] = useState<TimeWindow>('24h');
  const [sort, setSort] = useState<SortMode>('recent');
  const repository = project?.repository;
  const isUserscripts = repository === 'rodkisten/userscripts-cf';

  const query = useQuery({
    queryKey: ['userscript-errors', repository],
    queryFn: () =>
      api<{ items: ErrorItem[] }>('/userscript-errors?repository=' + encodeURIComponent(repository!)),
    enabled: isUserscripts,
    retry: false,
    refetchInterval: 10_000,
  });

  const items = useMemo(() => query.data?.items ?? [], [query.data?.items]);
  const families = useMemo(() => groupErrorFamilies(items), [items]);
  const snapshotNow = query.dataUpdatedAt;
  const ownerScripts = useMemo(
    () => [...new Set(families.flatMap((family) => family.ownerScripts))].sort(),
    [families],
  );
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const cutoff =
      WINDOW_MS[windowName] === Infinity ? -Infinity : snapshotNow - WINDOW_MS[windowName];
    const next = families.filter((family) => {
      const searchable = [
        family.title,
        ...family.ownerScripts,
        ...family.sources,
        ...family.urls,
        ...family.variants.map((variant) => variant.fingerprint),
      ]
        .join(' ')
        .toLowerCase();
      return (
        (!term || searchable.includes(term)) &&
        (category === 'all' || family.category === category) &&
        (script === 'all' || family.ownerScripts.includes(script)) &&
        new Date(family.lastSeen).getTime() >= cutoff
      );
    });
    return [...next].sort((a, b) => {
      if (sort === 'volume') return b.totalCount - a.totalCount;
      if (sort === 'first') return b.firstSeen.localeCompare(a.firstSeen);
      return b.lastSeen.localeCompare(a.lastSeen);
    });
  }, [families, search, category, script, windowName, sort, snapshotNow]);

  const totalReports = families.reduce((sum, family) => sum + family.totalCount, 0);
  const activeNow = families.filter(
    (family) => snapshotNow - new Date(family.lastSeen).getTime() <= 15 * 60_000,
  ).length;
  const affectedScripts = new Set(
    families.flatMap((family) => family.ownerScripts.filter((value) => value !== 'multiple')),
  ).size;

  const toggle = (id: string) => {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!isUserscripts) {
    return (
      <Card className="space-y-2 p-6">
        <h2 className="font-semibold text-carbon-100">Selecione userscripts</h2>
        <p className="text-sm text-carbon-400">
          Escolha <code>rodkisten/userscripts-cf</code> no seletor global para ver as issues enviadas pelo
          runtime.
        </p>
      </Card>
    );
  }
  if (query.isPending) return <Card className="flex justify-center p-12"><Spinner /></Card>;
  if (query.error) return <IssueBanner error={query.error} />;

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden p-0">
        <div className="border-b border-carbon-800 bg-gradient-to-br from-carbon-900/80 to-carbon-950 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Activity size={16} className="text-rose-300" />
                <h2 className="text-sm font-semibold text-carbon-100">Userscript Issues</h2>
              </div>
              <p className="mt-1 text-xs text-carbon-500">
                Causas raiz, variantes e ocorrências reais · atualiza a cada 10 s
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
              <RefreshCw size={14} />
              Atualizar
            </Button>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Stat label="Issues" value={families.length} detail="famílias de causa raiz" />
            <Stat label="Reports" value={totalReports} detail="contagem agregada" />
            <Stat label="Ativas" value={activeNow} detail="vistas nos últimos 15 min" />
            <Stat label="Owners" value={affectedScripts} detail="scripts realmente afetados" />
          </div>
        </div>

        <div className="space-y-3 p-3 sm:p-4">
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar mensagem, owner, source, URL ou fingerprint"
            aria-label="Buscar issues"
            className="text-base sm:text-xs"
          />
          <div className="grid gap-2 sm:grid-cols-3">
            <Select value={script} onChange={(event) => setScript(event.target.value)} aria-label="Filtrar owner">
              <option value="all">Todos os owners</option>
              {ownerScripts.map((owner) => (
                <option key={owner} value={owner}>{scriptLabel(owner)}</option>
              ))}
            </Select>
            <Select
              value={windowName}
              onChange={(event) => setWindowName(event.target.value as TimeWindow)}
              aria-label="Filtrar período"
            >
              <option value="15m">Últimos 15 min</option>
              <option value="1h">Última hora</option>
              <option value="24h">Últimas 24 h</option>
              <option value="all">Todo o histórico</option>
            </Select>
            <Select value={sort} onChange={(event) => setSort(event.target.value as SortMode)} aria-label="Ordenar">
              <option value="recent">Mais recentes</option>
              <option value="volume">Maior volume</option>
              <option value="first">Mais novas primeiro</option>
            </Select>
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <Button
              type="button"
              size="sm"
              variant={category === 'all' ? 'secondary' : 'ghost'}
              onClick={() => setCategory('all')}
              className="shrink-0"
            >
              Todas
            </Button>
            {(Object.keys(CATEGORY) as IssueCategory[]).map((key) => {
              const meta = CATEGORY[key];
              return (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={category === key ? 'secondary' : 'ghost'}
                  onClick={() => setCategory(key)}
                  className="shrink-0"
                >
                  <meta.icon size={13} />
                  {meta.label}
                </Button>
              );
            })}
          </div>
        </div>
      </Card>

      <div className="flex items-center justify-between gap-3 px-1 text-[11px] text-carbon-500">
        <span>{filtered.length} de {families.length} issues</span>
        <span className="flex items-center gap-1"><TimerReset size={12} /> agrupamento inteligente ativo</span>
      </div>

      {filtered.length === 0 ? (
        <Card className="p-7 text-center">
          <AlertTriangle size={24} className="mx-auto text-carbon-600" />
          <p className="mt-3 text-sm text-carbon-300">
            {families.length ? 'Nenhuma issue corresponde aos filtros.' : 'Nenhum erro recebido ainda.'}
          </p>
        </Card>
      ) : (
        <div className="space-y-2">
          {filtered.map((family) => {
            const expanded = open.has(family.id);
            const meta = CATEGORY[family.category];
            const CategoryIcon = meta.icon;
            const recent = snapshotNow - new Date(family.lastSeen).getTime() <= 15 * 60_000;
            return (
              <Card key={family.id} className="overflow-hidden p-0">
                <button
                  type="button"
                  onClick={() => toggle(family.id)}
                  aria-expanded={expanded}
                  className="w-full p-4 text-left transition-colors hover:bg-carbon-900/60 sm:p-5"
                >
                  <div className="flex items-start gap-3">
                    <span className="relative mt-0.5 shrink-0 rounded-lg bg-rose-500/10 p-2 text-rose-300">
                      <CategoryIcon size={16} />
                      {recent && (
                        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-rose-400 ring-2 ring-carbon-950" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        {family.variants.length > 1 && (
                          <Badge tone="neutral">{family.variants.length} variantes</Badge>
                        )}
                        {family.sampleCount > 0 && (
                          <Badge tone="success">{family.sampleCount} samples</Badge>
                        )}
                      </div>
                      <h3 className="mt-2 break-words text-sm font-semibold leading-snug text-carbon-100 sm:text-[15px]">
                        {family.title}
                      </h3>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-carbon-500">
                        <span className="flex items-center gap-1">
                          <Bug size={11} />
                          {family.ownerScripts.slice(0, 3).map(scriptLabel).join(', ')}
                          {family.ownerScripts.length > 3 ? ` +${family.ownerScripts.length - 3}` : ''}
                        </span>
                        <span className="flex items-center gap-1">
                          <Route size={11} />
                          {family.sources.slice(0, 2).join(', ')}
                        </span>
                      </div>
                      {family.primary.url && (
                        <p className="mt-2 truncate font-mono text-[10px] text-carbon-600">{family.primary.url}</p>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-lg font-semibold tabular-nums text-carbon-200">{family.totalCount}×</p>
                      <p className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-carbon-500">
                        <Clock3 size={10} />
                        {formatRelative(family.lastSeen, snapshotNow)}
                      </p>
                      <ChevronDown
                        size={16}
                        className={`ml-auto mt-2 text-carbon-600 transition-transform ${expanded ? 'rotate-180' : ''}`}
                      />
                    </div>
                  </div>
                </button>
                {expanded && <IssueDetails family={family} now={snapshotNow} />}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
