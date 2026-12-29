import { useQuery, useQueryClient } from '@tanstack/react-query';
import { List, Loader2, Network, Route, Search, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { EmptyLibraryPrompt } from '../components/EmptyLibraryPrompt';
import { apiFetch } from '../lib/api';
import type { DocumentItem, GraphEntity, GraphRelation } from '../lib/types';
import { useAppStore } from '../store/useAppStore';

const TYPE_COLOR: Record<GraphEntity['type'], string> = {
  Paper: '#222222',
  Method: '#ad314d',
  Dataset: '#7b4fa6',
  Metric: '#d84736',
  Concept: '#3b6f8a',
  Population: '#2c7a5b',
  Limitation: '#9a5b13',
};

export function GraphPage() {
  const queryClient = useQueryClient();
  const openEvidence = useAppStore((s) => s.openEvidence);

  const [viewMode, setViewMode] = useState<'graph' | 'list'>('graph');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [pathStart, setPathStart] = useState<string>('');
  const [pathEnd, setPathEnd] = useState<string>('');
  const [highlightPath, setHighlightPath] = useState<{ nodeIds: string[]; edgeIds: string[] } | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: docsData } = useQuery({
    queryKey: ['documents'],
    queryFn: () => apiFetch<{ documents: DocumentItem[] }>('/api/documents'),
  });

  const { data: graphData, isLoading } = useQuery({
    queryKey: ['graph'],
    queryFn: () => apiFetch<{ entities: GraphEntity[]; relations: GraphRelation[] }>('/api/graph'),
  });

  const readyDocs = (docsData?.documents || []).filter((d) => d.status === 'ready');
  const entities = graphData?.entities || [];
  const relations = graphData?.relations || [];

  const filteredEntities = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entities.filter((e) => {
      if (typeFilter !== 'ALL' && e.type !== typeFilter) return false;
      if (q && !e.name.toLowerCase().includes(q) && !e.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [entities, search, typeFilter]);

  const filteredIds = useMemo(() => new Set(filteredEntities.map((e) => e.id)), [filteredEntities]);

  const filteredRelations = useMemo(
    () => relations.filter((r) => filteredIds.has(r.sourceId) && filteredIds.has(r.targetId)),
    [relations, filteredIds]
  );

  // Deterministic radial-clustered 2D layout so nodes never jump unpredictably
  const layout = useMemo(() => {
    const cx = 460;
    const cy = 280;
    const pos = new Map<string, { x: number; y: number }>();
    const papers = filteredEntities.filter((e) => e.type === 'Paper');
    const others = filteredEntities.filter((e) => e.type !== 'Paper');

    papers.forEach((p, idx) => {
      if (papers.length === 1) pos.set(p.id, { x: cx, y: cy });
      else {
        const angle = (idx / papers.length) * Math.PI * 2;
        pos.set(p.id, { x: cx + Math.cos(angle) * 115, y: cy + Math.sin(angle) * 85 });
      }
    });

    others.forEach((e, idx) => {
      const ring = idx % 2 === 0 ? 205 : 255;
      const angle = (idx / Math.max(1, others.length)) * Math.PI * 2 - Math.PI / 2;
      pos.set(e.id, {
        x: Math.max(60, Math.min(860, cx + Math.cos(angle) * ring * 1.25)),
        y: Math.max(50, Math.min(510, cy + Math.sin(angle) * (ring * 0.88))),
      });
    });

    return pos;
  }, [filteredEntities]);

  const handleFindPath = async () => {
    if (!pathStart || !pathEnd) return;
    setError(null);
    try {
      const res = await apiFetch<{ found: boolean; nodeIds: string[]; edgeIds: string[] }>(
        '/api/graph/shortest-path',
        {
          method: 'POST',
          body: JSON.stringify({ sourceId: pathStart, targetId: pathEnd }),
        }
      );
      if (res.found) setHighlightPath({ nodeIds: res.nodeIds, edgeIds: res.edgeIds });
      else {
        setHighlightPath(null);
        setError('No evidence-backed path connects those two entities.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Shortest path lookup failed.');
    }
  };

  const handleExtractWithGemini = async () => {
    if (!readyDocs[0]) return;
    setExtracting(true);
    setError(null);
    try {
      await apiFetch('/api/graph/extract', {
        method: 'POST',
        body: JSON.stringify({ documentId: readyDocs[0].id }),
      });
      await queryClient.invalidateQueries({ queryKey: ['graph'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Graph extraction failed.');
    } finally {
      setExtracting(false);
    }
  };

  const selectedEntity = entities.find((e) => e.id === selectedNodeId) || null;
  const connectedRelations = selectedNodeId
    ? relations.filter((r) => r.sourceId === selectedNodeId || r.targetId === selectedNodeId)
    : [];
  const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);

  if (!isLoading && readyDocs.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-8">
        <div className="max-w-3xl mx-auto">
          <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
            Knowledge Graph
          </h1>
          <EmptyLibraryPrompt
            title="Build an evidence-backed concept graph"
            description="Every node and edge links directly to its supporting passage in your uploaded papers. Upload papers or load the two sample papers to explore relationships."
            resumeLabel="explore graph"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
              Knowledge Graph
            </h1>
            <p className="mt-1 text-sm text-[#4a4a4a] dark:text-[#a8a8a4] tabular-nums">
              {entities.length} canonical entities · {relations.length} evidence-backed relationships
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={extracting || readyDocs.length === 0}
              onClick={handleExtractWithGemini}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {extracting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>Enrich with Gemini</span>
            </button>
            <div className="flex items-center p-0.5 rounded-lg bg-[#e2e2df] dark:bg-[#232327]">
              <button
                type="button"
                onClick={() => setViewMode('graph')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  viewMode === 'graph' ? 'bg-white dark:bg-[#141416] text-[#222222] dark:text-white shadow-sm' : 'text-[#555553] dark:text-[#989894]'
                }`}
              >
                <Network className="w-3.5 h-3.5" />
                <span>Graph</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  viewMode === 'list' ? 'bg-white dark:bg-[#141416] text-[#222222] dark:text-white shadow-sm' : 'text-[#555553] dark:text-[#989894]'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>List</span>
              </button>
            </div>
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a]">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-[#686866] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search entities…"
              className="w-full h-8 pl-8 pr-3 rounded-lg border border-black/12 dark:border-white/12 bg-[#fafaf9] dark:bg-[#111112] text-xs"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by entity type"
            className="h-8 px-2.5 rounded-lg border border-black/12 dark:border-white/12 bg-[#fafaf9] dark:bg-[#111112] text-xs"
          >
            <option value="ALL">All types</option>
            {Object.keys(TYPE_COLOR).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1.5 flex-wrap">
            <Route className="w-3.5 h-3.5 text-[#686866]" />
            <select
              value={pathStart}
              onChange={(e) => setPathStart(e.target.value)}
              aria-label="Path start entity"
              className="h-8 px-2 rounded-lg border border-black/12 dark:border-white/12 bg-[#fafaf9] dark:bg-[#111112] text-xs max-w-[140px]"
            >
              <option value="">From…</option>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <select
              value={pathEnd}
              onChange={(e) => setPathEnd(e.target.value)}
              aria-label="Path end entity"
              className="h-8 px-2 rounded-lg border border-black/12 dark:border-white/12 bg-[#fafaf9] dark:bg-[#111112] text-xs max-w-[140px]"
            >
              <option value="">To…</option>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleFindPath}
              className="h-8 px-3 rounded-lg text-xs font-medium bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] cursor-pointer"
            >
              Shortest path
            </button>
            {highlightPath ? (
              <button
                type="button"
                onClick={() => setHighlightPath(null)}
                className="text-xs text-[#686866] hover:underline cursor-pointer"
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>

        {error ? (
          <p className="text-xs text-[#b42318] dark:text-[#f97066] bg-[#b42318]/8 px-3 py-2 rounded-lg">
            {error}
          </p>
        ) : null}

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4 items-start">
          {viewMode === 'graph' ? (
            <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] overflow-hidden">
              <svg
                viewBox="0 0 920 560"
                className="w-full h-[500px] block select-none"
                role="img"
                aria-label="Interactive entity relationship graph"
              >
                {filteredRelations.map((r) => {
                  const s = layout.get(r.sourceId);
                  const t = layout.get(r.targetId);
                  if (!s || !t) return null;
                  const onPath = highlightPath?.edgeIds.includes(r.id);
                  const isSelected = selectedNodeId === r.sourceId || selectedNodeId === r.targetId;
                  return (
                    <g key={r.id}>
                      <line
                        x1={s.x}
                        y1={s.y}
                        x2={t.x}
                        y2={t.y}
                        stroke={onPath ? '#ad314d' : isSelected ? '#555' : 'rgba(120,120,116,0.3)'}
                        strokeWidth={onPath ? 2.6 : isSelected ? 1.8 : 1.1}
                        className="cursor-pointer"
                        onClick={() => {
                          setSelectedNodeId(r.sourceId);
                          if (r.chunk) {
                            openEvidence({
                              index: 1,
                              chunkId: r.chunk.id,
                              documentId: r.chunk.documentId,
                              documentTitle: r.chunk.documentTitle,
                              section: r.chunk.section,
                              page: r.chunk.page,
                              excerpt: r.chunk.text,
                              score: r.confidence,
                            });
                          }
                        }}
                      />
                    </g>
                  );
                })}

                {filteredEntities.map((e) => {
                  const p = layout.get(e.id);
                  if (!p) return null;
                  const onPath = highlightPath?.nodeIds.includes(e.id);
                  const isSelected = selectedNodeId === e.id;
                  const color = TYPE_COLOR[e.type] || '#4a4a4a';
                  return (
                    <g
                      key={e.id}
                      transform={`translate(${p.x}, ${p.y})`}
                      className="cursor-pointer"
                      onClick={() => setSelectedNodeId(e.id)}
                    >
                      <circle
                        r={e.type === 'Paper' ? 16 : 11}
                        fill={color}
                        stroke={onPath || isSelected ? '#ad314d' : '#fff'}
                        strokeWidth={onPath || isSelected ? 3 : 1.8}
                      />
                      <text
                        y={e.type === 'Paper' ? 28 : 23}
                        textAnchor="middle"
                        className="fill-[#222222] dark:fill-[#ececeb] text-[11px] font-medium"
                      >
                        {e.name.length > 26 ? `${e.name.slice(0, 24)}…` : e.name}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          ) : (
            <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] divide-y divide-black/6 dark:divide-white/6">
              {filteredRelations.map((r) => (
                <div key={r.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium text-[#222222] dark:text-[#ececeb]">
                      {entityMap.get(r.sourceId)?.name}
                    </span>
                    <span className="mx-2 font-mono text-[#ad314d] dark:text-[#f29eb1]">{r.label}</span>
                    <span className="font-medium text-[#222222] dark:text-[#ececeb]">
                      {entityMap.get(r.targetId)?.name}
                    </span>
                  </div>
                  {r.chunk ? (
                    <button
                      type="button"
                      onClick={() =>
                        openEvidence({
                          index: 1,
                          chunkId: r.chunk!.id,
                          documentId: r.chunk!.documentId,
                          documentTitle: r.chunk!.documentTitle,
                          section: r.chunk!.section,
                          page: r.chunk!.page,
                          excerpt: r.chunk!.text,
                          score: r.confidence,
                        })
                      }
                      className="text-[#ad314d] dark:text-[#e57c94] hover:underline cursor-pointer"
                    >
                      Open passage
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          {/* Inspector panel */}
          <aside className="p-4 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] space-y-3">
            {selectedEntity ? (
              <>
                <div>
                  <p className="text-[11px] font-medium text-[#686866] dark:text-[#8b8b87]">
                    {selectedEntity.type}
                  </p>
                  <h2 className="text-base font-semibold text-[#222222] dark:text-[#ececeb] mt-0.5">
                    {selectedEntity.name}
                  </h2>
                  <p className="text-xs text-[#4a4a4a] dark:text-[#a8a8a4] mt-1 leading-relaxed">
                    {selectedEntity.description}
                  </p>
                </div>
                <div className="pt-2 border-t border-black/8 dark:border-white/8 space-y-2.5">
                  <p className="text-[11px] font-medium text-[#686866] dark:text-[#8b8b87]">
                    Connected relationships ({connectedRelations.length})
                  </p>
                  {connectedRelations.map((r) => {
                    const otherId = r.sourceId === selectedEntity.id ? r.targetId : r.sourceId;
                    const other = entityMap.get(otherId);
                    return (
                      <div key={r.id} className="p-2.5 rounded-lg bg-[#fafaf9] dark:bg-[#141416] border border-black/6 dark:border-white/6 space-y-1">
                        <p className="text-xs text-[#222222] dark:text-[#ececeb]">
                          <span className="font-mono text-[11px] text-[#ad314d] dark:text-[#f29eb1]">{r.label}</span>{' '}
                          {other?.name}
                        </p>
                        {r.chunk ? (
                          <button
                            type="button"
                            onClick={() =>
                              openEvidence({
                                index: 1,
                                chunkId: r.chunk!.id,
                                documentId: r.chunk!.documentId,
                                documentTitle: r.chunk!.documentTitle,
                                section: r.chunk!.section,
                                page: r.chunk!.page,
                                excerpt: r.chunk!.text,
                                score: r.confidence,
                              })
                            }
                            className="text-[11px] font-medium text-[#ad314d] dark:text-[#e57c94] hover:underline cursor-pointer"
                          >
                            View supporting excerpt
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="text-xs text-[#686866] dark:text-[#8b8b87] leading-relaxed">
                Select any node or edge to inspect connected concepts and open the verbatim passage supporting each relationship.
              </p>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
