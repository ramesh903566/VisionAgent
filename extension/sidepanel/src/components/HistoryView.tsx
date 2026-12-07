import { Search, X } from 'lucide-react';
import { useState } from 'react';
import type { HistoryTaskItem } from '../../../shared/types';

interface HistoryViewProps {
  historyItems: HistoryTaskItem[];
  onDeleteTask: (id: string) => void;
}

function getSiteDomain(rawUrl: string): string {
  try {
    const url = new URL(rawUrl.includes('://') ? rawUrl : `https://${rawUrl}`);
    if (url.protocol === 'tab:') return 'Browser tab';
    return url.hostname.replace(/^www\./, '') || 'Browser tab';
  } catch {
    return 'Browser tab';
  }
}

function getRelativeTime(timestamp: number | undefined, fallback: string | undefined): string {
  if (timestamp === undefined || !Number.isFinite(timestamp)) {
    return fallback || 'Time unavailable';
  }

  const elapsed = Math.max(0, Date.now() - timestamp);
  if (elapsed < 60_000) return 'just now';
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  return `${Math.floor(elapsed / 86_400_000)}d ago`;
}

function getStatusColor(status: HistoryTaskItem['status']): string {
  if (status === 'Completed') return 'bg-emerald-400';
  if (status === 'Failed') return 'bg-red-400';
  return 'bg-amber-400';
}

export function HistoryView({ historyItems, onDeleteTask }: HistoryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const query = searchQuery.trim().toLowerCase();
  const filteredItems = query
    ? historyItems.filter(
        (item) =>
          item.title.toLowerCase().includes(query) ||
          item.url.toLowerCase().includes(query) ||
          getSiteDomain(item.url).toLowerCase().includes(query),
      )
    : historyItems;

  return (
    <div className="history-view flex h-full min-h-0 flex-col overflow-hidden">
      <header className="history-header flex shrink-0 items-center justify-between gap-4 border-b border-white/[0.08] px-6 py-4">
        <div>
          <h1 className="text-sm font-semibold text-ivory-100">History</h1>
          <p className="mt-1 text-xs text-ivory-muted">Recent runs</p>
        </div>
        <div className="relative flex w-full max-w-56 items-center">
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-ivory-muted" />
          <input
            type="search"
            aria-label="Search history"
            placeholder="Search runs..."
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] py-2 pl-9 pr-3 text-sm text-ivory-100 outline-none placeholder:text-ivory-muted focus:border-accent/50"
          />
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <ul className="history-run-list mx-auto w-full max-w-3xl px-6 py-2">
          {filteredItems.map((item) => (
            <li
              key={item.id}
              className="history-run group flex min-w-0 items-center gap-3 border-b border-white/[0.06] py-3 last:border-b-0"
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${getStatusColor(item.status)}`}
                role="img"
                aria-label={`${item.status} run`}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ivory-100" title={item.title}>
                  {item.title}
                </p>
                <p className="mt-1 truncate text-xs text-ivory-muted">
                  {getSiteDomain(item.url)} · {getRelativeTime(item.timestamp, item.fullTimestamp || item.time)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onDeleteTask(item.id)}
                aria-label={`Delete run: ${item.title}`}
                title="Delete run"
                className="history-delete-button shrink-0 rounded-md p-1.5 text-ivory-muted opacity-100 transition-colors hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
          {filteredItems.length === 0 && (
            <li className="py-12 text-center text-sm text-ivory-muted">
              {historyItems.length === 0 ? 'No runs yet.' : 'No matching runs.'}
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
