import { create } from 'zustand';
import { setAuthToken } from '../lib/api';
import type { CitationItem, UserProfile, WorkspaceInfo } from '../lib/types';

interface AppState {
  user: UserProfile | null;
  workspace: WorkspaceInfo | null;
  authChecked: boolean;
  geminiConfigured: boolean;
  modelName: string;
  webSearchConfigured: boolean;
  webSearchProvider: string;
  storageBackend: string;
  graphBackend: string;
  cacheBackend: string;
  theme: 'light' | 'dark';
  sidebarOpen: boolean;
  evidenceOpen: boolean;
  activeEvidence: CitationItem | null;
  selectedDocumentIds: string[];
  activeConversationId: string | null;

  setSession: (data: {
    token?: string | null;
    user: UserProfile | null;
    workspace: WorkspaceInfo | null;
    geminiConfigured?: boolean;
    modelName?: string;
    webSearchConfigured?: boolean;
    webSearchProvider?: string;
    storageBackend?: string;
    graphBackend?: string;
    cacheBackend?: string;
  }) => void;
  setAuthChecked: (checked: boolean) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  setSidebarOpen: (open: boolean) => void;
  setEvidenceOpen: (open: boolean) => void;
  openEvidence: (citation: CitationItem) => void;
  closeEvidence: () => void;
  toggleSelectedDoc: (docId: string) => void;
  setSelectedDocumentIds: (ids: string[]) => void;
  setActiveConversationId: (id: string | null) => void;
  clearSession: () => void;
}

function applyThemeClass(theme: 'light' | 'dark') {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }
  try {
    localStorage.setItem('synapse_theme', theme);
  } catch {
    // ignore storage errors
  }
}

const initialTheme: 'light' | 'dark' = (() => {
  try {
    const saved = localStorage.getItem('synapse_theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'light';
})();

applyThemeClass(initialTheme);

export const useAppStore = create<AppState>((set) => ({
  user: null,
  workspace: null,
  authChecked: false,
  geminiConfigured: true,
  modelName: 'gemini-3.1-flash-lite',
  webSearchConfigured: false,
  webSearchProvider: 'none',
  storageBackend: 'sqlite',
  graphBackend: 'sqlite',
  cacheBackend: 'memory',
  theme: initialTheme,
  sidebarOpen: true,
  evidenceOpen: false,
  activeEvidence: null,
  selectedDocumentIds: [],
  activeConversationId: null,

  setSession: ({
    token,
    user,
    workspace,
    geminiConfigured,
    modelName,
    webSearchConfigured,
    webSearchProvider,
    storageBackend,
    graphBackend,
    cacheBackend,
  }) => {
    if (token !== undefined) setAuthToken(token);
    const nextTheme = workspace?.settings?.theme;
    if (nextTheme) applyThemeClass(nextTheme);
    set((s) => ({
      user,
      workspace,
      authChecked: true,
      geminiConfigured: geminiConfigured ?? s.geminiConfigured,
      modelName: modelName ?? s.modelName,
      webSearchConfigured: webSearchConfigured ?? s.webSearchConfigured,
      webSearchProvider: webSearchProvider ?? s.webSearchProvider,
      storageBackend: storageBackend ?? s.storageBackend,
      graphBackend: graphBackend ?? s.graphBackend,
      cacheBackend: cacheBackend ?? s.cacheBackend,
      theme: nextTheme ?? s.theme,
    }));
  },

  setAuthChecked: (checked) => set({ authChecked: checked }),

  setTheme: (theme) => {
    applyThemeClass(theme);
    set({ theme });
  },

  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setEvidenceOpen: (open) => set({ evidenceOpen: open }),
  openEvidence: (citation) => set({ activeEvidence: citation, evidenceOpen: true }),
  closeEvidence: () => set({ evidenceOpen: false }),

  toggleSelectedDoc: (docId) =>
    set((s) => {
      const exists = s.selectedDocumentIds.includes(docId);
      return {
        selectedDocumentIds: exists
          ? s.selectedDocumentIds.filter((id) => id !== docId)
          : [...s.selectedDocumentIds, docId],
      };
    }),

  setSelectedDocumentIds: (ids) => set({ selectedDocumentIds: ids }),
  setActiveConversationId: (id) => set({ activeConversationId: id }),

  clearSession: () => {
    setAuthToken(null);
    set({
      user: null,
      workspace: null,
      authChecked: true,
      activeConversationId: null,
      activeEvidence: null,
      evidenceOpen: false,
      selectedDocumentIds: [],
    });
  },
}));
