import React, { useRef, useState } from 'react';
import { FileUp, FlaskConical, Loader2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';

interface EmptyLibraryPromptProps {
  title: string;
  description: string;
  resumeLabel?: string;
  onReady?: () => void;
}

export function EmptyLibraryPrompt({ title, description, resumeLabel, onReady }: EmptyLibraryPromptProps) {
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState<'upload' | 'fixtures' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleLoadFixtures = async () => {
    setError(null);
    setBusy('fixtures');
    try {
      await apiFetch('/api/documents/load-fixtures', { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['graph'] });
      await queryClient.invalidateQueries({ queryKey: ['analytics'] });
      onReady?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sample papers.');
    } finally {
      setBusy(null);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setBusy('upload');
    try {
      const form = new FormData();
      form.append('file', file);
      await apiFetch('/api/documents/upload', { method: 'POST', body: form });
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['graph'] });
      await queryClient.invalidateQueries({ queryKey: ['analytics'] });
      onReady?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="max-w-xl mx-auto my-8 p-7 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a]">
      <h2 className="text-lg font-semibold tracking-tight text-[#222222] dark:text-[#ececeb]">
        {title}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-[#4a4a4a] dark:text-[#b8b8b5]">
        {description}
      </p>
      {error ? (
        <p className="mt-3 text-xs text-[#b42318] dark:text-[#f97066] bg-[#b42318]/8 px-3 py-2 rounded-lg">
          {error}
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.docx,.txt,.md,.csv"
          className="sr-only"
          onChange={handleUpload}
        />
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] hover:opacity-90 transition-opacity disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          {busy === 'upload' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
          <span>Upload paper</span>
        </button>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={handleLoadFixtures}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium border border-black/15 dark:border-white/15 text-[#222222] dark:text-[#ececeb] hover:bg-black/5 dark:hover:bg-white/10 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          {busy === 'fixtures' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FlaskConical className="w-4 h-4" />}
          <span>{resumeLabel ? `Load 2 sample papers & ${resumeLabel}` : 'Load 2 sample papers'}</span>
        </button>
      </div>
      <p className="mt-4 text-xs text-[#686866] dark:text-[#8b8b87]">
        Sample papers are clearly marked as demo fixtures and kept separate from your uploaded documents. Supports PDF, DOCX, TXT, MD, and CSV (max 12 MB).
      </p>
    </div>
  );
}
