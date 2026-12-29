import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Play } from 'lucide-react';
import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../lib/api';
import type { AnalyticsResponse } from '../lib/types';

export function AnalyticsPage() {
  const queryClient = useQueryClient();
  const [runningEval, setRunningEval] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['analytics'],
    queryFn: () => apiFetch<AnalyticsResponse>('/api/analytics'),
  });

  const handleRunEval = async () => {
    setEvalError(null);
    setRunningEval(true);
    try {
      await apiFetch('/api/evaluation/run', { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: ['analytics'] });
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Evaluation failed.');
    } finally {
      setRunningEval(false);
    }
  };

  if (isLoading || !data) {
    return (
      <div className="flex-1 p-8 text-sm text-[#686866] dark:text-[#8b8b87]">
        Loading real workspace telemetry…
      </div>
    );
  }

  const s = data.summary;
  const latestEval = data.evalRuns[0] || null;
  const fmtMs = (val: number | null) => (val === null ? 'Unavailable' : `${val} ms`);

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-7">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
              Analytics &amp; Evaluation
            </h1>
            <p className="mt-1 text-sm text-[#4a4a4a] dark:text-[#a8a8a4]">
              Measured telemetry only. Retrieval and generation timings are separated; missing observations display as Unavailable.
            </p>
          </div>
          <button
            type="button"
            disabled={runningEval}
            onClick={handleRunEval}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-lg text-xs font-medium bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {runningEval ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>Run retrieval benchmark</span>
          </button>
        </div>

        {evalError ? (
          <p className="text-xs text-[#b42318] dark:text-[#f97066] bg-[#b42318]/8 px-3 py-2 rounded-lg">
            {evalError}
          </p>
        ) : null}

        {/* Real summary metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[
            { label: 'Ready documents', value: s.documentCount.toString(), sub: `${s.chunkCount} chunks` },
            { label: 'Indexed tokens', value: s.indexedTokens.toLocaleString(), sub: `${s.graphNodes} nodes / ${s.graphEdges} edges` },
            { label: 'Retrieval p50 / p95', value: `${fmtMs(s.retrievalP50Ms)}`, sub: `p95: ${fmtMs(s.retrievalP95Ms)}` },
            { label: 'Avg TTFT / Gen', value: `${fmtMs(s.avgTtftMs)}`, sub: `Total gen: ${fmtMs(s.avgGenerationMs)}` },
            { label: 'Cache hits', value: `${s.cacheHits}`, sub: `of ${s.totalRequests} requests` },
            { label: 'Input tokens', value: s.totalInputTokens.toLocaleString(), sub: 'server-logged' },
            { label: 'Output tokens', value: s.totalOutputTokens.toLocaleString(), sub: 'server-logged' },
            {
              label: 'Est. cost (INR)',
              value: `₹${s.estimatedCostInr.toFixed(2)}`,
              sub: `of ₹${s.monthlyBudgetInr} monthly target`,
            },
          ].map((stat) => (
            <div
              key={stat.label}
              className="p-4 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a]"
            >
              <p className="text-[11.5px] text-[#686866] dark:text-[#8b8b87]">{stat.label}</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#222222] dark:text-[#ececeb]">
                {stat.value}
              </p>
              <p className="mt-0.5 text-[11px] font-mono tabular-nums text-[#686866] dark:text-[#8b8b87]">
                {stat.sub}
              </p>
            </div>
          ))}
        </div>

        {/* Retrieval vs Generation Latency Chart */}
        <section className="p-5 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a]">
          <h2 className="text-sm font-medium text-[#222222] dark:text-[#ececeb] mb-4">
            Recent request latency (retrieval vs. generation, ms)
          </h2>
          {data.recentEvents.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#686866] dark:text-[#8b8b87]">
              No requests measured yet. Run a search or chat query to populate real telemetry.
            </p>
          ) : (
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.recentEvents.map((e, i) => ({ ...e, idx: `#${i + 1} ${e.kind}` }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,124,0.18)" />
                  <XAxis dataKey="idx" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="retrievalMs" name="Retrieval (ms)" fill="#ad314d" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="generationMs" name="Generation (ms)" fill="#4a4a4a" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* Retrieval Benchmark Comparison */}
        <section className="p-5 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-medium text-[#222222] dark:text-[#ececeb]">
              Retrieval evaluation (BM25 vs. Dense vs. Hybrid vs. Reranked vs. Graph)
            </h2>
            {latestEval ? (
              <span className="text-[11px] font-mono tabular-nums text-[#686866] dark:text-[#8b8b87]">
                {latestEval.config}
              </span>
            ) : null}
          </div>

          {!latestEval ? (
            <p className="py-8 text-center text-xs text-[#686866] dark:text-[#8b8b87]">
              Click “Run retrieval benchmark” to evaluate all five strategies on the labeled fixture queries.
            </p>
          ) : (
            <>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={latestEval.methods}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,124,0.18)" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis domain={[0, 1]} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="precisionAt5" name="Precision@5" fill="#ad314d" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="recallAt5" name="Recall@5" fill="#8d4f8a" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="mrr" name="MRR" fill="#d84736" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="ndcgAt5" name="nDCG@5" fill="#2c7a5b" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-black/10 dark:border-white/10 text-[#686866] dark:text-[#8b8b87]">
                      <th className="py-2 pr-4">Strategy</th>
                      <th className="py-2 px-3 text-right">P@5</th>
                      <th className="py-2 px-3 text-right">R@5</th>
                      <th className="py-2 px-3 text-right">MRR</th>
                      <th className="py-2 px-3 text-right">nDCG@5</th>
                      <th className="py-2 pl-3 text-right">Avg latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/6 dark:divide-white/6 font-mono tabular-nums">
                    {latestEval.methods.map((m) => (
                      <tr key={m.name}>
                        <td className="py-2 pr-4 font-sans font-medium capitalize text-[#222222] dark:text-[#ececeb]">
                          {m.name}
                        </td>
                        <td className="py-2 px-3 text-right">{m.precisionAt5.toFixed(3)}</td>
                        <td className="py-2 px-3 text-right">{m.recallAt5.toFixed(3)}</td>
                        <td className="py-2 px-3 text-right">{m.mrr.toFixed(3)}</td>
                        <td className="py-2 px-3 text-right">{m.ndcgAt5.toFixed(3)}</td>
                        <td className="py-2 pl-3 text-right">{m.avgLatencyMs.toFixed(1)} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
