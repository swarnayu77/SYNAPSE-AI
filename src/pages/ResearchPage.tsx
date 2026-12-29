import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileText, Loader2, Play, Plus, Trash2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import type { DocumentItem, ReportItem, ResearchSession } from '../lib/types';
import { useAppStore } from '../store/useAppStore';

export function ResearchPage() {
  const queryClient = useQueryClient();
  const webSearchConfigured = useAppStore((s) => s.webSearchConfigured);
  const webSearchProvider = useAppStore((s) => s.webSearchProvider);
  const [query, setQuery] = useState(
    'Compare sparse attention and dense sliding-window retrieval: which achieves higher accuracy, on which datasets, and what limitations remain?'
  );
  const [planSteps, setPlanSteps] = useState<string[]>([
    'Retrieve top passages via hybrid search and Reciprocal Rank Fusion',
    'Cross-check datasets, populations, and metrics via knowledge graph',
    'Synthesize competing evidence, limitations, and recommendations',
    'Verify citations strictly against retrieved excerpts and save report',
  ]);
  const [newStep, setNewStep] = useState('');
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);
  const [webApproved, setWebApproved] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: docsData } = useQuery({
    queryKey: ['documents'],
    queryFn: () => apiFetch<{ documents: DocumentItem[] }>('/api/documents'),
  });

  const { data: sessionsData } = useQuery({
    queryKey: ['research'],
    queryFn: () => apiFetch<{ sessions: ResearchSession[] }>('/api/research'),
  });

  const readyDocs = (docsData?.documents || []).filter((d) => d.status === 'ready');
  const sessions = sessionsData?.sessions || [];

  const handleRun = async () => {
    if (!query.trim()) return;
    setError(null);
    setRunning(true);
    try {
      await apiFetch<{ session: ResearchSession; report: ReportItem }>('/api/research', {
        method: 'POST',
        body: JSON.stringify({
          query: query.trim(),
          plan: planSteps.filter(Boolean),
          selectedDocumentIds: selectedDocs,
          webSearchApproved: webApproved,
        }),
      });
      await queryClient.invalidateQueries({ queryKey: ['research'] });
      await queryClient.invalidateQueries({ queryKey: ['reports'] });
      await queryClient.invalidateQueries({ queryKey: ['analytics'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Research run failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-7">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
            Guided Research
          </h1>
          <p className="mt-1 text-sm text-[#4a4a4a] dark:text-[#a8a8a4]">
            Edit the research plan, select library sources, and generate a citation-verified report. Internal reasoning remains private.
          </p>
        </div>

        <section className="p-6 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] space-y-5">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Research question</label>
            <textarea
              rows={2}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full p-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-sm text-[#222222] dark:text-[#ececeb]"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Editable plan</label>
            <div className="space-y-1.5">
              {planSteps.map((step, i) => (
                <div key={`${i}-${step.slice(0, 8)}`} className="flex items-center gap-2">
                  <span className="text-xs font-mono text-[#686866] w-5 tabular-nums">{i + 1}.</span>
                  <input
                    type="text"
                    value={step}
                    onChange={(e) =>
                      setPlanSteps((prev) => prev.map((s, idx) => (idx === i ? e.target.value : s)))
                    }
                    className="flex-1 h-9 px-3 rounded-lg border border-black/10 dark:border-white/10 bg-[#fafaf9] dark:bg-[#111112] text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setPlanSteps((prev) => prev.filter((_, idx) => idx !== i))}
                    className="p-1.5 text-[#686866] hover:text-[#b42318] cursor-pointer"
                    aria-label="Remove step"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={newStep}
                  onChange={(e) => setNewStep(e.target.value)}
                  placeholder="Add a step to the research plan…"
                  className="flex-1 h-8 px-3 rounded-lg border border-black/10 dark:border-white/10 bg-[#fafaf9] dark:bg-[#111112] text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (newStep.trim()) {
                      setPlanSteps((prev) => [...prev, newStep.trim()]);
                      setNewStep('');
                    }
                  }}
                  className="h-8 px-3 rounded-lg border border-black/15 dark:border-white/15 text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </div>
          </div>

          {readyDocs.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">
                Sources ({selectedDocs.length === 0 ? 'all ready documents' : `${selectedDocs.length} selected`})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {readyDocs.map((d) => {
                  const active = selectedDocs.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() =>
                        setSelectedDocs((prev) =>
                          prev.includes(d.id) ? prev.filter((id) => id !== d.id) : [...prev, d.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-md text-xs border cursor-pointer max-w-[260px] truncate ${
                        active
                          ? 'bg-[#222222] text-white border-[#222222] dark:bg-[#ececeb] dark:text-[#111112]'
                          : 'border-black/12 dark:border-white/12 text-[#4a4a4a] dark:text-[#b8b8b5]'
                      }`}
                    >
                      {d.title}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-black/8 dark:border-white/8">
            <label className="inline-flex items-center gap-2 text-xs text-[#4a4a4a] dark:text-[#b8b8b5]">
              <input
                type="checkbox"
                disabled={!webSearchConfigured}
                checked={webApproved && webSearchConfigured}
                onChange={(e) => setWebApproved(e.target.checked)}
              />
              <span>
                {webSearchConfigured
                  ? webSearchProvider === 'gemini-google-search'
                    ? 'Include live web search (Gemini Google Search grounding)'
                    : 'Include live web search (Tavily)'
                  : 'Library-only research (no web search provider available)'}
              </span>
            </label>

            <button
              type="button"
              disabled={running || !query.trim()}
              onClick={handleRun}
              className="inline-flex items-center gap-2 h-9 px-4 rounded-lg text-xs font-medium bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>{running ? 'Running synthesis…' : 'Start research'}</span>
            </button>
          </div>
          {error ? <p className="text-xs text-[#b42318] dark:text-[#f97066]">{error}</p> : null}
        </section>

        {/* Session history */}
        <div className="space-y-3">
          <h2 className="text-sm font-medium text-[#222222] dark:text-[#ececeb]">Recent runs</h2>
          {sessions.length === 0 ? (
            <p className="text-xs text-[#686866] dark:text-[#8b8b87]">No research sessions run yet.</p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                className="p-5 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-[#222222] dark:text-[#ececeb]">{s.query}</p>
                    <p className="text-[11px] font-mono tabular-nums text-[#686866] dark:text-[#8b8b87] mt-0.5">
                      {s.status} · {s.elapsedMs} ms · {s.evidenceChunkIds.length} evidence chunks
                    </p>
                  </div>
                  {s.reportId ? (
                    <Link
                      to="/reports"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#ad314d] dark:text-[#e57c94] hover:underline"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Open report</span>
                    </Link>
                  ) : null}
                </div>
                <div className="space-y-1.5 pt-2 border-t border-black/8 dark:border-white/8">
                  {s.steps.map((st) => (
                    <div key={st.id} className="flex items-start justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2">
                        {st.status === 'completed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#166534] dark:text-[#6ee7a0] shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-[#b42318] dark:text-[#f97066] shrink-0" />
                        )}
                        <span className="text-[#222222] dark:text-[#ececeb]">{st.label}</span>
                      </div>
                      <span className="font-mono tabular-nums text-[#686866] shrink-0">{st.elapsedMs} ms</span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
