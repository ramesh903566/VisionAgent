import React, { useState, useMemo, useEffect } from 'react';
import {
  Search,
  Plus,
  LayoutGrid,
  List,
  Lock,
  Unlock,
  CheckCircle2,
  Check,
  MoreVertical,
  X,
  ShieldCheck,
  Globe,
  GraduationCap,
  FileText,
  ChevronDown,
  Layers,
  MessageSquare,
  Crosshair,
} from 'lucide-react';
import { BrowserTabItem, TabStatusFilter, TargetTab } from '@/shared/types';

interface TabsViewProps {
  selectedTargetTabId: number | string | null;
  onSelectTargetTab: (tabId: number | string) => void;
  onChatWithSelected?: (tabIds: Array<number | string>) => void;
  targetTabs?: TargetTab[];
  lockedTabIds?: Array<number | string>;
}

function inferSiteType(url: string): BrowserTabItem['siteType'] {
  if (url.includes('github.com')) return 'github';
  if (url.includes('youtube.com')) return 'youtube';
  if (url.includes('.edu')) return 'portal';
  if (url.includes('doc')) return 'doc';
  return 'globe';
}

function inferDomain(url: string): string {
  try {
    if (url) return new URL(url).hostname || 'browser';
  } catch {
    // ignore malformed URL
  }
  return 'browser';
}

function mapTargetTabs(
  targetTabs: TargetTab[],
  lockedTabIds: Array<number | string>,
  selectedTargetTabId: number | string | null
): BrowserTabItem[] {
  return targetTabs.map((t) => ({
    id: t.id,
    title: t.title,
    url: t.url,
    domain: inferDomain(t.url),
    favicon: t.favicon,
    siteType: inferSiteType(t.url),
    status:
      t.isLocked || lockedTabIds.includes(t.id)
        ? 'locked'
        : t.id === selectedTargetTabId
          ? 'active'
          : 'inactive',
    isAgentTarget: t.id === selectedTargetTabId,
    windowId: 1,
    windowName: 'Window 1',
    elementCount: t.elementCount ?? 0,
    piiShielded: !t.url.startsWith('chrome://') && !t.url.startsWith('about:'),
    lastUpdated: t.id === selectedTargetTabId ? 'Active target' : 'Ready',
  }));
}

