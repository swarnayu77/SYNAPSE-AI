import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { apiFetch } from '../lib/api';
import type { MemoryItem } from '../lib/types';
import { useAppStore } from '../store/useAppStore';

export function MemoryPage() {
  const queryClient = useQueryClient();
  const { workspace, setSession, user } = useAppStore();
  const [key, setKey] = useState('');
  const [content, setContent] = useState('');

  const { data } = useQuery({
    queryKey: ['memory'],
    queryFn: () => apiFetch<{ memories: MemoryItem[] }>('/api/memory'),
  });

  const memories = data?.memories || [];
  const memoryOptIn = Boolean(workspace?.settings.memoryOptIn);

  const toggleOptIn = async () => {
    const next = !memoryOptIn;
    const res = await apiFetch<{ settings: typeof workspace extends { settings: infer S } ? S : never }>(
      '/api/settings',
      {
        method: 'PATCH',
        body: JSON.stringify({ memoryOptIn: next }),
      }
    );
    if (workspace && user) {
      setSession({ user, workspace: { ...workspace, settings: res.settings } });
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!key.trim() || !content.trim()) return;
    await apiFetch('/api/memory', {
      method: 'POST',
      body: JSON.stringify({ key: key.trim(), content: content.trim() }),
    });
    setKey('');
    setContent('');
    await queryClient.invalidateQueries({ queryKey: ['memory'] });
  };

  const handleToggleItem = async (item: MemoryItem) => {
    await apiFetch(`/api/memory/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !item.enabled }),
    });
    await queryClient.invalidateQueries({ queryKey: ['memory'] });
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/memory/${id}`, { method: 'DELETE' });
    await queryClient.invalidateQueries({ queryKey: ['memory'] });
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-7">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
              Research Memory
            </h1>
            <p className="mt-1 text-sm text-[#4a4a4a] dark:text-[#a8a8a4]">
              Opt-in notes you can inspect, edit, disable, or delete at any time.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-[#222222] dark:text-[#ececeb] cursor-pointer">
            <input type="checkbox" checked={memoryOptIn} onChange={toggleOptIn} />
            <span>Use enabled notes in chat</span>
          </label>
        </div>

        <form
          onSubmit={handleAdd}
          className="p-5 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] space-y-3"
        >
          <input
            type="text"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="Label (e.g., Thesis focus)"
            className="w-full h-9 px-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-xs"
          />
          <textarea
            rows={2}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Short preference or reminder to keep in mind…"
            className="w-full p-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-xs"
          />
          <button
            type="submit"
            disabled={!key.trim() || !content.trim()}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-xs font-medium bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] disabled:opacity-40 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Save note</span>
          </button>
        </form>

        <div className="space-y-2.5">
          {memories.length === 0 ? (
            <p className="text-xs text-[#686866] dark:text-[#8b8b87]">No memory items saved.</p>
          ) : (
            memories.map((item) => (
              <div
                key={item.id}
                className="p-4 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] flex items-start justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#222222] dark:text-[#ececeb]">{item.key}</p>
                  <p className="mt-1 text-xs text-[#4a4a4a] dark:text-[#b2b2ae] leading-relaxed">
                    {item.content}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleItem(item)}
                    className="text-xs text-[#555553] dark:text-[#a8a8a4] hover:underline cursor-pointer"
                  >
                    {item.enabled ? 'Disable' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    className="p-1 text-[#686866] hover:text-[#b42318] cursor-pointer"
                    aria-label={`Delete ${item.key}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
