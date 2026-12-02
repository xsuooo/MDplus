import { memo, useState, useEffect, useRef } from 'react';
import { formatActionShortcuts, isComposingEvent, type ShortcutBindings } from '../lib/shortcuts';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BUILD_LABEL } from '../lib/appVersion';
import { Presence } from '../lib/presence';
import {
  IconBrand,
  IconOpen,
  IconNew,
  IconSave,
  IconImage,
  IconSearch,
  IconOutline,
  IconCode,
  IconClock,
  IconMinimize,
  IconMaximize,
  IconClose,
  IconMore,
} from './icons';

/** 惰性获取窗口实例;非 Tauri 环境(浏览器预览)返回 null,不影响渲染 */
function appWindow() {
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
}

interface ToolbarProps {
  bindings: ShortcutBindings;
  onOpen: () => void;
  onNew: () => void;
  onNewExample: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onOpenFolder?: () => void;
  onCopyRichText?: () => void;
  onInsertImage: () => void;
  pickingImage: boolean;
  onExportHTML: () => void;
  onExportPDF: () => void;
  hasActiveTab: boolean;
  activeIsNew: boolean;
  saving: boolean;
  exporting?: boolean;
  onSearch: () => void;
  searchOpen: boolean;
  onToggleOutline: () => void;
  outlineOpen: boolean;
  sourceMode: boolean;
  onToggleSource: () => void;
  onRecent: () => void;
  recentOpen: boolean;
  onOpenShortcuts: () => void;
  onWindowClose: () => void;
}

