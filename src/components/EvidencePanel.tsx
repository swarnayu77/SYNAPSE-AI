import { ExternalLink, FileText, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export function EvidencePanel() {
  const { activeEvidence, evidenceOpen, closeEvidence } = useAppStore();

  if (!evidenceOpen || !activeEvidence) return null;

  const safeUrl =
    activeEvidence.sourceUrl &&
    (activeEvidence.sourceUrl.startsWith('https://') || activeEvidence.sourceUrl.startsWith('http://'))
      ? activeEvidence.sourceUrl
      : null;

  return (
    <>
      {/* Mobile backdrop */}
      <div
        className="fixed inset-0 z-30 bg-black/30 lg:hidden"
        onClick={closeEvidence}
        aria-hidden="true"
      />
      <aside
        aria-label="Supporting evidence passage"
        className="fixed right-0 top-0 bottom-0 z-40 w-[min(380px,92vw)] lg:static lg:z-auto lg:w-[360px] shrink-0 flex flex-col border-l border-black/10 dark:border-white/10 bg-[#fafaf9] dark:bg-[#161618] h-full"
      >
        <div className="flex items-center justify-between px-4 h-14 border-b border-black/10 dark:border-white/10 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center justify-center px-1.5 h-5 rounded text-xs font-mono font-medium bg-[#ad314d]/10 text-[#ad314d] dark:bg-[#d95d7a]/20 dark:text-[#f29eb1] tabular-nums">
              [{activeEvidence.index}]
            </span>
            <h2 className="text-sm font-medium text-[#222222] dark:text-[#ececeb] truncate">
              Supporting Passage
            </h2>
          </div>
          <button
            type="button"
            onClick={closeEvidence}
            className="p-1.5 rounded-lg text-[#555553] dark:text-[#a8a8a4] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Close evidence panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs text-[#686866] dark:text-[#8b8b87]">
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{activeEvidence.section}</span>
              {activeEvidence.page ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums shrink-0">Page {activeEvidence.page}</span>
                </>
              ) : null}
            </div>
            <h3 className="text-sm font-semibold text-[#222222] dark:text-[#ececeb] leading-snug">
              {activeEvidence.documentTitle}
            </h3>
          </div>

          <div className="p-4 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1e1e21]">
            <p className="text-[13.5px] leading-relaxed text-[#2d2d2b] dark:text-[#dededb] whitespace-pre-wrap">
              {activeEvidence.excerpt}
            </p>
          </div>

          <div className="flex items-center justify-between text-xs text-[#686866] dark:text-[#8b8b87] pt-1 border-t border-black/8 dark:border-white/8">
            <span>Relevance score</span>
            <span className="font-mono tabular-nums text-[#222222] dark:text-[#ececeb]">
              {activeEvidence.score.toFixed(3)}
            </span>
          </div>

          {safeUrl ? (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 text-xs font-medium text-[#ad314d] dark:text-[#e57c94] hover:underline"
            >
              <span>Open original source link</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          ) : null}
        </div>
      </aside>
    </>
  );
}
