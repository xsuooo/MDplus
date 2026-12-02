import {
  memo,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { OutlineItem } from '../lib/types';
import type { WorkspaceFolderState } from '../hooks/useWorkspaceFolder';
import { pathKey } from '../lib/paths';
import { folderBaseName, parentDirectory } from '../lib/workspaceFs';
import {
  OUTLINE_WIDTH_MAX,
  OUTLINE_WIDTH_MIN,
  OUTLINE_WIDTH_STEP,
  normalizeOutlineWidth,
} from '../lib/outlineWidth';
import { IconClose } from './icons';

export type SidebarTab = 'outline' | 'files';

interface OutlinePanelProps {
  open: boolean;
  onToggle: () => void;
  items: OutlineItem[];
  status?: 'loading' | 'error';
  onJump: (pos: number) => void;
  width: number;
  onWidthChange: (width: number) => void;
  activeTab?: SidebarTab;
  onTabChange?: (tab: SidebarTab) => void;
  workspaceFolder?: WorkspaceFolderState;
  activeFilePath?: string | null;
  onOpenFile?: (path: string) => void;
}

/** 目录面板:收起时完全隐藏,仅由工具栏按钮开关。 */
export const OutlinePanel = memo(function OutlinePanel({
  open,
  onToggle,
  items,
  status,
  onJump,
  width,
  onWidthChange,
  activeTab: controlledTab,
  onTabChange,
  workspaceFolder,
  activeFilePath,
  onOpenFile,
}: OutlinePanelProps) {
  const [resizing, setResizing] = useState(false);
  const [internalTab, setInternalTab] = useState<SidebarTab>('outline');
  const [fileQuery, setFileQuery] = useState('');
  const currentTab: SidebarTab = workspaceFolder ? (controlledTab ?? internalTab) : 'outline';
  const selectTab = (next: SidebarTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const activeKey = activeFilePath ? pathKey(activeFilePath) : null;
  const activeParentDir = activeFilePath ? parentDirectory(activeFilePath) : null;
  const filteredFiles = useMemo(() => {
    if (!workspaceFolder) return [];
    const q = fileQuery.trim().toLowerCase();
    if (!q) return workspaceFolder.files;
    return workspaceFolder.files.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) || entry.relativePath.toLowerCase().includes(q),
    );
  }, [fileQuery, workspaceFolder]);
  // 拖拽期间用 ref 记录起点,避免每次 pointermove 都重建闭包
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!open || event.button !== 0) return;
    event.preventDefault();
    drag.current = { startX: event.clientX, startWidth: width };
    // 指针捕获失败不应中断拖拽:后续 pointermove 仍然会派发到同一个元素上。
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    setResizing(true);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    onWidthChange(normalizeOutlineWidth(current.startWidth + (event.clientX - current.startX)));
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    setResizing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const nudge = (delta: number) => onWidthChange(normalizeOutlineWidth(width + delta));

  const style = { '--outline-width': `${width}px` } as CSSProperties;

  return (
    <aside
      className={`outline${open ? '' : ' collapsed'}${resizing ? ' outline-resizing' : ''}`}
      aria-label="文档目录"
      aria-hidden={!open}
      {...{ inert: open ? undefined : '' }}
      style={style}
    >
      {open && (
        <button
          className="outline-toggle outline-toggle-raised"
          onClick={onToggle}
          title="收起目录"
          aria-label="收起目录"
        >
          <IconClose size={14} />
        </button>
      )}
      <div className="outline-content">
        <div className="outline-header">
          {workspaceFolder ? (
            <div className="sidebar-tabs" role="group" aria-label="侧边栏视图">
              <button
                type="button"
                className={`sidebar-tab${currentTab === 'outline' ? ' active' : ''}`}
                aria-pressed={currentTab === 'outline'}
                onClick={() => selectTab('outline')}
              >
                目录
              </button>
              <button
                type="button"
                className={`sidebar-tab${currentTab === 'files' ? ' active' : ''}`}
                aria-pressed={currentTab === 'files'}
                onClick={() => selectTab('files')}
              >
                文件
              </button>
            </div>
          ) : (
            <span className="outline-title">目录</span>
          )}
        </div>
        {currentTab === 'files' && workspaceFolder ? (
          <div className="outline-body workspace-body" aria-label="工作区文件">
            {!workspaceFolder.root ? (
              <div className="workspace-empty">
                <p>打开一个文件夹，在这里快速浏览并切换其中的 Markdown 文稿。</p>
                <div className="workspace-empty-actions">
                  <button
                    type="button"
                    className="btn btn-primary workspace-action-btn"
                    onClick={() => void workspaceFolder.openFolder()}
                  >
                    打开文件夹
                  </button>
                  {activeParentDir && (
                    <button
                      type="button"
                      className="btn workspace-action-btn"
                      onClick={() => void workspaceFolder.openFolder(activeParentDir)}
                    >
                      打开当前文稿所在目录
                    </button>
                  )}
                </div>
                {workspaceFolder.error && (
                  <div className="workspace-error" role="alert">
                    {workspaceFolder.error}
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="workspace-toolbar">
                  <span className="workspace-folder-name" title={workspaceFolder.root}>
                    {folderBaseName(workspaceFolder.root)}
                  </span>
                  <div className="workspace-toolbar-actions">
                    <button
                      type="button"
                      className="workspace-mini-btn"
                      title="刷新文件夹"
                      aria-label="刷新文件夹"
                      onClick={() => void workspaceFolder.refreshFolder()}
                    >
                      刷新
                    </button>
                    <button
                      type="button"
                      className="workspace-mini-btn"
                      title="切换文件夹"
                      aria-label="切换文件夹"
                      onClick={() => void workspaceFolder.openFolder()}
                    >
                      切换
                    </button>
                    <button
                      type="button"
                      className="workspace-mini-btn"
                      title="关闭文件夹"
                      aria-label="关闭文件夹"
                      onClick={() => {
                        setFileQuery('');
                        workspaceFolder.closeFolder();
                      }}
                    >
                      关闭
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  className="workspace-filter-input"
                  aria-label="筛选工作区文件"
                  placeholder="筛选 Markdown 文件…"
                  value={fileQuery}
                  onChange={(event) => setFileQuery(event.target.value)}
                />
                {workspaceFolder.error && (
                  <div className="workspace-error" role="alert">
                    {workspaceFolder.error}
                  </div>
                )}
                {workspaceFolder.loading ? (
                  <div className="outline-empty" role="status">
                    正在读取文件夹…
                  </div>
                ) : filteredFiles.length === 0 ? (
                  <div className="outline-empty">
                    {workspaceFolder.files.length === 0
                      ? '该文件夹下暂无 Markdown 文稿'
                      : '没有匹配的文件'}
                  </div>
                ) : (
                  <div className="workspace-file-list" role="list">
                    {filteredFiles.map((entry) => {
                      const isCurrent = activeKey !== null && pathKey(entry.path) === activeKey;
                      const nested = entry.relativePath.includes('/');
                      return (
                        <button
                          key={entry.path}
                          type="button"
                          role="listitem"
                          className={`workspace-file-item${isCurrent ? ' active' : ''}`}
                          aria-current={isCurrent ? 'page' : undefined}
                          title={entry.relativePath}
                          onClick={() => onOpenFile?.(entry.path)}
                        >
                          <span className="workspace-file-name">{entry.name}</span>
                          {nested && (
                            <span className="workspace-file-rel">{entry.relativePath}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="outline-body">
            {status ? (
              <div className="outline-empty" role={status === 'error' ? 'alert' : 'status'}>
                {status === 'error'
                  ? '目录读取失败，请修改文稿或重新打开目录后重试。'
                  : '正在更新目录…'}
              </div>
            ) : items.length === 0 ? (
              <div className="outline-empty">暂无标题</div>
            ) : (
              items.map((item, i) => (
                <button
                  key={`${item.pos}-${i}`}
                  className="outline-item"
                  data-level={item.level}
                  style={{ paddingLeft: 8 + (item.level - 1) * 12 }}
                  onClick={() => onJump(item.pos)}
                  title={item.text}
                  type="button"
                >
                  <span className={`outline-bullet lv${item.level}`} />
                  <span className="outline-text">{item.text}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
      {open && (
        <div
          className="outline-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整目录宽度"
          aria-valuemin={OUTLINE_WIDTH_MIN}
          aria-valuemax={OUTLINE_WIDTH_MAX}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={beginDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') {
              event.preventDefault();
              nudge(-OUTLINE_WIDTH_STEP);
            } else if (event.key === 'ArrowRight') {
              event.preventDefault();
              nudge(OUTLINE_WIDTH_STEP);
            }
          }}
        />
      )}
    </aside>
  );
});
