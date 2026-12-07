import React from 'react';
import {
  Clock,
  LayoutGrid,
  Settings,
  Plus,
  ShieldCheck,
  ChevronRight as ChevronRightSmall,
  GraduationCap,
  Globe,
  Eye,
  X,
} from 'lucide-react';
import { HistoryTaskItem, NavigationTab, PinnedTab } from '@/shared/types';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  activeNav: NavigationTab;
  onSelectNav: (tab: NavigationTab) => void;
  onNewSession: () => void;
  historyItems?: HistoryTaskItem[];
  pinnedTabs: PinnedTab[];
  onSelectPinnedTab: (tabId: string) => void;
  onOpenPrivacyModal?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  onClose,
  activeNav,
  onSelectNav,
  onNewSession,
  historyItems = [],
  pinnedTabs,
  onSelectPinnedTab,
  onOpenPrivacyModal,
}) => {
  const renderSiteIcon = (type: PinnedTab['iconType']) => {
    switch (type) {
      case 'github':
        return (
          <div className="w-5 h-5 rounded-full bg-white/10 flex items-center justify-center text-white shrink-0">
            <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
              <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
            </svg>
          </div>
        );
      case 'youtube':
        return (
          <div className="w-5 h-5 rounded-md bg-[#e60000] flex items-center justify-center text-white shrink-0">
            <svg className="w-3 h-3 fill-current" viewBox="0 0 24 24">
              <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
            </svg>
          </div>
        );
      case 'portal':
        return (
          <div className="w-5 h-5 rounded-full bg-white/10 flex items-center justify-center text-ivory-200 shrink-0">
            <GraduationCap className="w-3.5 h-3.5" />
          </div>
        );
      case 'globe':
      default:
        return (
          <div className="w-5 h-5 rounded-full bg-white/10 flex items-center justify-center text-ivory-200 shrink-0">
            <Globe className="w-3.5 h-3.5" />
          </div>
        );
    }
  };

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <aside
        aria-label="Session and Navigation Drawer"
        className={`app-drawer-left fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] flex flex-col justify-between h-full bg-[#0d0f15] border-r border-white/[0.06] p-4 transition-transform duration-200 ease-out ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Top Header & Navigation */}
        <div className="flex flex-col min-h-0 flex-1 overflow-y-auto">
          <div className="flex items-center justify-between pb-4 pt-0.5 px-1">
            <div className="flex items-center gap-2.5 overflow-hidden">
              <Eye className="w-5 h-5 text-gold-light shrink-0" aria-hidden="true" />
              <span className="font-semibold text-sm text-ivory-100 font-sans">
                VisionAgent
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Hide navigation drawer"
              title="Hide navigation"
              className="min-h-9 min-w-9 flex items-center justify-center rounded-lg hover:bg-white/5 text-ivory-muted hover:text-ivory-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Primary Action: New Session */}
          <button
            type="button"
            onClick={() => {
              onNewSession();
              onClose();
            }}
            className="w-full min-h-10 mb-4 flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-ivory-100 font-medium text-sm transition-colors"
          >
            <Plus className="w-4 h-4 text-gold-light shrink-0" />
            <span>New Session</span>
          </button>

          {/* Navigation Links (Deduplicated: History, Tabs, Settings) */}
          <nav className="space-y-1" aria-label="Main Navigation">
            <button
              type="button"
              onClick={() => {
                onSelectNav('history');
                onClose();
              }}
              className={`w-full min-h-10 flex items-center gap-2.5 px-3 py-2 rounded-lg font-medium text-sm transition-colors ${
                activeNav === 'history'
                  ? 'bg-gold/15 text-gold-light border border-gold/25'
                  : 'text-ivory-muted hover:text-ivory-100 hover:bg-white/[0.04]'
              }`}
            >
              <Clock
                className={`w-4 h-4 shrink-0 ${
                  activeNav === 'history' ? 'text-gold-light' : 'text-ivory-muted'
                }`}
              />
              <span>History</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectNav('tabs');
                onClose();
              }}
              className={`w-full min-h-10 flex items-center gap-2.5 px-3 py-2 rounded-lg font-medium text-sm transition-colors ${
                activeNav === 'tabs'
                  ? 'bg-gold/15 text-gold-light border border-gold/25'
                  : 'text-ivory-muted hover:text-ivory-100 hover:bg-white/[0.04]'
              }`}
            >
              <LayoutGrid
                className={`w-4 h-4 shrink-0 ${
                  activeNav === 'tabs' ? 'text-gold-light' : 'text-ivory-muted'
                }`}
              />
              <span>Tabs</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectNav('settings');
                onClose();
              }}
              className={`w-full min-h-10 flex items-center gap-2.5 px-3 py-2 rounded-lg font-medium text-sm transition-colors ${
                activeNav === 'settings'
                  ? 'bg-gold/15 text-gold-light border border-gold/25'
                  : 'text-ivory-muted hover:text-ivory-100 hover:bg-white/[0.04]'
              }`}
            >
              <Settings
                className={`w-4 h-4 shrink-0 ${
                  activeNav === 'settings' ? 'text-gold-light' : 'text-ivory-muted'
                }`}
              />
              <span>Settings</span>
            </button>
          </nav>

          {/* Recent Sessions */}
          {historyItems.length > 0 && (
            <div className="mt-5 pt-3 border-t border-white/[0.06]">
              <div className="text-[11px] font-medium uppercase tracking-wider text-ivory-muted/70 px-1 mb-2">
                Recent Sessions
              </div>
              <div className="space-y-1">
                {historyItems.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectNav('history');
                      onClose();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-xs text-ivory-muted hover:text-ivory-100 hover:bg-white/[0.04] transition-colors"
                  >
                    <Clock className="w-3.5 h-3.5 shrink-0 opacity-60" />
                    <span className="truncate">{item.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {pinnedTabs.length > 0 && (
            <div className="mt-5 pt-3 border-t border-white/[0.06]">
              <div className="text-xs font-medium text-ivory-muted px-1 mb-2">
                Browser tabs
              </div>
              <div className="space-y-0.5">
                {pinnedTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onSelectPinnedTab(tab.id)}
                    className={`w-full min-h-10 flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors group ${
                      tab.isActive
                        ? 'bg-white/[0.06] border border-white/10'
                        : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {renderSiteIcon(tab.iconType)}
                      <div className="truncate">
                        <div className="text-xs font-medium text-ivory-100 group-hover:text-white truncate">
                          {tab.title}
                        </div>
                        <div className="text-[10px] text-ivory-muted/60 truncate">
                          {tab.url}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 pl-1.5">
                      {tab.isActive ? (
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                      ) : (
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-white/20" />
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Bottom: Privacy Protected Card */}
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenPrivacyModal?.();
          }}
          className="mt-3 min-h-11 w-full p-2.5 rounded-xl bg-[#121620] border border-white/[0.07] hover:border-white/15 cursor-pointer transition-colors flex items-center justify-between group shrink-0 text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-gold/10 border border-gold/25 flex items-center justify-center shrink-0 text-gold-light">
              <ShieldCheck className="w-3.5 h-3.5 text-ivory-200" />
            </div>
            <div className="truncate">
              <div className="text-xs font-medium text-ivory-100 group-hover:text-white">
                Privacy Protected
              </div>
              <div className="text-[10px] text-ivory-muted/70">
                Your data stays on this device
              </div>
            </div>
          </div>
          <ChevronRightSmall className="w-3.5 h-3.5 text-ivory-muted/60 group-hover:text-ivory-200 shrink-0 ml-1" />
        </button>
      </aside>
    </>
  );
};
