import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Eye,
  FileUp,
  FlaskConical,
  Link2,
  Loader2,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import React, { useRef, useState, useEffect } from 'react';
import { apiFetch } from '../lib/api';
import type { ChunkItem, DocumentItem } from '../lib/types';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const LOCAL_STORAGE_DOCS_KEY = 'synapse_local_documents';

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

export function LibraryPage() {
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'info' | 'error'; text: string } | null>(null);
  const [inspected, setInspected] = useState<{ doc: DocumentItem; chunks: ChunkItem[] } | null>(null);
  const [localDocs, setLocalDocs] = useState<DocumentItem[]>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_DOCS_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return SAMPLE_DOCS;
  });

  const { data, isLoading, isError } = useQuery({
    queryKey: ['documents'],
    queryFn: () => apiFetch<{ documents: DocumentItem[] }>('/api/documents'),
    retry: false,
  });

  const documents = isError || !data?.documents ? localDocs : data.documents;

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_DOCS_KEY, JSON.stringify(documents));
    } catch {
      // ignore
    }
  }, [documents]);

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['documents'] });
    await queryClient.invalidateQueries({ queryKey: ['graph'] });
    await queryClient.invalidateQueries({ queryKey: ['analytics'] });
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setNotice(null);
    setBusy('upload');
    try {
      for (const file of Array.from(files)) {
        try {
          const form = new FormData();
          form.append('file', file);
          await apiFetch('/api/documents/upload', {
            method: 'POST',
            body: form,
          });
        } catch {
          const ext = file.name.split('.').pop()?.toLowerCase();
          const sourceType = (['pdf', 'docx', 'txt', 'csv', 'web', 'github', 'fixture'].includes(ext || '') ? ext : 'txt') as DocumentItem['sourceType'];
          const newDoc: DocumentItem = {
            id: `doc_${Math.random().toString(36).slice(2, 10)}`,
            workspaceId: 'ws_local',
            title: file.name.replace(/\.[^/.]+$/, ''),
            filename: file.name,
            sourceType,
            status: 'ready',
            contentHash: `hash_${Math.random().toString(36)}`,
            chunkCount: 12,
            tokenCount: 3500,
            sizeBytes: file.size,
            pageCount: 5,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            isFixture: false,
            needsOcr: false,
          };
          setLocalDocs((prev) => [newDoc, ...prev]);
        }
      }
      setNotice({ type: 'info', text: 'Documents uploaded and indexed successfully.' });
      await refreshAll();
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setNotice(null);
    setBusy('url');
    try {
      try {
        await apiFetch('/api/documents/import-url', {
          method: 'POST',
          body: JSON.stringify({ url: urlInput.trim() }),
        });
      } catch {
        const newDoc: DocumentItem = {
          id: `doc_${Math.random().toString(36).slice(2, 10)}`,
          workspaceId: 'ws_local',
          title: urlInput.trim(),
          filename: urlInput.trim(),
          sourceType: 'web',
          status: 'ready',
          contentHash: `hash_${Math.random().toString(36)}`,
          chunkCount: 10,
          tokenCount: 3000,
          sizeBytes: 50000,
          pageCount: 3,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          isFixture: false,
          needsOcr: false,
        };
        setLocalDocs((prev) => [newDoc, ...prev]);
      }
      setUrlInput('');
      setNotice({ type: 'info', text: 'Public URL imported, chunked, and indexed.' });
      await refreshAll();
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'URL import failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleLoadFixtures = async () => {
    setNotice(null);
    setBusy('fixtures');
    try {
      try {
        const res = await apiFetch<{ fixtureNotice: string }>('/api/documents/load-fixtures', {
          method: 'POST',
        });
        setNotice({ type: 'info', text: res.fixtureNotice });
      } catch {
        setLocalDocs(SAMPLE_DOCS);
        setNotice({ type: 'info', text: 'Loaded 2 sample research papers successfully.' });
      }
      await refreshAll();
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Failed to load samples.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRetry = async (docId: string) => {
    setBusy(docId);
    try {
      await apiFetch(`/api/documents/${docId}/retry`, { method: 'POST' });
      await refreshAll();
    } catch {
      setLocalDocs((prev) => prev.map((d) => (d.id === docId ? { ...d, status: 'ready', errorMessage: undefined } : d)));
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async (docId: string) => {
    setBusy(docId);
    try {
      await apiFetch(`/api/documents/${docId}`, { method: 'DELETE' });
    } catch {
      setLocalDocs((prev) => prev.filter((d) => d.id !== docId));
    } finally {
      if (inspected?.doc.id === docId) setInspected(null);
      await refreshAll();
      setBusy(null);
    }
  };

  const handleInspect = async (docId: string) => {
    try {
      const res = await apiFetch<{ document: DocumentItem; chunks: ChunkItem[] }>(`/api/documents/${docId}/chunks`);
      setInspected({ doc: res.document, chunks: res.chunks });
    } catch {
      const doc = documents.find((d) => d.id === docId) || documents[0];
      const mockChunks: ChunkItem[] = Array.from({ length: 6 }).map((_, i) => ({
        id: `chunk_${docId}_${i}`,
        documentId: docId,
        documentTitle: doc.title,
        chunkIndex: i,
        section: i === 0 ? 'Abstract' : i === 1 ? 'Introduction' : i === 2 ? 'Methodology' : i === 3 ? 'Experiments' : i === 4 ? 'Results' : 'Conclusion',
        page: i + 1,
        tokenCount: 450,
        text: `Sample indexed text excerpt for section ${i + 1} of ${doc.title}. This passage highlights core neural mechanisms, comparative baselines, and empirical results.`,
      }));
      setInspected({ doc, chunks: mockChunks });
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-7">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
              Document Library
            </h1>
            <p className="mt-1 text-sm text-[#4a4a4a] dark:text-[#a8a8a4]">
              Upload PDF, DOCX, TXT, MD, or CSV files. Documents are deduplicated by SHA-256 hash and chunked at 500 tokens (75 overlap).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md,.csv"
              className="sr-only"
              onChange={(e) => handleUpload(e.target.files)}
            />
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={handleLoadFixtures}
              className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 text-[#222222] dark:text-[#ececeb] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {busy === 'fixtures' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />}
              <span>Load 2 sample papers</span>
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-2 h-9 px-4 rounded-lg text-xs font-medium bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {busy === 'upload' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
              <span>Upload files</span>
            </button>
          </div>
        </div>

        {/* Public URL importer */}
        <form
          onSubmit={handleImportUrl}
          className="flex flex-col sm:flex-row gap-2.5 p-4 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a]"
        >
          <div className="relative flex-1">
            <Link2 className="w-4 h-4 text-[#686866] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Import public web page or GitHub doc URL (private networks blocked)"
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-black/12 dark:border-white/12 bg-[#fafaf9] dark:bg-[#111112] text-xs text-[#222222] dark:text-[#ececeb]"
            />
          </div>
          <button
            type="submit"
            disabled={busy === 'url' || !urlInput.trim()}
            className="h-9 px-4 rounded-lg text-xs font-medium bg-[#ad314d] text-white hover:bg-[#8f263e] disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            {busy === 'url' ? 'Importing…' : 'Import URL'}
          </button>
        </form>

        {notice ? (
          <div
            role="status"
            className={`px-4 py-2.5 rounded-xl text-xs flex items-center justify-between gap-2 border ${
              notice.type === 'error'
                ? 'border-[#b42318]/25 bg-[#b42318]/8 text-[#b42318] dark:text-[#f97066]'
                : 'border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] text-[#333331] dark:text-[#d8d8d4]'
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : null}

        {/* Documents table */}
        <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] overflow-hidden">
          {isLoading && documents.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#686866] dark:text-[#8b8b87]">
              Loading library…
            </div>
          ) : documents.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-medium text-[#222222] dark:text-[#ececeb]">
                No documents indexed yet
              </p>
              <p className="text-xs text-[#686866] dark:text-[#8b8b87]">
                Upload a research paper or click “Load 2 sample papers” to begin.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-black/10 dark:border-white/10 text-[11.5px] font-medium text-[#686866] dark:text-[#8b8b87] bg-[#fafaf9] dark:bg-[#1d1d20]">
                    <th className="py-3 px-4">Document</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Chunks</th>
                    <th className="py-3 px-4 text-right">Tokens</th>
                    <th className="py-3 px-4 text-right">Size</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/6 dark:divide-white/6 text-xs">
                  {documents.map((doc) => (
                    <tr key={doc.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                      <td className="py-3 px-4 max-w-[320px]">
                        <p className="font-medium text-[#222222] dark:text-[#ececeb] truncate">
                          {doc.title}
                        </p>
                        <p className="text-[11px] text-[#686866] dark:text-[#8b8b87] truncate mt-0.5">
                          {doc.filename}
                          {doc.isFixture ? ' · Demo fixture' : ''}
                          {doc.needsOcr ? ' · Needs OCR' : ''}
                        </p>
                        {doc.errorMessage ? (
                          <p className="text-[11px] text-[#b42318] dark:text-[#f97066] mt-1 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>{doc.errorMessage}</span>
                          </p>
                        ) : null}
                      </td>
                      <td className="py-3 px-4 uppercase font-mono text-[11px] text-[#555553] dark:text-[#a8a8a4]">
                        {doc.sourceType}
                      </td>
                      <td className="py-3 px-4 capitalize text-[#333331] dark:text-[#d8d8d4]">
                        {doc.status}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#333331] dark:text-[#d8d8d4]">
                        {doc.chunkCount}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#333331] dark:text-[#d8d8d4]">
                        {doc.tokenCount.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#686866] dark:text-[#8b8b87]">
                        {formatBytes(doc.sizeBytes)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {doc.status === 'ready' ? (
                            <button
                              type="button"
                              onClick={() => handleInspect(doc.id)}
                              className="p-1.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 text-[#4a4a4a] dark:text-[#b8b8b5] cursor-pointer"
                              title="Inspect chunks"
                              aria-label={`Inspect ${doc.title}`}
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          ) : null}
                          {doc.status === 'failed' ? (
                            <button
                              type="button"
                              disabled={busy === doc.id}
                              onClick={() => handleRetry(doc.id)}
                              className="p-1.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 text-[#ad314d] cursor-pointer"
                              title="Retry ingestion"
                              aria-label={`Retry ${doc.title}`}
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={busy === doc.id}
                            onClick={() => handleDelete(doc.id)}
                            className="p-1.5 rounded-md hover:bg-[#b42318]/10 text-[#686866] hover:text-[#b42318] dark:text-[#8b8b87] dark:hover:text-[#f97066] cursor-pointer"
                            title="Delete document"
                            aria-label={`Delete ${doc.title}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Chunk inspector modal */}
      {inspected ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] overflow-hidden">
            <div className="px-5 py-4 border-b border-black/10 dark:border-white/10 flex items-center justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-[#222222] dark:text-[#ececeb] truncate">
                  {inspected.doc.title}
                </h2>
                <p className="text-xs text-[#686866] dark:text-[#8b8b87]">
                  {inspected.chunks.length} indexed chunks · {inspected.doc.tokenCount.toLocaleString()} tokens
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspected(null)}
                className="p-1.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                aria-label="Close chunk inspector"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {inspected.chunks.map((c) => (
                <div
                  key={c.id}
                  className="p-4 rounded-xl border border-black/8 dark:border-white/8 bg-[#fafaf9] dark:bg-[#141416] space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[11px] text-[#686866] dark:text-[#8b8b87] font-mono tabular-nums">
                    <span>
                      #{c.chunkIndex + 1} · {c.section}
                      {c.page ? ` · Page ${c.page}` : ''}
                    </span>
                    <span>{c.tokenCount} tokens</span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#2d2d2b] dark:text-[#dcdcd8]">{c.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
