import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  BookOpen,
  Brain,
  FileText,
  GitCompareArrows,
  History,
  LogOut,
  Menu,
  MessageSquarePlus,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sun,
  Telescope,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import {
  cacheWorkspaceList,
  clearWorkspaceIndexedDb,
  readWorkspaceList,
} from '../lib/indexedDb';
import type { ConversationItem } from '../lib/types';
import { useAppStore } from '../store/useAppStore';
import { EvidencePanel } from './EvidencePanel';

const NAV_ITEMS = [
  { to: '/', label: 'Discover', icon: Search },
  { to: '/library', label: 'Library', icon: BookOpen },
  { to: '/compare', label: 'Compare', icon: GitCompareArrows },
  { to: '/graph', label: 'Graph', icon: Network },
  { to: '/research', label: 'Research', icon: Telescope },
  { to: '/reports', label: 'Reports', icon: FileText },
  { to: '/history', label: 'History', icon: History },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/memory', label: 'Memory', icon: Brain },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const {
    user,
    workspace,
    theme,
    setTheme,
    sidebarOpen,
    setSidebarOpen,
    setActiveConversationId,
    clearSession,
  } = useAppStore();

  const { data: convData } = useQuery({
    queryKey: ['conversations', workspace?.id],
    queryFn: async () => {
      try {
        const res = await apiFetch<{ conversations: ConversationItem[] }>('/api/conversations');
        if (workspace?.id) {
          await cacheWorkspaceList('conversations', workspace.id, res.conversations || []);
        }
        return res;
      } catch (err) {
        if (workspace?.id) {
          const cached = await readWorkspaceList<ConversationItem>('conversations', workspace.id);
          if (cached.length > 0) return { conversations: cached };
        }
        throw err;
      }
    },
  });

  const handleToggleTheme = async () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    try {
      await apiFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ theme: next }),
      });
    } catch {
      // Theme already applied locally
    }
  };

  const handleNewChat = () => {
    setActiveConversationId(null);
    setMobileMenuOpen(false);
    navigate('/');
  };

  const handleLogout = async () => {
    const activeWorkspaceId = workspace?.id;
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // proceed
    }
    if (activeWorkspaceId) {
      await clearWorkspaceIndexedDb(activeWorkspaceId);
    }
    queryClient.clear();
    clearSession();
    navigate('/login');
  };

  const currentNav = NAV_ITEMS.find((item) =>
    item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to)
  );

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#f4f4f2] dark:bg-[#141416] text-[#222222] dark:text-[#ececeb]">
      {/* Brand header */}
      <div className="h-14 px-4 flex items-center justify-between border-b border-black/10 dark:border-white/10 shrink-0">
        <a
          href="/"
          className="text-sm font-semibold tracking-tight text-[#222222] dark:text-[#ececeb] whitespace-nowrap shrink-0 hover:opacity-75 transition-opacity"
        >
          Synapse AI
        </a>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="hidden lg:inline-flex p-1.5 rounded-md text-[#555553] dark:text-[#a8a8a4] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-md text-[#555553] dark:text-[#a8a8a4] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            aria-label="Close navigation menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Primary New Conversation button */}
      <div className="p-3 shrink-0">
        <button
          type="button"
          onClick={handleNewChat}
          className="w-full inline-flex items-center justify-center gap-2 h-9 px-3 rounded-lg text-sm font-medium bg-[#222222] text-white dark:bg-[#ececeb] dark:text-[#111112] hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
        >
          <MessageSquarePlus className="w-4 h-4" />
          <span>New Conversation</span>
        </button>
      </div>

      {/* Navigation links */}
      <nav aria-label="Workspace navigation" className="px-2 space-y-0.5 flex-1 overflow-y-auto">
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
          const active = to === '/' ? location.pathname === '/' : location.pathname.startsWith(to);
          return (
            <Link
              key={to}
              to={to}
              onClick={() => setMobileMenuOpen(false)}
              className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13.5px] transition-colors whitespace-nowrap ${
                active
                  ? 'bg-black/[0.07] dark:bg-white/[0.11] font-medium text-[#111112] dark:text-white'
                  : 'text-[#4a4a4a] dark:text-[#b2b2ae] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{label}</span>
            </Link>
          );
        })}

        {/* Recent chats */}
        {convData && convData.conversations.length > 0 ? (
          <div className="pt-5 pb-2 px-2">
            <p className="text-[11.5px] font-medium text-[#686866] dark:text-[#8b8b87] mb-1.5 px-0.5">
              Recent chats
            </p>
            <div className="space-y-0.5">
              {convData.conversations.slice(0, 6).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setActiveConversationId(c.id);
                    setMobileMenuOpen(false);
                    navigate('/');
                  }}
                  className="w-full text-left px-2 py-1.5 rounded-md text-xs text-[#4a4a4a] dark:text-[#a8a8a4] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] truncate cursor-pointer"
                  title={c.title}
                >
                  {c.title}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </nav>

      {/* Profile footer */}
      <div className="p-3 border-t border-black/10 dark:border-white/10 shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#222222] dark:text-[#ececeb] truncate">
              {user?.name || 'Researcher'}
            </p>
            <p className="text-[11px] text-[#686866] dark:text-[#8b8b87] truncate">
              {user?.isGuest ? 'Guest mode · Isolated' : workspace?.name || user?.email}
            </p>
          </div>
          <button
            type="button"
            onClick={handleToggleTheme}
            className="p-1.5 rounded-md text-[#555553] dark:text-[#a8a8a4] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
            aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          >
            {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-[#555553] dark:text-[#a8a8a4] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{user?.isGuest ? 'Exit guest session' : 'Sign out'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[#ececeb] dark:bg-[#111112]">
      {/* Desktop collapsible sidebar */}
      {sidebarOpen ? (
        <aside className="hidden lg:block w-[248px] shrink-0 border-r border-black/10 dark:border-white/10 h-full no-print">
          {sidebarContent}
        </aside>
      ) : null}

      {/* Mobile sidebar drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[270px] max-w-[85vw] h-full border-r border-black/10 dark:border-white/10 shadow-xl">
            {sidebarContent}
          </div>
          <div className="flex-1 bg-black/35" onClick={() => setMobileMenuOpen(false)} aria-hidden="true" />
        </div>
      ) : null}

      {/* Center workspace column */}
      <div className="flex-1 min-w-0 flex flex-col h-full">
        {/* Clean single-row top header */}
        <header className="h-14 px-4 flex items-center justify-between gap-4 border-b border-black/10 dark:border-white/10 bg-[#ececeb]/90 dark:bg-[#111112]/90 backdrop-blur-sm shrink-0 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-[#4a4a4a] dark:text-[#b8b8b5] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            {!sidebarOpen ? (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="hidden lg:inline-flex p-1.5 rounded-md text-[#4a4a4a] dark:text-[#b8b8b5] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                aria-label="Expand sidebar"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            ) : null}
            <span className="text-sm font-medium text-[#222222] dark:text-[#ececeb] truncate">
              {currentNav?.label || 'Workspace'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/library"
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-[#4a4a4a] dark:text-[#b8b8b5] hover:bg-black/5 dark:hover:bg-white/10 transition-colors whitespace-nowrap"
            >
              Upload paper
            </Link>
          </div>
        </header>

        {/* Main route view */}
        <main className="flex-1 min-h-0 overflow-hidden flex flex-col">
          <Outlet />
        </main>
      </div>

      {/* Collapsible right evidence panel */}
      <EvidencePanel />
    </div>
  );
}
