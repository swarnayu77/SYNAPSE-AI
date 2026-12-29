import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUp,
  Download,
  Link2,
  Loader2,
  Paperclip,
  Printer,
  Square,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EmptyLibraryPrompt } from '../components/EmptyLibraryPrompt';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { apiFetch, streamChat } from '../lib/api';
import {
  cacheConversationMessages,
  cacheWorkspaceList,
  loadWorkspaceDraft,
  readConversationMessages,
  readWorkspaceList,
  saveWorkspaceDraft,
} from '../lib/indexedDb';
import type { ChatMessage, CitationItem, DocumentItem } from '../lib/types';
import { useAppStore } from '../store/useAppStore';

export function ChatPage() {
  const [params] = useSearchParams();
  const initialModeParam = params.get('mode');
  const initialMode: 'chat' | 'search' | 'research' =
    initialModeParam === 'search' ? 'search' : initialModeParam === 'research' ? 'research' : 'chat';

  const queryClient = useQueryClient();
  const {
    user,
    workspace,
    activeConversationId,
    setActiveConversationId,
    selectedDocumentIds,
    toggleSelectedDoc,
    openEvidence,
    geminiConfigured,
  } = useAppStore();

  const [mode, setMode] = useState<'chat' | 'search' | 'research'>(initialMode);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [streamingCitations, setStreamingCitations] = useState<CitationItem[]>([]);
  const [streamingMeta, setStreamingMeta] = useState<{ retrievalMs: number; cacheHit: boolean } | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showUrlModal, setShowUrlModal] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [showSourceFilter, setShowSourceFilter] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialModeParam === 'search') setMode('search');
    else if (initialModeParam === 'research') setMode('research');
  }, [initialModeParam]);

  const { data: docsData } = useQuery({
    queryKey: ['documents', workspace?.id],
    queryFn: async () => {
      try {
        const res = await apiFetch<{ documents: DocumentItem[] }>('/api/documents');
        if (workspace?.id) {
          await cacheWorkspaceList('documents', workspace.id, res.documents || []);
        }
        return res;
      } catch (err) {
        if (workspace?.id) {
          const cached = await readWorkspaceList<DocumentItem>('documents', workspace.id);
          if (cached.length > 0) return { documents: cached };
        }
        throw err;
      }
    },
  });

  const readyDocs = (docsData?.documents || []).filter((d) => d.status === 'ready');

  // Restore composer draft from IndexedDB per workspace
  useEffect(() => {
    let active = true;
    if (!workspace?.id) return;
    loadWorkspaceDraft(workspace.id, 'chat_composer').then((draft) => {
      if (active && draft) setInput(draft);
    });
    return () => {
      active = false;
    };
  }, [workspace?.id]);

  // Persist composer draft to IndexedDB (debounced)
  useEffect(() => {
    if (!workspace?.id) return;
    const t = window.setTimeout(() => {
      saveWorkspaceDraft(workspace.id, 'chat_composer', input);
    }, 350);
    return () => window.clearTimeout(t);
  }, [input, workspace?.id]);

  // Load selected conversation history with IndexedDB offline fallback
  useEffect(() => {
    let cancelled = false;
    if (!activeConversationId) {
      setMessages([]);
      return;
    }
    apiFetch<{ messages: ChatMessage[] }>(`/api/conversations/${activeConversationId}`)
      .then((res) => {
        if (cancelled) return;
        const msgs = res.messages || [];
        setMessages(msgs);
        if (workspace?.id) {
          cacheConversationMessages(workspace.id, activeConversationId, msgs);
        }
      })
      .catch(async () => {
        if (cancelled) return;
        if (workspace?.id) {
          const cached = await readConversationMessages<ChatMessage>(workspace.id, activeConversationId);
          if (cached) {
            setMessages(cached);
            return;
          }
        }
        setMessages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeConversationId, workspace?.id]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingText]);

  const handleSend = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? input).trim();
    if (!q || isStreaming) return;
    setError(null);
    setInput('');
    setIsStreaming(true);
    setStreamingText('');
    setStreamingCitations([]);
    setStreamingMeta(null);

    const optimisticUser: ChatMessage = {
      id: `local_${Date.now()}`,
      conversationId: activeConversationId || 'pending',
      role: 'user',
      content: q,
      mode,
      citations: [],
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    const controller = new AbortController();
    abortRef.current = controller;

    let accText = '';
    try {
      await streamChat(
        {
          conversationId: activeConversationId || undefined,
          query: q,
          mode,
          documentIds: selectedDocumentIds.length > 0 ? selectedDocumentIds : undefined,
        },
        {
          signal: controller.signal,
          onMeta: (meta) => {
            if (!activeConversationId && meta.conversationId) {
              setActiveConversationId(meta.conversationId);
            }
            setStreamingCitations(meta.citations);
            setStreamingMeta({ retrievalMs: meta.retrievalMs, cacheHit: meta.cacheHit });
          },
          onDelta: (delta) => {
            accText += delta;
            setStreamingText(accText);
          },
          onDone: (finalMsg) => {
            setMessages((prev) => {
              const next = [...prev, finalMsg];
              if (workspace?.id && finalMsg.conversationId) {
                cacheConversationMessages(workspace.id, finalMsg.conversationId, next);
              }
              return next;
            });
            setStreamingText('');
            setStreamingCitations([]);
            setIsStreaming(false);
            queryClient.invalidateQueries({ queryKey: ['conversations'] });
            queryClient.invalidateQueries({ queryKey: ['analytics'] });
          },
          onError: (msg) => {
            setError(msg);
            setIsStreaming(false);
          },
        }
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError(err instanceof Error ? err.message : 'Streaming failed.');
      }
      setIsStreaming(false);
    } finally {
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
    if (streamingText) {
      setMessages((prev) => [
        ...prev,
        {
          id: `cancelled_${Date.now()}`,
          conversationId: activeConversationId || 'local',
          role: 'assistant',
          content: `${streamingText}\n\n*(Response cancelled.)*`,
          citations: streamingCitations,
          createdAt: new Date().toISOString(),
        },
      ]);
      setStreamingText('');
    }
  };

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      await apiFetch('/api/documents/upload', { method: 'POST', body: form });
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['graph'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importUrl.trim()) return;
    setUploading(true);
    setError(null);
    try {
      await apiFetch('/api/documents/import-url', {
        method: 'POST',
        body: JSON.stringify({ url: importUrl.trim() }),
      });
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      setImportUrl('');
      setShowUrlModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'URL import failed.');
    } finally {
      setUploading(false);
    }
  };

  const firstName = user?.name?.split(' ')[0];

  const SUGGESTED_PROMPTS = [
    'Which paper reports higher accuracy, and did both evaluate on the same dataset?',
    'Compare the limitations and generalization risks across my uploaded papers.',
    'What chunk size and overlap improved retrieval recall?',
  ];

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Scrollable conversation stage */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="max-w-3xl mx-auto">
          {!geminiConfigured ? (
            <div className="mb-4 p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200">
              GEMINI_API_KEY is not configured in this environment. Hybrid search, uploads, and evaluation still run locally; configure the secret to stream live Gemini answers.
            </div>
          ) : null}

          {messages.length === 0 && !isStreaming ? (
            <div className="py-10 sm:py-16">
              <p className="text-xs text-[#686866] dark:text-[#8b8b87] mb-2">
                {firstName ? `Welcome back, ${firstName}` : 'Synapse AI'}
                {readyDocs.length > 0 ? ` · ${readyDocs.length} indexed source${readyDocs.length === 1 ? '' : 's'}` : ''}
              </p>
              <h1 className="text-3xl sm:text-[34px] font-medium tracking-tight text-[#202020] dark:text-white leading-tight">
                What would you like to discover?
              </h1>
              <p className="mt-2.5 text-sm text-[#4a4a4a] dark:text-[#b2b2ae] max-w-xl leading-relaxed">
                Ask across your uploaded papers in Chat, Search, or Research mode. Every factual claim links back to its exact supporting passage.
              </p>

              {readyDocs.length === 0 ? (
                <EmptyLibraryPrompt
                  title={mode === 'search' ? 'Upload a paper to search your library' : 'Start by adding your papers'}
                  description="Upload a PDF, DOCX, TXT, or CSV file—or load the two clearly labeled sample research papers to test citation lookup and cross-paper comparison right away."
                  resumeLabel={mode === 'search' ? 'search' : undefined}
                />
              ) : (
                <div className="mt-8 grid sm:grid-cols-1 gap-2">
                  {SUGGESTED_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => handleSend(prompt)}
                      className="text-left px-4 py-3 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] hover:border-black/25 dark:hover:border-white/25 transition-colors text-sm text-[#222222] dark:text-[#ececeb] cursor-pointer"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-6 pb-4">
              {messages.map((msg) => (
                <div key={msg.id} className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                  {msg.role === 'user' ? (
                    <div className="max-w-[85%] px-4 py-2.5 rounded-2xl bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] text-sm leading-relaxed">
                      {msg.content}
                    </div>
                  ) : (
                    <article className="w-full p-5 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a]">
                      <MarkdownRenderer
                        content={msg.content}
                        citations={msg.citations}
                        onCitationClick={(c) => openEvidence(c)}
                      />

                      {msg.citations && msg.citations.length > 0 ? (
                        <div className="mt-4 pt-3 border-t border-black/8 dark:border-white/8">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#686866] dark:text-[#8b8b87] mb-2">
                            <span>Sources ({msg.citations.length})</span>
                            <span className="font-mono tabular-nums">
                              {msg.retrievalMs ? `Retrieval ${msg.retrievalMs} ms` : ''}
                              {msg.ttftMs ? ` · TTFT ${msg.ttftMs} ms` : ''}
                              {msg.cacheHit ? ' · Cache hit' : ''}
                              {typeof msg.verifiedCitationsCount === 'number'
                                ? ` · ${msg.verifiedCitationsCount} verified`
                                : ''}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {msg.citations.map((c) => (
                              <button
                                key={c.chunkId}
                                type="button"
                                onClick={() => openEvidence(c)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-black/10 dark:border-white/10 bg-[#fafaf9] dark:bg-[#202024] hover:border-[#ad314d]/50 text-xs text-[#333331] dark:text-[#d8d8d4] transition-colors cursor-pointer max-w-[260px]"
                              >
                                <span className="font-mono text-[#ad314d] dark:text-[#f29eb1] tabular-nums shrink-0">
                                  [{c.index}]
                                </span>
                                <span className="truncate">{c.section}</span>
                              </button>
                            ))}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2 border-t border-black/6 dark:border-white/6 no-print">
                            <span className="text-[11px] font-mono tabular-nums text-[#686866] dark:text-[#8b8b87]">
                              {msg.citations.length} source{msg.citations.length === 1 ? '' : 's'}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  const refs = msg.citations
                                    .map((c) => `[${c.index}] ${c.documentTitle} — ${c.section}${c.page ? `, p. ${c.page}` : ''}`)
                                    .join('\n');
                                  const md = `${msg.content}\n\n---\n### References\n${refs}\n`;
                                  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement('a');
                                  a.href = url;
                                  a.download = `synapse-answer-${msg.id}.md`;
                                  a.click();
                                  URL.revokeObjectURL(url);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[#555553] dark:text-[#a8a8a4] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                <span>Markdown</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => window.print()}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[#555553] dark:text-[#a8a8a4] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                              >
                                <Printer className="w-3 h-3" />
                                <span>PDF</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </article>
                  )}
                </div>
              ))}

              {isStreaming ? (
                <article className="w-full p-5 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a]">
                  {streamingText ? (
                    <MarkdownRenderer
                      content={streamingText}
                      citations={streamingCitations}
                      onCitationClick={(c) => openEvidence(c)}
                    />
                  ) : (
                    <div className="flex items-center gap-2 text-sm text-[#686866] dark:text-[#8b8b87]">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Retrieving passages and drafting cited response…</span>
                    </div>
                  )}
                  {streamingMeta ? (
                    <p className="mt-3 text-[11px] font-mono tabular-nums text-[#686866] dark:text-[#8b8b87]">
                      Retrieved {streamingCitations.length} passages in {streamingMeta.retrievalMs} ms
                      {streamingMeta.cacheHit ? ' (cache hit)' : ''}
                    </p>
                  ) : null}
                </article>
              ) : null}
              <div ref={scrollEndRef} />
            </div>
          )}

          {error ? (
            <div role="alert" className="mt-3 p-3 rounded-xl border border-[#b42318]/25 bg-[#b42318]/8 text-xs text-[#b42318] dark:text-[#f97066] flex items-center justify-between gap-3">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} className="cursor-pointer" aria-label="Dismiss error">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Bottom multiline composer */}
      <div className="border-t border-black/10 dark:border-white/10 bg-[#ececeb]/95 dark:bg-[#111112]/95 px-4 sm:px-6 pt-3 safe-pb shrink-0">
        <div className="max-w-3xl mx-auto">
          {showSourceFilter && readyDocs.length > 0 ? (
            <div className="mb-2.5 p-2.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] flex flex-wrap gap-1.5">
              <span className="text-[11px] text-[#686866] dark:text-[#8b8b87] self-center mr-1">
                Scope:
              </span>
              {readyDocs.map((doc) => {
                const selected = selectedDocumentIds.includes(doc.id);
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => toggleSelectedDoc(doc.id)}
                    className={`px-2.5 py-1 rounded-md text-xs transition-colors cursor-pointer max-w-[240px] truncate border ${
                      selected
                        ? 'bg-[#222222] text-white border-[#222222] dark:bg-[#ececeb] dark:text-[#111112] dark:border-[#ececeb]'
                        : 'bg-transparent text-[#4a4a4a] dark:text-[#b8b8b5] border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                  >
                    {doc.title}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="rounded-2xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#18181a] p-2.5 focus-within:border-black/35 dark:focus-within:border-white/35 transition-colors">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                mode === 'search'
                  ? 'Search across indexed passages…'
                  : mode === 'research'
                  ? 'Ask a multi-document synthesis question…'
                  : 'Ask a question grounded in your papers…'
              }
              aria-label="Ask Synapse AI"
              className="w-full resize-none bg-transparent text-sm text-[#222222] dark:text-[#ececeb] placeholder:text-[#787875] focus:outline-none px-1.5 py-1"
            />

            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".pdf,.docx,.txt,.md,.csv"
                  className="sr-only"
                  onChange={handleAttachFile}
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  className="p-2 rounded-lg text-[#555553] dark:text-[#a8a8a4] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  title="Attach PDF, DOCX, TXT, or CSV"
                  aria-label="Attach document"
                >
                  {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Paperclip className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setShowUrlModal(true)}
                  className="p-2 rounded-lg text-[#555553] dark:text-[#a8a8a4] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  title="Import public web page or GitHub doc"
                  aria-label="Import URL"
                >
                  <Link2 className="w-4 h-4" />
                </button>

                <div className="h-4 w-px bg-black/10 dark:bg-white/10 mx-1" aria-hidden="true" />

                <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#f4f4f2] dark:bg-[#232327]">
                  {(['chat', 'search', 'research'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                        mode === m
                          ? 'bg-white dark:bg-[#141416] text-[#222222] dark:text-white shadow-sm'
                          : 'text-[#686866] dark:text-[#989894] hover:text-[#222222] dark:hover:text-white'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                {readyDocs.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowSourceFilter((v) => !v)}
                    className="px-2 py-1 rounded-md text-xs text-[#555553] dark:text-[#a8a8a4] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer whitespace-nowrap"
                  >
                    {selectedDocumentIds.length > 0
                      ? `${selectedDocumentIds.length} selected`
                      : `All (${readyDocs.length})`}
                  </button>
                ) : null}
              </div>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-[#ad314d] text-white hover:bg-[#8f263e] transition-colors cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!input.trim()}
                  onClick={() => handleSend()}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] hover:opacity-90 disabled:opacity-35 transition-opacity cursor-pointer"
                  aria-label="Send message"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {workspace?.settings.discloseExternalSend ? (
            <p className="mt-1.5 text-[11px] text-center text-[#686866] dark:text-[#80807c]">
              Selected excerpts matching your query are sent server-side to Gemini when generating an answer.
            </p>
          ) : null}
        </div>
      </div>

      {/* URL Import Dialog */}
      {showUrlModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs">
          <form
            onSubmit={handleImportUrl}
            className="w-full max-w-md p-6 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#222222] dark:text-[#ececeb]">
                Import public URL
              </h2>
              <button
                type="button"
                onClick={() => setShowUrlModal(false)}
                className="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#4a4a4a] dark:text-[#a8a8a4] leading-relaxed">
              Paste a public web page or GitHub documentation URL. Private and local network addresses are blocked.
            </p>
            <input
              type="url"
              required
              value={importUrl}
              onChange={(e) => setImportUrl(e.target.value)}
              placeholder="https://github.com/org/repo/blob/main/README.md"
              className="w-full h-10 px-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowUrlModal(false)}
                className="px-3.5 py-2 rounded-lg text-xs font-medium text-[#4a4a4a] dark:text-[#b8b8b5] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {uploading ? 'Importing…' : 'Import'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
