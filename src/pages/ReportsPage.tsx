import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Printer, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { apiFetch, getAuthHeaders } from '../lib/api';
import type { ReportItem } from '../lib/types';
import { useAppStore } from '../store/useAppStore';

export function ReportsPage() {
  const queryClient = useQueryClient();
  const openEvidence = useAppStore((s) => s.openEvidence);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['reports'],
    queryFn: () => apiFetch<{ reports: ReportItem[] }>('/api/reports'),
  });

  const reports = data?.reports || [];
  const active = reports.find((r) => r.id === selectedId) || reports[0] || null;

  const handleExportMd = async (report: ReportItem) => {
    const res = await fetch(`/api/reports/${report.id}/export`, {
      headers: getAuthHeaders(),
      credentials: 'include',
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `synapse-report-${report.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/reports/${id}`, { method: 'DELETE' });
    if (selectedId === id) setSelectedId(null);
    await queryClient.invalidateQueries({ queryKey: ['reports'] });
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-7">
      <div className="max-w-6xl mx-auto space-y-5">
        <div>
          <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
            Reports
          </h1>
          <p className="mt-1 text-sm text-[#4a4a4a] dark:text-[#a8a8a4]">
            Saved research syntheses with methods, competing evidence, limitations, recommendations, and verified references.
          </p>
        </div>

        {isLoading ? (
          <p className="text-sm text-[#686866]">Loading reports…</p>
        ) : reports.length === 0 ? (
          <div className="p-8 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] text-sm text-[#686866] dark:text-[#8b8b87]">
            No reports generated yet. Run a synthesis from the Research page to save and export structured reports.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-5 items-start">
            <div className="space-y-1.5 no-print">
              {reports.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                    active?.id === r.id
                      ? 'border-[#ad314d]/50 bg-white dark:bg-[#18181a]'
                      : 'border-black/8 dark:border-white/8 hover:bg-white/60 dark:hover:bg-[#18181a]/60'
                  }`}
                >
                  <p className="text-xs font-medium text-[#222222] dark:text-[#ececeb] line-clamp-2">
                    {r.title}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-[#686866] dark:text-[#8b8b87] mt-1">
                    {r.references.length} refs · {new Date(r.createdAt).toLocaleDateString()}
                  </p>
                </button>
              ))}
            </div>

            {active ? (
              <article className="p-6 sm:p-8 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-black/10 dark:border-white/10">
                  <div className="min-w-0">
                    <h2 className="text-xl font-semibold text-[#222222] dark:text-[#ececeb]">
                      {active.title}
                    </h2>
                    <p className="text-xs text-[#686866] dark:text-[#8b8b87] mt-1">
                      Generated {new Date(active.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 no-print">
                    <button
                      type="button"
                      onClick={() => handleExportMd(active)}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Markdown</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(active.id)}
                      className="p-1.5 rounded-lg text-[#686866] hover:text-[#b42318] cursor-pointer"
                      aria-label="Delete report"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <MarkdownRenderer
                  content={active.markdown}
                  citations={active.references}
                  onCitationClick={(c) => openEvidence(c)}
                />
              </article>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
