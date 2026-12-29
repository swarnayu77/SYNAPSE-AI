import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from './components/AppShell';
import { apiFetch } from './lib/api';
import type { UserProfile, WorkspaceInfo } from './lib/types';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AuthPage } from './pages/AuthPage';
import { ChatPage } from './pages/ChatPage';
import { ComparePage } from './pages/ComparePage';
import { GraphPage } from './pages/GraphPage';
import { HistoryPage } from './pages/HistoryPage';
import { LibraryPage } from './pages/LibraryPage';
import { MemoryPage } from './pages/MemoryPage';
import { ReportsPage } from './pages/ReportsPage';
import { ResearchPage } from './pages/ResearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { useAppStore } from './store/useAppStore';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
    },
  },
});

function RequireAuth({ children }: { children: React.ReactElement }) {
  const { user, authChecked } = useAppStore();
  const location = useLocation();

  if (!authChecked) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-[#ececeb] dark:bg-[#111112] text-sm text-[#686866] dark:text-[#8b8b87]">
        Restoring workspace session…
      </div>
    );
  }

  if (!user) {
    const dest = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(dest)}`} replace />;
  }

  return children;
}

function SessionBootstrap() {
  const setSession = useAppStore((s) => s.setSession);
  const setAuthChecked = useAppStore((s) => s.setAuthChecked);

  useEffect(() => {
    let active = true;
    apiFetch<{
      user: UserProfile;
      workspace: WorkspaceInfo;
      geminiConfigured: boolean;
      model: string;
      webSearchConfigured: boolean;
      webSearchProvider?: string;
      storageBackend?: string;
      graphBackend?: string;
      cacheBackend?: string;
    }>('/api/auth/me')
      .then((res) => {
        if (!active) return;
        setSession({
          user: res.user,
          workspace: res.workspace,
          geminiConfigured: res.geminiConfigured,
          modelName: res.model,
          webSearchConfigured: res.webSearchConfigured,
          webSearchProvider: res.webSearchProvider,
          storageBackend: res.storageBackend,
          graphBackend: res.graphBackend,
          cacheBackend: res.cacheBackend,
        });
      })
      .catch(() => {
        if (!active) return;
        setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, [setSession, setAuthChecked]);

  return null;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename="/app">
        <SessionBootstrap />
        <Routes>
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/signup" element={<AuthPage mode="signup" />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <AppShell />
              </RequireAuth>
            }
          >
            <Route index element={<ChatPage />} />
            <Route path="library" element={<LibraryPage />} />
            <Route path="compare" element={<ComparePage />} />
            <Route path="graph" element={<GraphPage />} />
            <Route path="research" element={<ResearchPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="history" element={<HistoryPage />} />
            <Route path="analytics" element={<AnalyticsPage />} />
            <Route path="memory" element={<MemoryPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
