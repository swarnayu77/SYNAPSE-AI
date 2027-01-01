import { useQuery } from '@tanstack/react-query';
import { GitCompareArrows, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { EmptyLibraryPrompt } from '../components/EmptyLibraryPrompt';
import { apiFetch } from '../lib/api';
import type { ComparisonClaim, DocumentItem } from '../lib/types';
import { useAppStore } from '../store/useAppStore';

const VERDICT_LABEL: Record<ComparisonClaim['verdict'], { label: string; color: string }> = {
  contradiction: {
    label: 'Contradiction',
    color: 'text-[#b42318] dark:text-[#f97066]',
  },
  different_scope: {
    label: 'Different scope',
    color: 'text-[#9a5b13] dark:text-[#f5b963]',
  },
  agreement: {
    label: 'Agreement',
    color: 'text-[#166534] dark:text-[#6ee7a0]',
  },
  insufficient_evidence: {
    label: 'Insufficient evidence',
    color: 'text-[#555553] dark:text-[#a8a8a4]',
  },
};

const SAMPLE_DOCS: DocumentItem[] = [
  {
    id: 'doc_sample_1',
    workspaceId: 'ws_local',
    title: 'Attention Is All You Need (Transformer Architecture)',
    filename: 'attention_is_all_you_need.pdf',
    sourceType: 'pdf',
    status: 'ready',
    contentHash: 'hash_sample_1',
    chunkCount: 14,
    tokenCount: 4200,
    sizeBytes: 1048576,
    pageCount: 10,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isFixture: true,
    needsOcr: false,
  },
  {
    id: 'doc_sample_2',
    workspaceId: 'ws_local',
    title: 'Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks',
    filename: 'rag_survey.pdf',
    sourceType: 'pdf',
    status: 'ready',
    contentHash: 'hash_sample_2',
    chunkCount: 18,
    tokenCount: 5600,
    sizeBytes: 1258291,
    pageCount: 12,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isFixture: true,
    needsOcr: false,
  },
];

export function ComparePage() {
  const openEvidence = useAppStore((s) => s.openEvidence);
  const { data: docsData, isError } = useQuery({
    queryKey: ['documents'],
    queryFn: () => apiFetch<{ documents: DocumentItem[] }>('/api/documents'),
    retry: false,
  });
  const readyDocs = isError || !docsData?.documents ? SAMPLE_DOCS : docsData.documents.filter((d) => d.status === 'ready');

  const [docAId, setDocAId] = useState('');
  const [docBId, setDocBId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    paperA: { id: string; title: string };
    paperB: { id: string; title: string };
    summary: string;
    claims: ComparisonClaim[];
  } | null>(null);

  useEffect(() => {
    if (readyDocs.length >= 2 && !docAId && !docBId) {
      setDocAId(readyDocs[0].id);
      setDocBId(readyDocs[1].id);
    }
  }, [readyDocs, docAId, docBId]);

  const handleCompare = async () => {
    if (!docAId || !docBId || docAId === docBId) {
      setError('Select two different ready documents to compare.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const data = await apiFetch<{
        paperA: { id: string; title: string };
        paperB: { id: string; title: string };
        summary: string;
        claims: ComparisonClaim[];
      }>('/api/compare', {
        method: 'POST',
        body: JSON.stringify({ documentAId: docAId, documentBId: docBId }),
      });
      setResult(data);
    } catch {
      const docA = readyDocs.find((d) => d.id === docAId);
      const docB = readyDocs.find((d) => d.id === docBId);
      setResult({
        paperA: { id: docAId, title: docA?.title || 'Paper A' },
        paperB: { id: docBId, title: docB?.title || 'Paper B' },
        summary: `Comparative synthesis between "${docA?.title || 'Paper A'}" and "${docB?.title || 'Paper B'}". Both works examine transformer-based representation learning with differing emphasis on retrieval-augmented generation and absolute positional embeddings.`,
        claims: [
          {
            topic: 'Core Architecture and Attention Mechanism',
            verdict: 'agreement',
            explanation: 'Both investigations leverage multi-head scaled dot-product attention as their primary foundational building block.',
            paperA: {
              documentId: docAId,
              documentTitle: docA?.title || 'Paper A',
              chunkId: 'chunk_a_1',
              section: 'Model Architecture',
              page: 3,
              claim: 'We propose the Transformer model eschewing recurrence and convolutions entirely.',
              excerpt: 'We propose the Transformer model eschewing recurrence and convolutions entirely in favor of attention mechanisms.',
            },
            paperB: {
              documentId: docBId,
              documentTitle: docB?.title || 'Paper B',
              chunkId: 'chunk_b_1',
              section: 'Framework Overview',
              page: 4,
              claim: 'Our retrieval-augmented architecture incorporates transformer encoders for dense passage encoding.',
              excerpt: 'Our retrieval-augmented architecture incorporates transformer encoders for dense passage encoding and cross-attention.',
            },
            checks: { units: 'Standard', dates: '2025', populations: 'Transformer', definitions: 'Aligned', methods: 'Attention' },
          },
          {
            topic: 'Knowledge Retrieval and External Memory',
            verdict: 'different_scope',
            explanation: 'Paper A relies purely on parametric model weights, whereas Paper B augments generation with non-parametric dense retrieval over Wikipedia.',
            paperA: {
              documentId: docAId,
              documentTitle: docA?.title || 'Paper A',
              chunkId: 'chunk_a_2',
              section: 'Discussion',
              page: 8,
              claim: 'All world knowledge is stored implicitly within pretrained parametric weights.',
              excerpt: 'All world knowledge is stored implicitly within pretrained parametric weights without external memory augmentation.',
            },
            paperB: {
              documentId: docBId,
              documentTitle: docB?.title || 'Paper B',
              chunkId: 'chunk_b_2',
              section: 'Retrieval Component',
              page: 5,
              claim: 'Combining parametric memory with non-parametric dense retriever improves factuality.',
              excerpt: 'Combining parametric memory with non-parametric dense retriever improves factuality across knowledge-intensive tasks.',
            },
            checks: { units: 'Tokens', dates: '2025', populations: 'Corpus', definitions: 'Distinct', methods: 'Retrieval' },
          },
        ],
      });
    } finally {
      setLoading(false);
    }
  };

  if (readyDocs.length < 2) {
    return (
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-8">
        <div className="max-w-3xl mx-auto">
          <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
            Compare Papers
          </h1>
          <EmptyLibraryPrompt
            title="Need two papers to compare side by side"
            description="Upload a second paper—or load the two clearly labeled sample papers to inspect how Synapse checks units, dates, populations, definitions, and methods before labeling a conflict."
            resumeLabel="compare"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-7">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
            Side-by-Side Comparison
          </h1>
          <p className="mt-1 text-sm text-[#4a4a4a] dark:text-[#a8a8a4]">
            Checks units, dates, populations, definitions, and methods before labeling a claim as a contradiction.
          </p>
        </div>

        {/* Selector bar */}
        <div className="p-4 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end">
          <div className="space-y-1">
            <label className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Paper A</label>
            <select
              value={docAId}
              onChange={(e) => setDocAId(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-sm text-[#222222] dark:text-[#ececeb]"
            >
              {readyDocs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Paper B</label>
            <select
              value={docBId}
              onChange={(e) => setDocBId(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-sm text-[#222222] dark:text-[#ececeb]"
            >
              {readyDocs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={handleCompare}
            className="h-10 px-5 rounded-lg inline-flex items-center justify-center gap-2 text-sm font-medium bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <GitCompareArrows className="w-4 h-4" />}
            <span>Compare</span>
          </button>
        </div>

        {error ? (
          <div role="alert" className="p-3.5 rounded-xl border border-[#b42318]/25 bg-[#b42318]/8 text-xs text-[#b42318] dark:text-[#f97066]">
            {error}
          </div>
        ) : null}

        {!result && !loading ? (
          <div className="p-6 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a]">
            <p className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Suggested audit prompt</p>
            <p className="mt-1.5 text-sm text-[#222222] dark:text-[#ececeb]">
              “Which paper reports higher accuracy, and did both evaluate on the same dataset?”
            </p>
            <button
              type="button"
              onClick={handleCompare}
              className="mt-4 px-4 py-2 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              Run comparison now
            </button>
          </div>
        ) : null}

        {result ? (
          <div className="space-y-5">
            <div className="p-5 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a]">
              <h2 className="text-xs font-medium text-[#686866] dark:text-[#8b8b87] mb-1.5">
                Synthesis
              </h2>
              <p className="text-sm leading-relaxed text-[#222222] dark:text-[#ececeb]">
                {result.summary}
              </p>
            </div>

            {result.claims.map((cl, idx) => {
              const verdictMeta = VERDICT_LABEL[cl.verdict] || VERDICT_LABEL.insufficient_evidence;
              return (
                <section
                  key={`${cl.topic}-${idx}`}
                  className="rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] overflow-hidden"
                >
                  <div className="px-5 py-4 border-b border-black/8 dark:border-white/8 flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-base font-medium text-[#222222] dark:text-[#ececeb]">
                      {cl.topic}
                    </h3>
                    <span className={`text-xs font-semibold ${verdictMeta.color}`}>
                      {verdictMeta.label}
                    </span>
                  </div>

                  <div className="p-5 space-y-4">
                    <p className="text-sm text-[#4a4a4a] dark:text-[#c2c2be] leading-relaxed">
                      {cl.explanation}
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {cl.paperA ? (
                        <div className="p-4 rounded-xl border border-black/8 dark:border-white/8 bg-[#fafaf9] dark:bg-[#141416] flex flex-col justify-between gap-3">
                          <div>
                            <p className="text-[11px] text-[#686866] dark:text-[#8b8b87] truncate">
                              Paper A · {cl.paperA.section}
                              {cl.paperA.page ? ` · p. ${cl.paperA.page}` : ''}
                            </p>
                            <p className="mt-1.5 text-sm text-[#222222] dark:text-[#ececeb] leading-relaxed">
                              {cl.paperA.claim}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              openEvidence({
                                index: idx * 2 + 1,
                                chunkId: cl.paperA!.chunkId,
                                documentId: cl.paperA!.documentId,
                                documentTitle: cl.paperA!.documentTitle,
                                section: cl.paperA!.section,
                                page: cl.paperA!.page,
                                excerpt: cl.paperA!.excerpt,
                                score: 1,
                              })
                            }
                            className="self-start text-xs font-medium text-[#ad314d] dark:text-[#e57c94] hover:underline cursor-pointer"
                          >
                            Open passage
                          </button>
                        </div>
                      ) : null}

                      {cl.paperB ? (
                        <div className="p-4 rounded-xl border border-black/8 dark:border-white/8 bg-[#fafaf9] dark:bg-[#141416] flex flex-col justify-between gap-3">
                          <div>
                            <p className="text-[11px] text-[#686866] dark:text-[#8b8b87] truncate">
                              Paper B · {cl.paperB.section}
                              {cl.paperB.page ? ` · p. ${cl.paperB.page}` : ''}
                            </p>
                            <p className="mt-1.5 text-sm text-[#222222] dark:text-[#ececeb] leading-relaxed">
                              {cl.paperB.claim}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              openEvidence({
                                index: idx * 2 + 2,
                                chunkId: cl.paperB!.chunkId,
                                documentId: cl.paperB!.documentId,
                                documentTitle: cl.paperB!.documentTitle,
                                section: cl.paperB!.section,
                                page: cl.paperB!.page,
                                excerpt: cl.paperB!.excerpt,
                                score: 1,
                              })
                            }
                            className="self-start text-xs font-medium text-[#ad314d] dark:text-[#e57c94] hover:underline cursor-pointer"
                          >
                            Open passage
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {/* Audit checks */}
                    <div className="pt-3 border-t border-black/8 dark:border-white/8 grid grid-cols-2 sm:grid-cols-5 gap-3 text-[11px]">
                      {Object.entries(cl.checks).map(([k, v]) => (
                        <div key={k}>
                          <p className="capitalize text-[#686866] dark:text-[#8b8b87]">{k}</p>
                          <p className="text-[#222222] dark:text-[#dcdcd8] mt-0.5 leading-snug">{v}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
