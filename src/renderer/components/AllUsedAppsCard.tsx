import React, { useMemo, useState } from 'react';
import { Activity, ChevronRight, Globe, Monitor } from 'lucide-react';
import type { AppUsageEntry } from '../../shared/types';

interface AllUsedAppsCardProps {
  items: AppUsageEntry[];
}

type FilterTab = 'all' | 'app' | 'url';

const INITIAL_VISIBLE_COUNT = 10;

function formatUsageDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours === 0 && remMins === 0) {
    return '0h total usage';
  }
  return `${hours}h ${remMins}m total usage`;
}

function getCategoryStyle(category: AppUsageEntry['category']): {
  label: string;
  dotClass: string;
  pillClass: string;
} {
  switch (category) {
    case 'productive':
      return {
        label: 'Productive',
        dotClass: 'bg-emerald-500',
        pillClass:
          'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300',
      };
    case 'unproductive':
      return {
        label: 'Unproductive',
        dotClass: 'bg-rose-500',
        pillClass:
          'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300',
      };
    default:
      return {
        label: 'Neutral',
        dotClass: 'bg-slate-400 dark:bg-slate-500',
        pillClass:
          'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
      };
  }
}

export const AllUsedAppsCard: React.FC<AllUsedAppsCardProps> = ({ items }) => {
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [showAll, setShowAll] = useState(false);

  const sortedItems = useMemo(
    () => [...items].sort((a, b) => b.duration_seconds - a.duration_seconds),
    [items],
  );

  const counts = useMemo(() => {
    let app = 0;
    let url = 0;
    for (const item of sortedItems) {
      if (item.type === 'app') app += 1;
      else url += 1;
    }
    return { all: sortedItems.length, app, url };
  }, [sortedItems]);

  const filteredItems = useMemo(() => {
    if (activeTab === 'all') return sortedItems;
    return sortedItems.filter((item) => item.type === activeTab);
  }, [sortedItems, activeTab]);

  const visibleItems = showAll ? filteredItems : filteredItems.slice(0, INITIAL_VISIBLE_COUNT);
  const remainingCount = Math.max(0, filteredItems.length - INITIAL_VISIBLE_COUNT);

  const tabs: { id: FilterTab; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'app', label: 'App', count: counts.app },
    { id: 'url', label: 'URL', count: counts.url },
  ];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-violet-600 dark:text-violet-400" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            All Used Apps &amp; URLs
          </h2>
        </div>
        {counts.all > 0 && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-violet-600 transition-colors hover:text-violet-700 dark:text-violet-400 dark:hover:text-violet-300"
          >
            {showAll ? 'Show Less' : `View All (${counts.all})`}
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="mt-3 flex items-center gap-5 border-b border-slate-200 dark:border-slate-800">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setShowAll(false);
              }}
              className={`relative -mb-px flex items-center gap-1.5 pb-2.5 text-xs font-semibold transition-colors ${
                isActive
                  ? 'border-b-2 border-violet-600 text-violet-600 dark:border-violet-400 dark:text-violet-400'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold leading-none ${
                  isActive
                    ? 'bg-violet-600 text-white dark:bg-violet-500'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Grid */}
      {visibleItems.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400 dark:text-slate-500">
          No apps or URLs recorded yet. Start monitoring to track active usage.
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
          {visibleItems.map((item) => {
            const cat = getCategoryStyle(item.category);
            return (
              <div key={item.id} className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    {item.type === 'url' ? (
                      <Globe className="h-4 w-4" />
                    ) : (
                      <Monitor className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {item.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {formatUsageDuration(item.duration_seconds)}
                    </div>
                  </div>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${cat.pillClass}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${cat.dotClass}`} />
                  {cat.label}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Footer */}
      {remainingCount > 0 && !showAll && (
        <div className="mt-5 flex justify-center">
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="text-xs font-semibold text-violet-600 transition-colors hover:text-violet-700 dark:text-violet-400 dark:hover:text-violet-300"
          >
            + {remainingCount} more items — View All
          </button>
        </div>
      )}
    </div>
  );
};
