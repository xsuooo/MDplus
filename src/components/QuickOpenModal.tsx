import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { isComposingEvent } from '../lib/shortcuts';
import { displayPath, pathKey } from '../lib/paths';
import type { RecentFile, Tab } from '../lib/types';
import type { WorkspaceFileEntry } from '../lib/workspaceFs';

export interface QuickOpenCandidate {
  key: string;
  title: string;
  subtitle: string;
  badge: '已打开' | '工作区' | '最近';
  tabId?: string;
  path?: string;
}

export function buildQuickOpenCandidates(
  tabs: readonly Tab[],
  workspaceFiles: readonly WorkspaceFileEntry[],
  recentFiles: readonly RecentFile[],
  query: string,
): QuickOpenCandidate[] {
  const items: QuickOpenCandidate[] = [];
  const seenPaths = new Set<string>();

  for (const tab of tabs) {
    if (tab.path) seenPaths.add(pathKey(tab.path));
    items.push({
      key: `tab:${tab.id}`,
      title: tab.title,
      subtitle: tab.path ? displayPath(tab.path) : '未保存草稿',
      badge: '已打开',
      tabId: tab.id,
      path: tab.path ?? undefined,
    });
  }

  for (const file of workspaceFiles) {
    const id = pathKey(file.path);
    if (seenPaths.has(id)) continue;
    seenPaths.add(id);
    items.push({
      key: `ws:${id}`,
      title: file.name,
      subtitle: file.relativePath,
      badge: '工作区',
      path: file.path,
    });
  }

  for (const recent of recentFiles) {
    const id = pathKey(recent.path);
    if (seenPaths.has(id)) continue;
    seenPaths.add(id);
    items.push({
      key: `recent:${id}`,
      title: recent.name,
      subtitle: displayPath(recent.path),
      badge: '最近',
      path: recent.path,
    });
  }

  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return items;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const haystack = `${item.title} ${item.subtitle}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

interface QuickOpenModalProps {
  tabs: readonly Tab[];
  workspaceFiles: readonly WorkspaceFileEntry[];
  recentFiles: readonly RecentFile[];
  onSelectTab: (tabId: string) => void;
  onOpenPath: (path: string) => void;
  onClose: () => void;
}

export const QuickOpenModal = memo(function QuickOpenModal({
  tabs,
  workspaceFiles,
  recentFiles,
  onSelectTab,
  onOpenPath,
  onClose,
}: QuickOpenModalProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const candidates = useMemo(
    () => buildQuickOpenCandidates(tabs, workspaceFiles, recentFiles, query),
    [tabs, workspaceFiles, recentFiles, query],
  );

  const clampedIndex = candidates.length ? Math.min(selectedIndex, candidates.length - 1) : 0;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>(
      `[data-quick-index="${clampedIndex}"]`,
    );
    active?.scrollIntoView({ block: 'nearest' });
  }, [clampedIndex]);

  const choose = (item: QuickOpenCandidate) => {
    onClose();
    if (item.tabId) onSelectTab(item.tabId);
    else if (item.path) onOpenPath(item.path);
  };

  return (
    <div
      className="modal-mask quick-open-mask"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="modal quick-open-modal"
        role="dialog"
        aria-modal="true"
        aria-label="快速切换文档"
      >
        <input
          ref={inputRef}
          type="text"
          className="quick-open-input"
          aria-label="搜索已打开、工作区或最近文档"
          placeholder="输入文件名或路径快速切换 / 打开…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelectedIndex(0);
          }}
          onKeyDown={(event) => {
            if (isComposingEvent(event)) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              onClose();
            } else if (event.key === 'ArrowDown' && candidates.length) {
              event.preventDefault();
              setSelectedIndex((idx) => (idx + 1) % candidates.length);
            } else if (event.key === 'ArrowUp' && candidates.length) {
              event.preventDefault();
              setSelectedIndex((idx) => (idx - 1 + candidates.length) % candidates.length);
            } else if (event.key === 'Enter' && candidates[clampedIndex]) {
              event.preventDefault();
              choose(candidates[clampedIndex]);
            }
          }}
        />
        <div ref={listRef} className="quick-open-list" role="listbox" aria-label="文档列表">
          {candidates.length === 0 ? (
            <div className="quick-open-empty">未找到匹配的文档</div>
          ) : (
            candidates.map((item, index) => (
              <button
                key={item.key}
                type="button"
                role="option"
                aria-selected={index === clampedIndex}
                data-quick-index={index}
                className={`quick-open-item${index === clampedIndex ? ' active' : ''}`}
                onMouseEnter={() => setSelectedIndex(index)}
                onClick={() => choose(item)}
              >
                <span className="quick-open-main">
                  <span className="quick-open-title">{item.title}</span>
                  <span className="quick-open-subtitle" title={item.subtitle}>
                    {item.subtitle}
                  </span>
                </span>
                <span className="quick-open-badge">{item.badge}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
});