export const TabsView: React.FC<TabsViewProps> = ({
  selectedTargetTabId,
  onSelectTargetTab,
  onChatWithSelected,
  targetTabs = [],
  lockedTabIds = [],
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<TabStatusFilter>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [windowFilter, setWindowFilter] = useState<string>('All Windows');
  const [isWindowDropdownOpen, setIsWindowDropdownOpen] = useState(false);
  const [selectedTabIds, setSelectedTabIds] = useState<Set<number | string>>(new Set());
  const [activeMenuTabId, setActiveMenuTabId] = useState<number | string | null>(null);
  const [failedFavicons, setFailedFavicons] = useState<Set<number | string>>(new Set());

  const [tabs, setTabs] = useState<BrowserTabItem[]>(() =>
    mapTargetTabs(targetTabs, lockedTabIds, selectedTargetTabId)
  );

  // Sync live Chrome tabs and extension tab-lock / snapshot state
  useEffect(() => {
    const syncChromeTabs = () => {
      if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
        setTabs(mapTargetTabs(targetTabs, lockedTabIds, selectedTargetTabId));
        return;
      }

      chrome.tabs.query({}, (chromeTabs) => {
        if (!chromeTabs) return;
        const firstWinId = chromeTabs[0]?.windowId ?? 1;
        const targetMap = new Map(targetTabs.map((t) => [t.id, t]));

        const loaded: BrowserTabItem[] = chromeTabs
          .filter((ct): ct is chrome.tabs.Tab & { id: number } => typeof ct.id === 'number')
          .map((ct) => {
            const url = ct.url || '';
            const targetMeta = targetMap.get(ct.id);
            const isLocked = lockedTabIds.includes(ct.id) || Boolean(targetMeta?.isLocked);
            const winId = ct.windowId ?? firstWinId;
            return {
              id: ct.id,
              title: ct.title || 'Untitled Tab',
              url,
              domain: inferDomain(url),
              favicon: ct.favIconUrl || targetMeta?.favicon,
              siteType: inferSiteType(url),
              status: isLocked ? 'locked' : ct.active ? 'active' : 'inactive',
              isAgentTarget: ct.id === selectedTargetTabId,
              windowId: winId,
              windowName: winId === firstWinId ? 'Current Window' : `Window ${winId}`,
              elementCount: targetMeta?.elementCount ?? 0,
              piiShielded: !url.startsWith('chrome://') && !url.startsWith('about:'),
              lastUpdated: isLocked ? 'Locked by agent' : ct.active ? 'Active now' : 'Background',
            };
          });
        setTabs(loaded);
      });
    };

    syncChromeTabs();

    if (typeof chrome !== 'undefined' && chrome.tabs) {
      chrome.tabs.onCreated?.addListener(syncChromeTabs);
      chrome.tabs.onRemoved?.addListener(syncChromeTabs);
      chrome.tabs.onUpdated?.addListener(syncChromeTabs);
      chrome.tabs.onActivated?.addListener(syncChromeTabs);
      return () => {
        chrome.tabs.onCreated?.removeListener(syncChromeTabs);
        chrome.tabs.onRemoved?.removeListener(syncChromeTabs);
        chrome.tabs.onUpdated?.removeListener(syncChromeTabs);
        chrome.tabs.onActivated?.removeListener(syncChromeTabs);
      };
    }
  }, [selectedTargetTabId, targetTabs, lockedTabIds]);

  const uniqueWindows = useMemo(() => {
    const seen = new Map<string, string>();
    tabs.forEach((t) => {
      seen.set(String(t.windowId), t.windowName);
    });
    return Array.from(seen.values());
  }, [tabs]);

  const hasMultipleWindows = uniqueWindows.length > 1;

  useEffect(() => {
    if (!hasMultipleWindows && windowFilter !== 'All Windows') {
      setWindowFilter('All Windows');
      setIsWindowDropdownOpen(false);
    }
  }, [hasMultipleWindows, windowFilter]);

  // Calculate status counts
  const counts = useMemo(() => {
    return {
      all: tabs.length,
      active: tabs.filter((t) => t.status === 'active').length,
      locked: tabs.filter((t) => t.status === 'locked').length,
      completed: tabs.filter((t) => t.status === 'completed').length,
      inactive: tabs.filter((t) => t.status === 'inactive').length,
    };
  }, [tabs]);

  // Visible filter pills: hide empty statuses except 'all'
  const visibleFilterChips = useMemo(() => {
    const allFilters: Array<{ id: TabStatusFilter; label: string; count: number }> = [
      { id: 'all', label: 'All Tabs', count: counts.all },
      { id: 'active', label: 'Active', count: counts.active },
      { id: 'locked', label: 'Locked', count: counts.locked },
      { id: 'completed', label: 'Completed', count: counts.completed },
      { id: 'inactive', label: 'Inactive', count: counts.inactive },
    ];
    return allFilters.filter((f) => f.id === 'all' || f.count > 0);
  }, [counts]);

  useEffect(() => {
    if (statusFilter !== 'all' && counts[statusFilter] === 0) {
      setStatusFilter('all');
    }
  }, [statusFilter, counts]);

  // Filter tabs
  const filteredTabs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tabs.filter((tab) => {
      if (q) {
        const matchesSearch =
          tab.title.toLowerCase().includes(q) ||
          tab.domain.toLowerCase().includes(q) ||
          tab.url.toLowerCase().includes(q);
        if (!matchesSearch) return false;
      }

      if (statusFilter !== 'all' && tab.status !== statusFilter) {
        return false;
      }

      if (hasMultipleWindows && windowFilter !== 'All Windows' && tab.windowName !== windowFilter) {
        return false;
      }

      return true;
    });
  }, [tabs, searchQuery, statusFilter, windowFilter, hasMultipleWindows]);

  // Group by window only when multiple windows exist
  const groupedTabs = useMemo(() => {
    if (!hasMultipleWindows) {
      return [{ windowName: '', items: filteredTabs }];
    }
    const groups = new Map<string, BrowserTabItem[]>();
    filteredTabs.forEach((tab) => {
      const list = groups.get(tab.windowName) || [];
      list.push(tab);
      groups.set(tab.windowName, list);
    });
    return Array.from(groups.entries()).map(([windowName, items]) => ({
      windowName,
      items,
    }));
  }, [filteredTabs, hasMultipleWindows]);

  const allFilteredSelected =
    filteredTabs.length > 0 && filteredTabs.every((tab) => selectedTabIds.has(tab.id));

  const handleOpenNewTab = () => {
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) {
      chrome.tabs.create({ url: 'https://google.com' });
    } else {
      const newTab: BrowserTabItem = {
        id: Date.now(),
        title: 'New Tab — Browser',
        url: 'https://example.com/new',
        domain: 'example.com',
        siteType: 'globe',
        status: 'active',
        isAgentTarget: false,
        windowId: 1,
        windowName: 'Window 1',
        elementCount: 0,
        piiShielded: true,
        lastUpdated: 'Just created',
      };
      setTabs((prev) => [newTab, ...prev]);
    }
  };

  const handleToggleLock = (tabId: number | string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === tabId) {
          const nextStatus = t.status === 'locked' ? 'active' : 'locked';
          return { ...t, status: nextStatus };
        }
        return t;
      })
    );
    setActiveMenuTabId(null);
  };

  const handleCloseTab = (tabId: number | string) => {
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.remove && typeof tabId === 'number') {
      chrome.tabs.remove(tabId);
    }
    setTabs((prev) => prev.filter((t) => t.id !== tabId));
    setSelectedTabIds((prev) => {
      if (!prev.has(tabId)) return prev;
      const next = new Set(prev);
      next.delete(tabId);
      return next;
    });
    setActiveMenuTabId(null);
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedTabIds(new Set(filteredTabs.map((t) => t.id)));
    } else {
      setSelectedTabIds(new Set());
    }
  };

  const handleCardClick = (tabId: number | string) => {
    setActiveMenuTabId(null);
    setSelectedTabIds((prev) => {
      const next = new Set(prev);
      if (next.has(tabId)) {
        next.delete(tabId);
      } else {
        next.add(tabId);
        if (next.size === 1) {
          onSelectTargetTab(tabId);
        }
      }
      return next;
    });
  };

  const handleChatWithSelected = () => {
    const ids = Array.from(selectedTabIds);
    if (ids.length === 0) return;
    if (onChatWithSelected) {
      onChatWithSelected(ids);
    } else {
      onSelectTargetTab(ids[0]);
    }
  };

  const renderFallbackGlyph = (type: BrowserTabItem['siteType']) => {
    switch (type) {
      case 'github':
        return (
          <svg className="w-3.5 h-3.5 fill-current text-ivory-100" viewBox="0 0 24 24">
            <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
          </svg>
        );
      case 'youtube':
        return (
          <svg className="w-3.5 h-3.5 fill-current text-rose-400" viewBox="0 0 24 24">
            <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
          </svg>
        );
      case 'portal':
        return <GraduationCap className="w-3.5 h-3.5 text-ivory-200" />;
      case 'doc':
        return <FileText className="w-3.5 h-3.5 text-ivory-200" />;
      case 'globe':
      default:
        return <Globe className="w-3.5 h-3.5 text-ivory-200" />;
    }
  };

  const renderSiteIcon = (tab: BrowserTabItem) => {
    const showImg = Boolean(tab.favicon) && !failedFavicons.has(tab.id);
    return (
      <div className="w-6 h-6 rounded-lg bg-white/[0.06] border border-white/[0.08] flex items-center justify-center shrink-0 overflow-hidden">
        {showImg ? (
          <img
            src={tab.favicon}
            alt=""
            className="w-4 h-4 rounded-sm object-contain"
            onError={() =>
              setFailedFavicons((prev) => {
                const next = new Set(prev);
                next.add(tab.id);
                return next;
              })
            }
          />
        ) : (
          renderFallbackGlyph(tab.siteType)
        )}
      </div>
    );
  };

  const renderStatusBadge = (status: BrowserTabItem['status']) => {
    switch (status) {
      case 'active':
        return (
          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#10b981]/12 text-[#34d399] border border-[#10b981]/25 inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
            Active
          </span>
        );
      case 'locked':
        return (
          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#f59e0b]/12 text-[#fbbf24] border border-[#f59e0b]/25 inline-flex items-center gap-1">
            <Lock className="w-2.5 h-2.5" />
            Locked
          </span>
        );
      case 'completed':
        return (
          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 inline-flex items-center gap-1">
            <CheckCircle2 className="w-2.5 h-2.5" />
            Perception Ready
          </span>
        );
      case 'inactive':
      default:
        return (
          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-white/[0.04] text-ivory-muted/75 border border-white/[0.08]">
            Inactive
          </span>
        );
    }
  };

  const renderSelectionPill = (isSelected: boolean, isTarget: boolean) => {
    if (isSelected) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-blue-500/15 text-blue-300 border border-blue-500/30 shrink-0">
          <Check className="w-3 h-3 stroke-[2.5]" />
          <span>Selected</span>
        </span>
      );
    }
    if (isTarget) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-blue-500/15 text-blue-300 border border-blue-500/25 shrink-0">
          <CheckCircle2 className="w-3 h-3" />
          <span>Active Agent Target</span>
        </span>
      );
    }
    return null;
  };

  const renderTabMenu = (tab: BrowserTabItem, isTarget: boolean) => (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-label={`More actions for ${tab.title}`}
        onClick={(e) => {
          e.stopPropagation();
          setActiveMenuTabId(activeMenuTabId === tab.id ? null : tab.id);
        }}
        className="p-1.5 rounded-lg hover:bg-white/10 text-ivory-muted hover:text-white transition-colors"
      >
        <MoreVertical className="w-3.5 h-3.5" />
      </button>

      {activeMenuTabId === tab.id && (
        <div className="absolute right-0 mt-1 w-44 bg-[#161b27] border border-white/15 rounded-xl p-1 shadow-2xl z-30 space-y-0.5 text-xs">
          {!isTarget && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectTargetTab(tab.id);
                setActiveMenuTabId(null);
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg text-blue-300 hover:bg-blue-500/15 flex items-center gap-2"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Set as Active Target</span>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleToggleLock(tab.id);
            }}
            className="w-full text-left px-2.5 py-1.5 rounded-lg text-ivory-200 hover:bg-white/10 flex items-center gap-2"
          >
            {tab.status === 'locked' ? (
              <>
                <Unlock className="w-3.5 h-3.5 text-amber-400" />
                <span>Unlock Tab</span>
              </>
            ) : (
              <>
                <Lock className="w-3.5 h-3.5 text-amber-400" />
                <span>Lock Tab</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleCloseTab(tab.id);
            }}
            className="w-full text-left px-2.5 py-1.5 rounded-lg text-rose-300 hover:bg-rose-500/20 flex items-center gap-2"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close Tab</span>
          </button>
        </div>
      )}
    </div>
  );

  const renderGridCard = (tab: BrowserTabItem) => {
    const isTarget = tab.id === selectedTargetTabId;
    const isSelected = selectedTabIds.has(tab.id);

    return (
      <div
        key={tab.id}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        onClick={() => handleCardClick(tab.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleCardClick(tab.id);
          }
        }}
        className={`rounded-2xl border p-3.5 transition-all flex flex-col justify-between gap-3 cursor-pointer relative group select-none ${
          isSelected
            ? 'bg-[#131a29] border-blue-500/40 ring-1 ring-blue-500/50'
            : isTarget
              ? 'bg-[#121622] border-blue-500/25 hover:bg-[#151a28] hover:border-blue-500/40'
              : 'bg-[#10131b] border-white/[0.06] hover:bg-[#131722] hover:border-white/15'
        }`}
      >
        <div className="flex items-start justify-between gap-2.5 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {renderSiteIcon(tab)}
            <div className="min-w-0">
              <h3
                title={tab.title}
                className="text-[13px] font-medium text-ivory-100 group-hover:text-white truncate leading-snug"
              >
                {tab.title}
              </h3>
              <p className="text-[11px] text-ivory-muted/85 truncate mt-0.5 font-normal">
                {tab.domain}
              </p>
            </div>
          </div>

          {renderTabMenu(tab, isTarget)}
        </div>

        <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.05] flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {renderStatusBadge(tab.status)}
            {tab.elementCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                <ShieldCheck className="w-3 h-3 shrink-0" />
                <span>{tab.elementCount} elements grounded</span>
              </span>
            )}
          </div>

          {renderSelectionPill(isSelected, isTarget)}
        </div>
      </div>
    );
  };

  const renderListRow = (tab: BrowserTabItem) => {
    const isTarget = tab.id === selectedTargetTabId;
    const isSelected = selectedTabIds.has(tab.id);

    return (
      <div
        key={tab.id}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        onClick={() => handleCardClick(tab.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleCardClick(tab.id);
          }
        }}
        className={`px-3.5 py-2.5 rounded-2xl border transition-all flex items-center justify-between gap-3 cursor-pointer group select-none ${
          isSelected
            ? 'bg-[#131a29] border-blue-500/40 ring-1 ring-blue-500/50'
            : isTarget
              ? 'bg-[#121622] border-blue-500/25 hover:bg-[#151a28] hover:border-blue-500/40'
              : 'bg-[#10131b] border-white/[0.06] hover:bg-[#131722] hover:border-white/15'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {renderSiteIcon(tab)}
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-ivory-100 group-hover:text-white truncate">
              {tab.title}
            </div>
            <div className="text-[11px] text-ivory-muted/85 truncate flex items-center gap-2 mt-0.5">
              <span>{tab.domain}</span>
              {tab.elementCount > 0 && (
                <>
                  <span className="text-white/20">•</span>
                  <span className="font-mono text-emerald-400 inline-flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 shrink-0" />
                    {tab.elementCount} elements grounded
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {renderStatusBadge(tab.status)}
          {renderSelectionPill(isSelected, isTarget)}
          {renderTabMenu(tab, isTarget)}
        </div>
      </div>
    );
  };

  return (
    <div className="tabs-view relative flex-1 h-full min-w-0 flex flex-col bg-[#07080a] text-ivory-100 font-sans overflow-hidden">
      {/* 1. Header Bar */}
      <header className="tabs-header px-6 pt-5 pb-4 flex items-center justify-between border-b border-white/[0.06] shrink-0 bg-[#07080a]">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white font-sans">Tabs</h1>
          <p className="text-xs text-ivory-muted/75 mt-0.5">
            Click tabs to include them as VisionAgent context
          </p>
        </div>

        {/* Right Search & New Tab Button */}
        <div className="flex items-center gap-3">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-ivory-muted/60 absolute left-3 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tabs by title or domain..."
              className="w-64 bg-[#11141d] border border-white/10 rounded-full pl-9 pr-3.5 py-1.5 text-xs text-ivory-100 placeholder:text-ivory-muted/50 outline-none focus:border-blue-500/40 transition-all"
            />
          </div>

          <button
            type="button"
            onClick={handleOpenNewTab}
            className="min-h-10 px-3.5 py-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.12] border border-white/10 text-ivory-100 font-medium text-xs flex items-center gap-1.5 transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Open New Tab</span>
          </button>
        </div>
      </header>

      {/* 2. Consolidated Filter & Compact Controls Row */}
      <div className="tabs-toolbar px-6 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-3 shrink-0 bg-[#0a0c10] text-xs">
        <div className="tabs-filters flex items-center gap-1.5 overflow-x-auto">
          {visibleFilterChips.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-3 py-1 rounded-full font-medium transition-all flex items-center gap-1.5 shrink-0 border ${
                statusFilter === f.id
                  ? 'bg-white/10 text-white border-white/15'
                  : 'border-transparent text-ivory-muted hover:text-ivory-100 hover:bg-white/[0.04]'
              }`}
            >
              <span>{f.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[11px] font-mono leading-none ${
                  statusFilter === f.id
                    ? 'bg-white/15 text-white'
                    : 'bg-white/[0.05] text-ivory-muted/70'
                }`}
              >
                {f.count}
              </span>
            </button>
          ))}
        </div>

        {/* Grouped Secondary Control Cluster */}
        <div className="tabs-tools flex items-center shrink-0">
          <div className="inline-flex items-center gap-1 bg-[#121622] border border-white/[0.08] rounded-xl p-1">
            {hasMultipleWindows && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsWindowDropdownOpen(!isWindowDropdownOpen)}
                  className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-ivory-200 hover:bg-white/[0.06] transition-colors"
                >
                  <Layers className="w-3.5 h-3.5 text-ivory-muted" />
                  <span>{windowFilter}</span>
                  <ChevronDown className="w-3 h-3 text-ivory-muted" />
                </button>

                {isWindowDropdownOpen && (
                  <div className="absolute right-0 mt-1.5 w-44 bg-[#121622] border border-white/15 rounded-xl p-1 shadow-2xl z-30 space-y-0.5">
                    {['All Windows', ...uniqueWindows].map((win) => (
                      <button
                        key={win}
                        type="button"
                        onClick={() => {
                          setWindowFilter(win);
                          setIsWindowDropdownOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                          windowFilter === win
                            ? 'bg-white/10 text-white font-medium'
                            : 'text-ivory-muted hover:bg-white/5 hover:text-white'
                        }`}
                      >
                        {win}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => handleSelectAll(!allFilteredSelected)}
              aria-pressed={allFilteredSelected}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                allFilteredSelected
                  ? 'bg-blue-500/15 text-blue-300'
                  : 'text-ivory-muted hover:text-ivory-100 hover:bg-white/[0.06]'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              <span>{allFilteredSelected ? 'Clear All' : 'Select All'}</span>
            </button>

            <span className="w-px h-4 bg-white/10 mx-0.5" aria-hidden="true" />

            <button
              type="button"
              onClick={() => setViewMode('grid')}
              title="Grid View"
              aria-label="Grid View"
              aria-pressed={viewMode === 'grid'}
              className={`p-1 rounded-lg transition-colors ${
                viewMode === 'grid'
                  ? 'bg-white/15 text-white'
                  : 'text-ivory-muted hover:text-ivory-200'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              title="List View"
              aria-label="List View"
              aria-pressed={viewMode === 'list'}
              className={`p-1 rounded-lg transition-colors ${
                viewMode === 'list'
                  ? 'bg-white/15 text-white'
                  : 'text-ivory-muted hover:text-ivory-200'
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 3. Main Tabs Content (Grid or List) */}
      <div
        className={`tabs-content flex-1 min-w-0 overflow-y-auto p-6 bg-[#07080a] ${
          selectedTabIds.size >= 2 ? 'pb-24' : ''
        }`}
      >
        {filteredTabs.length === 0 ? (
          <div className="text-center py-16 text-xs text-ivory-muted/60">
            No tabs found matching your query or filter.
          </div>
        ) : (
          <div className="space-y-6">
            {groupedTabs.map((group) => (
              <section key={group.windowName || 'default-window'} className="space-y-3">
                {hasMultipleWindows && group.windowName && (
                  <div className="flex items-center gap-2 text-[11px] font-medium text-ivory-muted/80 uppercase tracking-wider px-0.5">
                    <Layers className="w-3.5 h-3.5 text-ivory-muted/70" />
                    <span>{group.windowName}</span>
                    <span className="text-ivory-muted/50 font-mono">({group.items.length})</span>
                  </div>
                )}

                {viewMode === 'grid' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {group.items.map(renderGridCard)}
                  </div>
                ) : (
                  <div className="space-y-2">{group.items.map(renderListRow)}</div>
                )}
              </section>
            ))}
          </div>
        )}
      </div>

      {/* 4. Floating Action Bar for Multi-Tab Context */}
      {selectedTabIds.size >= 2 && (
        <div className="tabs-floating-bar tabs-floating-bar-enter pointer-events-none absolute bottom-4 inset-x-4 z-30 flex justify-center">
          <div className="pointer-events-auto flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-center gap-3 px-4 py-2.5 rounded-2xl sm:rounded-full bg-[#131926]/95 border border-blue-500/35 shadow-2xl max-w-full">
            <span className="text-xs text-ivory-100 font-medium truncate">
              {selectedTabIds.size} tabs selected — Ask VisionAgent across these tabs
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleChatWithSelected}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-blue-500 hover:bg-blue-400 text-white text-xs font-medium transition-colors"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Chat with Selected</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedTabIds(new Set())}
                aria-label="Clear tab selection"
                title="Clear selection"
                className="p-1.5 rounded-full text-ivory-muted hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
