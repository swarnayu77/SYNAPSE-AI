import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { clearWorkspaceIndexedDb, isIndexedDbAvailable } from '../lib/indexedDb';
import type { WorkspaceSettings } from '../lib/types';
import { useAppStore } from '../store/useAppStore';

export function SettingsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {
    workspace,
    user,
    setSession,
    clearSession,
    theme,
    setTheme,
    modelName,
    storageBackend,
    graphBackend,
    cacheBackend,
    webSearchProvider,
  } = useAppStore();
  const s = workspace?.settings;

  const [dailyQueryLimit, setDailyQueryLimit] = useState(s?.dailyQueryLimit ?? 30);
  const [dailyTokenCeiling, setDailyTokenCeiling] = useState(s?.dailyTokenCeiling ?? 100000);
  const [monthlyBudgetInr, setMonthlyBudgetInr] = useState(s?.monthlyBudgetInr ?? 500);
  const [inputPricePerM, setInputPricePerM] = useState(s?.inputPricePerM ?? 0.25);
  const [outputPricePerM, setOutputPricePerM] = useState(s?.outputPricePerM ?? 1.5);
  const [discloseExternalSend, setDiscloseExternalSend] = useState(s?.discloseExternalSend ?? true);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [wiping, setWiping] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedNotice(null);
    const res = await apiFetch<{ settings: WorkspaceSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        theme,
        dailyQueryLimit: Number(dailyQueryLimit),
        dailyTokenCeiling: Number(dailyTokenCeiling),
        monthlyBudgetInr: Number(monthlyBudgetInr),
        inputPricePerM: Number(inputPricePerM),
        outputPricePerM: Number(outputPricePerM),
        discloseExternalSend,
      }),
    });
    if (workspace && user) {
      setSession({ user, workspace: { ...workspace, settings: res.settings } });
    }
    setSavedNotice('Workspace settings saved.');
  };

  const handleDeleteGuestWorkspace = async () => {
    if (!workspace?.id) return;
    setWiping(true);
    try {
      await apiFetch('/api/auth/guest', { method: 'DELETE' });
    } catch {
      // Proceed with local cleanup
    }
    await clearWorkspaceIndexedDb(workspace.id);
    queryClient.clear();
    clearSession();
    navigate('/login');
  };

  const webLabel =
    webSearchProvider === 'tavily'
      ? 'Tavily Web Search'
      : webSearchProvider === 'gemini-google-search'
      ? 'Gemini Search Grounding'
      : 'Document-only';

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-7">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-medium tracking-tight text-[#202020] dark:text-white">
            Settings
          </h1>
          <p className="mt-1 text-sm text-[#4a4a4a] dark:text-[#a8a8a4]">
            Configure theme, budget ceilings, and pricing estimates for {workspace?.name || 'your workspace'}.
          </p>
        </div>

        <form
          onSubmit={handleSave}
          className="p-6 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] space-y-5"
        >
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-[#222222] dark:text-[#ececeb]">Appearance</p>
              <p className="text-xs text-[#686866] dark:text-[#8b8b87]">
                Switch between light paper-gray and dark mode inside the workspace.
              </p>
            </div>
            <div className="flex items-center p-0.5 rounded-lg bg-[#e2e2df] dark:bg-[#232327]">
              {(['light', 'dark'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTheme(t)}
                  className={`px-3 py-1 rounded-md text-xs font-medium capitalize cursor-pointer ${
                    theme === t ? 'bg-white dark:bg-[#141416] text-[#222222] dark:text-white shadow-sm' : 'text-[#686866]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-black/8 dark:border-white/8 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Daily query limit</label>
              <input
                type="number"
                min={5}
                value={dailyQueryLimit}
                onChange={(e) => setDailyQueryLimit(Number(e.target.value))}
                className="w-full h-9 px-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-sm font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Daily token ceiling</label>
              <input
                type="number"
                min={5000}
                value={dailyTokenCeiling}
                onChange={(e) => setDailyTokenCeiling(Number(e.target.value))}
                className="w-full h-9 px-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-sm font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Monthly target (INR)</label>
              <input
                type="number"
                min={50}
                value={monthlyBudgetInr}
                onChange={(e) => setMonthlyBudgetInr(Number(e.target.value))}
                className="w-full h-9 px-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-sm font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Server model</label>
              <div className="h-9 px-3 flex items-center rounded-lg border border-black/10 dark:border-white/10 bg-[#f4f4f2] dark:bg-[#1f1f22] text-xs font-mono text-[#4a4a4a] dark:text-[#b8b8b5]">
                {modelName}
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Input price ($ / 1M tok)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={inputPricePerM}
                onChange={(e) => setInputPricePerM(Number(e.target.value))}
                className="w-full h-9 px-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-sm font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#686866] dark:text-[#8b8b87]">Output price ($ / 1M tok)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={outputPricePerM}
                onChange={(e) => setOutputPricePerM(Number(e.target.value))}
                className="w-full h-9 px-3 rounded-lg border border-black/15 dark:border-white/15 bg-[#fafaf9] dark:bg-[#111112] text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-[#4a4a4a] dark:text-[#b8b8b5] pt-2">
            <input
              type="checkbox"
              checked={discloseExternalSend}
              onChange={(e) => setDiscloseExternalSend(e.target.checked)}
            />
            <span>Show disclosure beneath composer when retrieved excerpts are sent to Gemini</span>
          </label>

          <div className="flex items-center justify-between pt-3 border-t border-black/8 dark:border-white/8">
            <span className="text-xs text-[#166534] dark:text-[#6ee7a0]">{savedNotice || ''}</span>
            <button
              type="submit"
              className="h-9 px-4 rounded-lg text-xs font-medium bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] hover:opacity-90 cursor-pointer"
            >
              Save settings
            </button>
          </div>
        </form>

        {/* Zero-config storage & local runtime summary */}
        <section className="p-6 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#18181a] space-y-4">
          <div>
            <h2 className="text-sm font-medium text-[#222222] dark:text-[#ececeb]">
              Local storage &amp; active backends
            </h2>
            <p className="mt-0.5 text-xs text-[#686866] dark:text-[#8b8b87]">
              Configured automatically with zero external credentials required.
            </p>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#f4f4f2] dark:bg-[#1f1f22]">
              <dt className="text-[#686866] dark:text-[#8b8b87]">Backend database</dt>
              <dd className="mt-0.5 font-mono text-[#222222] dark:text-[#ececeb] uppercase">{storageBackend}</dd>
            </div>
            <div className="p-3 rounded-xl bg-[#f4f4f2] dark:bg-[#1f1f22]">
              <dt className="text-[#686866] dark:text-[#8b8b87]">Browser cache</dt>
              <dd className="mt-0.5 font-mono text-[#222222] dark:text-[#ececeb]">
                {isIndexedDbAvailable() ? 'IndexedDB' : 'Unavailable'}
              </dd>
            </div>
            <div className="p-3 rounded-xl bg-[#f4f4f2] dark:bg-[#1f1f22]">
              <dt className="text-[#686866] dark:text-[#8b8b87]">Knowledge graph &amp; cache</dt>
              <dd className="mt-0.5 font-mono text-[#222222] dark:text-[#ececeb]">
                {graphBackend} · {cacheBackend} cache
              </dd>
            </div>
            <div className="p-3 rounded-xl bg-[#f4f4f2] dark:bg-[#1f1f22]">
              <dt className="text-[#686866] dark:text-[#8b8b87]">Web research provider</dt>
              <dd className="mt-0.5 font-mono text-[#222222] dark:text-[#ececeb]">{webLabel}</dd>
            </div>
          </dl>

          {user?.isGuest ? (
            <div className="pt-3 border-t border-black/8 dark:border-white/8 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-[#686866] dark:text-[#8b8b87]">
                You are in an isolated guest workspace. Delete it to clear all uploaded papers, chats, and local browser caches.
              </p>
              <button
                type="button"
                disabled={wiping}
                onClick={handleDeleteGuestWorkspace}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-[#b42318]/35 text-[#b42318] dark:text-[#f97066] hover:bg-[#b42318]/10 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{wiping ? 'Clearing…' : 'Delete guest workspace'}</span>
              </button>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
