import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import type { CitationItem } from '../lib/types';

interface MarkdownRendererProps {
  content: string;
  citations?: CitationItem[];
  onCitationClick?: (citation: CitationItem) => void;
}

/**
 * Safely renders Markdown, GFM tables, KaTeX math, and clickable inline [n] citation links.
 * Rejects unsafe URL schemes and never uses raw HTML injection.
 */
export function MarkdownRenderer({ content, citations = [], onCitationClick }: MarkdownRendererProps) {
  const citationMap = React.useMemo(() => {
    const map = new Map<number, CitationItem>();
    for (const c of citations) map.set(c.index, c);
    return map;
  }, [citations]);

  // Turn verified [n] tokens into custom safe anchor links handled by the `a` component override
  const processed = React.useMemo(() => {
    if (!citations.length) return content;
    return content.replace(/\[(\d+)\]/g, (match, numStr) => {
      const n = Number(numStr);
      if (citationMap.has(n)) {
        return `[${n}](#synapse-cite-${n})`;
      }
      return match;
    });
  }, [content, citations.length, citationMap]);

  return (
    <div className="synapse-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          a: ({ href, children }) => {
            if (href && href.startsWith('#synapse-cite-')) {
              const idx = Number(href.replace('#synapse-cite-', ''));
              const item = citationMap.get(idx);
              if (item) {
                return (
                  <button
                    type="button"
                    onClick={() => onCitationClick?.(item)}
                    className="inline-flex items-center justify-center min-w-[1.35rem] h-[1.25rem] px-1 mx-0.5 -translate-y-[1px] rounded text-[11px] font-mono font-medium bg-[#ad314d]/10 text-[#ad314d] dark:bg-[#d95d7a]/20 dark:text-[#f29eb1] hover:bg-[#ad314d] hover:text-white dark:hover:bg-[#d95d7a] dark:hover:text-[#111112] transition-colors cursor-pointer tabular-nums"
                    title={`${item.documentTitle} — ${item.section}${item.page ? `, p. ${item.page}` : ''}`}
                    aria-label={`Open citation ${idx}: ${item.documentTitle}`}
                  >
                    {idx}
                  </button>
                );
              }
            }
            const safeHref =
              href && (href.startsWith('https://') || href.startsWith('http://') || href.startsWith('/'))
                ? href
                : '#';
            return (
              <a
                href={safeHref}
                target={safeHref.startsWith('http') ? '_blank' : undefined}
                rel={safeHref.startsWith('http') ? 'noopener noreferrer' : undefined}
                className="text-[#ad314d] dark:text-[#e57c94] underline underline-offset-2 hover:opacity-80"
              >
                {children}
              </a>
            );
          },
          table: ({ children }) => (
            <div className="overflow-x-auto my-3 border border-black/10 dark:border-white/10 rounded-lg">
              <table className="!my-0">{children}</table>
            </div>
          ),
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
}