export const Toolbar = memo(function Toolbar(props: ToolbarProps) {
  const {
    bindings,
    onOpen,
    onNew,
    onNewExample,
    onSave,
    onSaveAs,
    onOpenFolder,
    onCopyRichText,
    onInsertImage,
    pickingImage,
    onExportHTML,
    onExportPDF,
    hasActiveTab,
    activeIsNew,
    saving,
    exporting,
    onSearch,
    searchOpen,
    onToggleOutline,
    outlineOpen,
    sourceMode,
    onToggleSource,
    onRecent,
    recentOpen,
    onOpenShortcuts,
    onWindowClose,
  } = props;
  const newShortcut = formatActionShortcuts(bindings, 'new');
  const openShortcut = formatActionShortcuts(bindings, 'open');
  const saveShortcut = formatActionShortcuts(bindings, 'save');
  const searchShortcut = formatActionShortcuts(bindings, 'search');

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);

  // 菜单只聚焦可用操作；键盘离开时关闭，避免截获编辑器按键。
  useEffect(() => {
    if (!menuOpen) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)',
    );
    first?.focus();

    const handleOutsidePointer = (e: Event) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isComposingEvent(e)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        setMenuOpen(false);
        menuTriggerRef.current?.focus();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ??
          [],
      );
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        e.key === 'ArrowDown' ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
      items[next]?.focus();
    };
    document.addEventListener('pointerdown', handleOutsidePointer, true);
    document.addEventListener('mousedown', handleOutsidePointer, true);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer, true);
      document.removeEventListener('mousedown', handleOutsidePointer, true);
      document.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  return (
    <header className="toolbar" data-tauri-drag-region>
      <div className="toolbar-brand" title={BUILD_LABEL}>
        <span className="toolbar-brand-logo" aria-hidden="true">
          <IconBrand size={18} />
        </span>
        <span className="toolbar-brand-copy">
          <span className="toolbar-brand-mark">
            MD<span className="toolbar-brand-plus">Plus</span>
          </span>
        </span>
      </div>

      <div className="toolbar-group toolbar-file-actions" aria-label="文件操作">
        <button
          className="toolbar-btn toolbar-btn-labeled"
          onClick={onNew}
          title={`新建文档${newShortcut ? ` (${newShortcut})` : ''}`}
        >
          <IconNew size={16} />
          <span className="toolbar-btn-label">新建</span>
        </button>
        <button
          className="toolbar-btn toolbar-btn-labeled"
          onClick={onOpen}
          title={`打开${openShortcut ? ` (${openShortcut})` : ''}`}
        >
          <IconOpen size={16} />
          <span className="toolbar-btn-label">打开</span>
        </button>
        <button
          className="toolbar-btn toolbar-btn-labeled"
          onClick={onSave}
          title={`保存${saveShortcut ? ` (${saveShortcut})` : ''}${activeIsNew ? '，首次保存时选择位置' : ''}`}
          disabled={!hasActiveTab || saving}
        >
          <IconSave size={16} />
          <span className="toolbar-btn-label">保存</span>
        </button>
        <button
          className="toolbar-btn toolbar-btn-secondary toolbar-insert-image"
          onClick={onInsertImage}
          disabled={!hasActiveTab || pickingImage}
          title="插入图片（PNG / JPEG）"
          aria-label="插入本地图片"
          aria-busy={pickingImage}
        >
          <IconImage size={16} aria-hidden="true" />
          <span className="toolbar-btn-label">{pickingImage ? '插入中…' : '插入图片'}</span>
        </button>
        <div
          className="toolbar-dropdown"
          ref={menuRef}
          onBlur={(event) => {
            if (
              event.relatedTarget instanceof Node &&
              !event.currentTarget.contains(event.relatedTarget)
            )
              setMenuOpen(false);
          }}
        >
          <button
            ref={menuTriggerRef}
            className="toolbar-btn toolbar-btn-secondary"
            onClick={() => setMenuOpen(!menuOpen)}
            title="更多文件操作"
            aria-label="更多文件操作"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-busy={Boolean(exporting)}
          >
            <IconMore size={16} />
            <span className="toolbar-btn-label">{exporting ? '导出中…' : '更多'}</span>
          </button>
          <Presence present={menuOpen}>
            <div
              className="toolbar-dropdown-menu"
              role="menu"
              aria-label="更多文件操作"
              onClick={() => {
                setMenuOpen(false);
                menuTriggerRef.current?.focus({ preventScroll: true });
              }}
            >
              <button role="menuitem" onClick={onSaveAs} disabled={!hasActiveTab || saving}>
                另存为
              </button>
              {onOpenFolder && (
                <button role="menuitem" onClick={onOpenFolder}>
                  打开文件夹…
                </button>
              )}
              <div className="toolbar-menu-separator" role="separator" />
              {onCopyRichText && (
                <button
                  role="menuitem"
                  onClick={onCopyRichText}
                  disabled={!hasActiveTab || exporting}
                >
                  复制为富文本
                </button>
              )}
              <button role="menuitem" onClick={onExportHTML} disabled={!hasActiveTab || exporting}>
                导出为 HTML
              </button>
              <button
                role="menuitem"
                title="在打印窗口中选择“Microsoft Print to PDF”以保存 PDF"
                onClick={onExportPDF}
                disabled={!hasActiveTab || exporting}
              >
                打印 / 保存 PDF
              </button>
              <div className="toolbar-menu-separator" role="separator" />
              <button role="menuitem" onClick={onNewExample}>
                打开示例文档
              </button>
            </div>
          </Presence>
        </div>
      </div>

      <div className="toolbar-spacer" onDoubleClick={() => void appWindow()?.toggleMaximize()} />

      <div className="toolbar-group toolbar-view-actions">
        <button
          className={`toolbar-btn toolbar-btn-icon${searchOpen ? ' active' : ''}`}
          onClick={onSearch}
          title={`查找与替换${searchShortcut ? ` (${searchShortcut})` : ''}`}
          aria-label="搜索当前文档"
          aria-pressed={searchOpen}
          disabled={!hasActiveTab}
        >
          <IconSearch size={16} />
        </button>
        <button
          className={`toolbar-btn toolbar-btn-icon${outlineOpen ? ' active' : ''}`}
          onClick={onToggleOutline}
          title={outlineOpen ? '收起目录' : '打开目录'}
          aria-label="打开目录"
          aria-pressed={outlineOpen}
          disabled={!hasActiveTab}
        >
          <IconOutline size={16} />
        </button>
        <button
          className={`toolbar-btn toolbar-btn-mode${sourceMode ? ' active' : ''}`}
          onClick={onToggleSource}
          title={sourceMode ? '返回正文编辑' : '编辑 Markdown 原文'}
          aria-label="切换 Markdown 模式"
          aria-pressed={sourceMode}
          disabled={!hasActiveTab}
        >
          <IconCode size={16} />
          <span className="toolbar-btn-label">Markdown</span>
        </button>
        <button
          className={`toolbar-btn toolbar-btn-icon${recentOpen ? ' active' : ''}`}
          onClick={onRecent}
          title="最近打开"
          aria-label="打开最近文件"
          aria-pressed={recentOpen}
        >
          <IconClock size={16} />
        </button>
        <button
          className="toolbar-btn toolbar-btn-icon shortcut-trigger"
          onClick={onOpenShortcuts}
          title="快捷键设置"
          aria-label="打开快捷键设置"
        >
          <svg
            width={15}
            height={15}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
            aria-hidden="true"
          >
            <rect x="2.5" y="6.5" width="19" height="11" rx="2.5" />
            <path d="M6 10.5h1M9.5 10.5h1M13 10.5h1M16.5 10.5h1M8.5 14.5h7" />
          </svg>
        </button>
      </div>

      <div className="toolbar-sep" />

      <div className="window-controls">
        <button
          className="window-btn"
          title="最小化"
          aria-label="最小化"
          onClick={() => void appWindow()?.minimize()}
        >
          <IconMinimize size={14} />
        </button>
        <button
          className="window-btn"
          title="最大化 / 还原"
          aria-label="最大化 / 还原"
          onClick={() => void appWindow()?.toggleMaximize()}
        >
          <IconMaximize size={13} />
        </button>
        <button
          className="window-btn window-btn-close"
          title="关闭"
          aria-label="关闭窗口"
          onClick={onWindowClose}
        >
          <IconClose size={15} />
        </button>
      </div>
    </header>
  );
});
