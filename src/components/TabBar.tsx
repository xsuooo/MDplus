import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Tab } from '../lib/types';
import { TAB_WHEEL_INITIAL, wheelStep, type TabWheelDirection } from '../lib/tabWheel';
import { IconClose, IconPlus } from './icons';
import { displayPath } from '../lib/paths';
import { formatActionShortcuts, isComposingEvent, type ShortcutBindings } from '../lib/shortcuts';

interface TabBarProps {
  bindings: ShortcutBindings;
  tabs: Tab[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCloseOthers?: (id: string) => void;
  onCloseRight?: (id: string) => void;
  onCopyPath?: (path: string) => void;
  onRevealInExplorer?: (path: string) => void;
  onReorder?: (fromId: string, toId: string) => void;
  onNew: () => void;
  onWheelSwitch?: (direction: TabWheelDirection) => void;
}

interface TabContextMenu {
  tabId: string;
  x: number;
  y: number;
}

function TabTitle({ title }: { title: string }) {
  const [name, extension] = title.split(/(\.(?:md|markdown))$/i);
  return (
    <span className="tab-title">
      {name}
      {extension && <span className="tab-extension">{extension}</span>}
    </span>
  );
}

export const TabBar = memo(function TabBar({
  bindings,
  tabs,
  activeId,
  onSelect,
  onClose,
  onCloseOthers,
  onCloseRight,
  onCopyPath,
  onRevealInExplorer,
  onReorder,
  onNew,
  onWheelSwitch,
}: TabBarProps) {
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const barRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const wheelState = useRef({ ...TAB_WHEEL_INITIAL });
  const wheelHandler = useRef(onWheelSwitch);
  const pendingFocus = useRef<{ id: string; frame: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<TabContextMenu | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  wheelHandler.current = onWheelSwitch;
  const tabCount = tabs.length;
  const newShortcut = formatActionShortcuts(bindings, 'new');

  useLayoutEffect(() => {
    if (pendingFocus.current && pendingFocus.current.id !== activeId) {
      cancelAnimationFrame(pendingFocus.current.frame);
      pendingFocus.current = null;
    }
    const tab = activeId ? tabRefs.current[activeId] : null;
    const strip = stripRef.current;
    if (!tab || !strip) return;
    const box = tab.getBoundingClientRect();
    const visible = strip.getBoundingClientRect();
    const delta =
      box.left < visible.left ? box.left - visible.left : Math.max(0, box.right - visible.right);
    if (delta)
      strip.scrollTo({
        left: strip.scrollLeft + delta,
        behavior: 'instant',
      });
  }, [activeId, tabCount]);

  useEffect(() => {
    const cancelPendingFocus = () => {
      if (!pendingFocus.current) return;
      cancelAnimationFrame(pendingFocus.current.frame);
      pendingFocus.current = null;
    };
    window.addEventListener('pointerdown', cancelPendingFocus, true);
    return () => {
      window.removeEventListener('pointerdown', cancelPendingFocus, true);
      cancelPendingFocus();
    };
  }, []);

  // 滚轮监听需要 passive: false 才能阻止页面滚动,而 React 的 onWheel 是 passive 的,
  // 所以这里自己挂原生监听。
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const onWheel = (event: WheelEvent) => {
      const handler = wheelHandler.current;
      if (!handler) return;
      const result = wheelStep(wheelState.current, event, tabCount, Date.now());
      wheelState.current = result.state;
      if (result.direction === 0) return;
      event.preventDefault();
      handler(result.direction);
    };
    bar.addEventListener('wheel', onWheel, { passive: false });
    return () => bar.removeEventListener('wheel', onWheel);
  }, [tabCount]);

  useEffect(() => {
    if (!contextMenu) return;
    const onOutsidePointer = (event: Event) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setContextMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isComposingEvent(event)) {
        event.preventDefault();
        setContextMenu(null);
      }
    };
    const onDismiss = () => setContextMenu(null);
    // Capture phase ensures clicks on editor surfaces that preventDefault pointerdown still close the menu.
    document.addEventListener('pointerdown', onOutsidePointer, true);
    document.addEventListener('mousedown', onOutsidePointer, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onDismiss);
    window.addEventListener('resize', onDismiss);
    return () => {
      document.removeEventListener('pointerdown', onOutsidePointer, true);
      document.removeEventListener('mousedown', onOutsidePointer, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onDismiss);
      window.removeEventListener('resize', onDismiss);
    };
  }, [contextMenu]);

  const focusTab = (id: string) => {
    if (pendingFocus.current) cancelAnimationFrame(pendingFocus.current.frame);
    pendingFocus.current = {
      id,
      frame: requestAnimationFrame(() => {
        pendingFocus.current = null;
        const tab = tabRefs.current[id];
        if (tab?.getAttribute('aria-selected') === 'true') tab.focus({ preventScroll: true });
      }),
    };
  };

  const selectRelative = (index: number, offset: number) => {
    const nextIndex = (index + offset + tabs.length) % tabs.length;
    const next = tabs[nextIndex];
    if (next) {
      onSelect(next.id);
      focusTab(next.id);
    }
  };

  if (!tabs.length) return null;

  const menuTab = contextMenu ? (tabs.find((t) => t.id === contextMenu.tabId) ?? null) : null;
  const menuTabIndex = menuTab ? tabs.findIndex((t) => t.id === menuTab.id) : -1;
  const menuLeft = contextMenu ? Math.min(contextMenu.x, Math.max(12, window.innerWidth - 212)) : 0;
  const menuTop = contextMenu ? Math.min(contextMenu.y, Math.max(12, window.innerHeight - 220)) : 0;

  return (
    <div className="tabbar" role="tablist" aria-label="打开的文档" ref={barRef}>
      <div className="tabbar-tabs" ref={stripRef}>
        {tabs.map((tab, index) => (
          <div
            key={tab.id}
            role="tab"
            className={`tab${tab.id === activeId ? ' active' : ''}${draggingId === tab.id ? ' tab-dragging' : ''}${dropTargetId === tab.id && draggingId !== tab.id ? ' tab-drop-target' : ''}`}
            draggable={Boolean(onReorder) && tabs.length > 1}
            onDragStart={(event) => {
              if (!onReorder || tabs.length <= 1) return;
              setDraggingId(tab.id);
              setContextMenu(null);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', tab.id);
            }}
            onDragOver={(event) => {
              if (!draggingId || draggingId === tab.id || !onReorder) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              if (dropTargetId !== tab.id) setDropTargetId(tab.id);
            }}
            onDrop={(event) => {
              if (!draggingId || draggingId === tab.id || !onReorder) return;
              event.preventDefault();
              onReorder(draggingId, tab.id);
              setDraggingId(null);
              setDropTargetId(null);
            }}
            onDragEnd={() => {
              setDraggingId(null);
              setDropTargetId(null);
            }}
            onMouseDown={(event) => {
              // Prevent browser autoscroll on middle-click so auxclick closes cleanly.
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              event.stopPropagation();
              setContextMenu(null);
              onClose(tab.id);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              setContextMenu({ tabId: tab.id, x: event.clientX, y: event.clientY });
            }}
            onClick={() => {
              if (pendingFocus.current) {
                cancelAnimationFrame(pendingFocus.current.frame);
                pendingFocus.current = null;
              }
              setContextMenu(null);
              onSelect(tab.id);
            }}
            ref={(element) => {
              tabRefs.current[tab.id] = element;
            }}
            title={tab.path ? displayPath(tab.path) : tab.title}
            tabIndex={tab.id === activeId ? 0 : -1}
            aria-selected={tab.id === activeId}
            aria-label={`${tab.title}${tab.path ? `,${displayPath(tab.path)}` : ''}${tab.dirty || tab.isNew ? ',未保存' : ''}${tab.externalChanged ? ',文件已在其他应用中修改' : ''}`}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelect(tab.id);
              } else if (event.key === 'ArrowRight') {
                event.preventDefault();
                selectRelative(index, 1);
              } else if (event.key === 'ArrowLeft') {
                event.preventDefault();
                selectRelative(index, -1);
              } else if (event.key === 'Home' && tabs[0]) {
                event.preventDefault();
                onSelect(tabs[0].id);
                focusTab(tabs[0].id);
              } else if (event.key === 'End' && tabs[tabs.length - 1]) {
                event.preventDefault();
                onSelect(tabs[tabs.length - 1].id);
                focusTab(tabs[tabs.length - 1].id);
              }
            }}
          >
            <span
              className="tab-dot"
              data-dirty={tab.dirty || tab.isNew ? '1' : '0'}
              data-external={tab.externalChanged ? '1' : '0'}
              title={tab.externalChanged ? '文件已在外部修改' : undefined}
              aria-hidden="true"
            />
            <TabTitle title={tab.title} />
            <button
              className="tab-close"
              onClick={(e) => {
                e.stopPropagation();
                onClose(tab.id);
              }}
              title={`关闭 ${tab.title}`}
              aria-label={`关闭 ${tab.title}`}
            >
              <IconClose size={13} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      <button
        className="tabbar-new"
        onClick={onNew}
        title={`新建文档${newShortcut ? ` (${newShortcut})` : ''}`}
        aria-label="新建文档"
      >
        <IconPlus size={14} strokeWidth={1.8} aria-hidden="true" />
      </button>
      {menuTab && (
        <div
          ref={menuRef}
          className="tab-context-menu"
          role="menu"
          aria-label="标签操作"
          style={{ left: `${menuLeft}px`, top: `${menuTop}px` }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              onClose(menuTab.id);
            }}
          >
            关闭当前标签
          </button>
          {onCloseOthers && (
            <button
              type="button"
              role="menuitem"
              disabled={tabs.length <= 1}
              onClick={() => {
                setContextMenu(null);
                onCloseOthers(menuTab.id);
              }}
            >
              关闭其他标签
            </button>
          )}
          {onCloseRight && (
            <button
              type="button"
              role="menuitem"
              disabled={menuTabIndex < 0 || menuTabIndex >= tabs.length - 1}
              onClick={() => {
                setContextMenu(null);
                onCloseRight(menuTab.id);
              }}
            >
              关闭右侧标签
            </button>
          )}
          {(onCopyPath || onRevealInExplorer) && (
            <div className="toolbar-menu-separator" role="separator" />
          )}
          {onCopyPath && (
            <button
              type="button"
              role="menuitem"
              disabled={!menuTab.path}
              onClick={() => {
                const path = menuTab.path;
                setContextMenu(null);
                if (path) onCopyPath(displayPath(path));
              }}
            >
              复制文件路径
            </button>
          )}
          {onRevealInExplorer && (
            <button
              type="button"
              role="menuitem"
              disabled={!menuTab.path}
              onClick={() => {
                const path = menuTab.path;
                setContextMenu(null);
                if (path) onRevealInExplorer(path);
              }}
            >
              在资源管理器中显示
            </button>
          )}
        </div>
      )}
    </div>
  );
});
