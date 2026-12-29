import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import type { ConversationItem } from '../lib/types';
import { useAppStore } from '../store/useAppStore';

export function HistoryPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setActiveConversationId = useAppStore((s) => s.setActiveConversationId);
  const [filter, setFilter] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['conversations'],
    queryFn: () => apiFetch<{ conversations: ConversationItem[] }>('/api/conversations'),
  });

  const filtered = (data?.conversations || []).filter((c) =>
    c.title.toLowerCase().includes(filter.trim().toLowerCase())
  );

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/conversations/${id}`, { method: 'DELETE' });
    await queryClient.invalidateQueries({ queryKey: ['conversations'] });
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-7">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
              Conversation History
            </h1>
            <p className="mt-1 text-sm text-[#4a4a4a] dark:text-[#a8a8a4]">
              Reopen past cited sessions or remove conversations from your workspace.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#686866] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search conversations…"
              className="w-full h-9 pl-8 pr-3 rounded-lg border border-black/15 dark:border-white/15 bg-white dark:bg-[#18181a] text-xs"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] divide-y divide-black/6 dark:divide-white/6">
          {isLoading ? (
            <p className="p-6 text-sm text-[#686866]">Loading history…</p>
          ) : filtered.length === 0 ? (
            <p className="p-8 text-center text-xs text-[#686866] dark:text-[#8b8b87]">
              No matching conversations yet.
            </p>
          ) : (
            filtered.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveConversationId(c.id);
                    navigate('/');
                  }}
                  className="flex items-center gap-3 min-w-0 text-left flex-1 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4 text-[#686866] shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#222222] dark:text-[#ececeb] truncate">
                      {c.title}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-[#686866] dark:text-[#8b8b87] capitalize">
                      {c.mode} · {new Date(c.updatedAt).toLocaleString()}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(c.id)}
                  className="p-1.5 rounded-md text-[#686866] hover:text-[#b42318] cursor-pointer shrink-0"
                  aria-label={`Delete conversation ${c.title}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
