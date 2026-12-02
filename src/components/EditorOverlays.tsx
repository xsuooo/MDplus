import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { editorViewCtx, type Editor } from '@milkdown/kit/core';
import { TextSelection } from '@milkdown/prose/state';
import {
  activeHeadingLevel,
  applyLink,
  detectSlashTrigger,
  executeSlashCommand,
  filterSlashItems,
  findLinkRange,
  getTableContext,
  isInsideNode,
  isMarkActive,
  removeLink,
  runTableAction,
  sanitizeEditableLinkHref,
  setHeadingLevel,
  toggleFormatMark,
  type HeadingLevel,
  type InlineFormatMark,
  type LinkRange,
  type SlashItem,
  type SlashTrigger,
  type TableAction,
  type TableContext,
} from '../lib/editorFormatting';
import { isComposingEvent } from '../lib/shortcuts';

interface EditorOverlaysProps {
  editor: Editor | null;
  active: boolean;
  sourceMode: boolean;
  revision: number;
  onDocumentLink?: (href: string) => void;
  onInsertImage?: () => void;
}

interface OverlayPosition {
  left: number;
  top: number;
  placement: 'above' | 'below';
}

type OverlayState =
  | { kind: 'none' }
  | {
      kind: 'slash';
      trigger: SlashTrigger;
      items: SlashItem[];
      position: OverlayPosition;
    }
  | {
      kind: 'bubble';
      position: OverlayPosition;
      marks: Record<InlineFormatMark, boolean>;
      heading: HeadingLevel;
      link: LinkRange | null;
    }
  | {
      kind: 'link';
      link: LinkRange;
      position: OverlayPosition;
    }
  | {
      kind: 'table';
      table: TableContext;
      position: OverlayPosition;
    };

const VIEWPORT_MARGIN = 12;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

function positionAboveOrBelow(
  anchorTop: number,
  anchorBottom: number,
  anchorCenterX: number,
  bounds: DOMRect,
  estimatedWidth: number,
  estimatedHeight: number,
  prefer: 'above' | 'below',
): OverlayPosition {
  const minLeft = Math.max(VIEWPORT_MARGIN, bounds.left + 8);
  const maxLeft = Math.min(window.innerWidth - VIEWPORT_MARGIN, bounds.right - 8) - estimatedWidth;
  const left = clamp(anchorCenterX - estimatedWidth / 2, minLeft, maxLeft);

  const minTop = Math.max(VIEWPORT_MARGIN, bounds.top + 6);
  const maxTop = window.innerHeight - VIEWPORT_MARGIN - estimatedHeight;
  const spaceAbove = anchorTop - minTop;
  const spaceBelow = window.innerHeight - VIEWPORT_MARGIN - anchorBottom;

  const placement: 'above' | 'below' =
    prefer === 'above'
      ? spaceAbove >= estimatedHeight + 8 || spaceAbove >= spaceBelow
        ? 'above'
        : 'below'
      : spaceBelow >= estimatedHeight + 8 || spaceBelow >= spaceAbove
        ? 'below'
        : 'above';

  const rawTop = placement === 'above' ? anchorTop - estimatedHeight - 8 : anchorBottom + 8;
  return {
    left,
    top: clamp(rawTop, minTop, maxTop),
    placement,
  };
}

function isVisibleInBounds(top: number, bottom: number, bounds: DOMRect): boolean {
  return bottom >= bounds.top && top <= bounds.bottom;
}

export const EditorOverlays = memo(function EditorOverlays({
  editor,
  active,
  sourceMode,
  revision,
  onDocumentLink,
  onInsertImage,
}: EditorOverlaysProps) {
  const [overlay, setOverlay] = useState<OverlayState>({ kind: 'none' });
  const [slashIndex, setSlashIndex] = useState(0);
  const [editingLink, setEditingLink] = useState(false);
  const [linkDraft, setLinkDraft] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const pointerDownRef = useRef(false);
  const dismissedSlashRef = useRef<number | null>(null);
  const editingLinkRef = useRef(false);
  const overlayStateRef = useRef<OverlayState>({ kind: 'none' });
  const slashIndexRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  editingLinkRef.current = editingLink;
  overlayStateRef.current = overlay;
  slashIndexRef.current = slashIndex;

  const resetOverlay = useCallback(() => {
    setOverlay((prev) => (prev.kind === 'none' ? prev : { kind: 'none' }));
    setEditingLink(false);
    setLinkError(null);
  }, []);

  const syncOverlay = useCallback(() => {
    if (!editor || !active || sourceMode) {
      resetOverlay();
      return;
    }

    const view = editor.action((ctx) => ctx.get(editorViewCtx));
    if (view.isDestroyed || !view.dom.isConnected) {
      resetOverlay();
      return;
    }

    const overlayFocused = Boolean(
      overlayRef.current &&
      document.activeElement instanceof Node &&
      overlayRef.current.contains(document.activeElement),
    );
    const editorFocused = view.hasFocus();
    if (!editorFocused && !overlayFocused) {
      resetOverlay();
      return;
    }

    if (view.composing) {
      resetOverlay();
      return;
    }

    const scroller = view.dom.closest<HTMLElement>('.milkdown-container');
    const bounds = scroller?.getBoundingClientRect() ?? view.dom.getBoundingClientRect();
    const { state } = view;
    const { selection } = state;

    // 1. Slash command menu on empty paragraph starting with `/`
    const slash = detectSlashTrigger(state);
    if (slash) {
      if (dismissedSlashRef.current !== slash.from) {
        const items = filterSlashItems(slash.query, Boolean(onInsertImage));
        if (items.length > 0) {
          try {
            const caret = view.coordsAtPos(slash.to);
            if (isVisibleInBounds(caret.top, caret.bottom, bounds)) {
              const estHeight = Math.min(280, items.length * 42 + 12);
              const position = positionAboveOrBelow(
                caret.top,
                caret.bottom,
                caret.left + 120,
                bounds,
                252,
                estHeight,
                'below',
              );
              setEditingLink(false);
              setLinkError(null);
              setSlashIndex((idx) => (idx >= items.length ? 0 : idx));
              setOverlay({ kind: 'slash', trigger: slash, items, position });
              return;
            }
          } catch {
            // coordsAtPos can throw during transient layout updates
          }
        }
      }
    } else {
      dismissedSlashRef.current = null;
    }

    // 2. Selection bubble format bar (skip while mouse-dragging selection or in code block)
    if (
      selection instanceof TextSelection &&
      !selection.empty &&
      !isInsideNode(state, 'code_block')
    ) {
      if (pointerDownRef.current) {
        setOverlay((prev) => (prev.kind === 'none' ? prev : { kind: 'none' }));
        return;
      }
      try {
        const start = view.coordsAtPos(selection.from);
        const end = view.coordsAtPos(selection.to);
        const top = Math.min(start.top, end.top);
        const bottom = Math.max(start.bottom, end.bottom);
        if (isVisibleInBounds(top, bottom, bounds)) {
          const centerX =
            Math.abs(start.top - end.top) < 8 ? (start.left + end.right) / 2 : start.left + 80;
          const link = findLinkRange(state);
          const position = positionAboveOrBelow(
            top,
            bottom,
            centerX,
            bounds,
            editingLinkRef.current ? 360 : 340,
            42,
            'above',
          );
          setOverlay({
            kind: 'bubble',
            position,
            marks: {
              strong: isMarkActive(state, 'strong'),
              emphasis: isMarkActive(state, 'emphasis'),
              strike_through: isMarkActive(state, 'strike_through'),
              inlineCode: isMarkActive(state, 'inlineCode'),
            },
            heading: activeHeadingLevel(state),
            link,
          });
          return;
        }
      } catch {
        // Ignore transient coordinate failures
      }
    }

    // 3. Collapsed caret inside a link -> link popover
    if (selection instanceof TextSelection && selection.empty) {
      const link = findLinkRange(state);
      if (link) {
        try {
          const start = view.coordsAtPos(link.from);
          const end = view.coordsAtPos(link.to);
          const top = Math.min(start.top, end.top);
          const bottom = Math.max(start.bottom, end.bottom);
          if (isVisibleInBounds(top, bottom, bounds)) {
            const position = positionAboveOrBelow(
              top,
              bottom,
              (start.left + end.right) / 2,
              bounds,
              editingLinkRef.current ? 360 : 320,
              42,
              'below',
            );
            setOverlay({ kind: 'link', link, position });
            return;
          }
        } catch {
          // Ignore transient coordinate failures
        }
      }

      // 4. Collapsed caret inside a table -> floating table bar docked above the table
      const table = getTableContext(state);
      if (table) {
        const nodeDom = view.nodeDOM(table.pos);
        const tableElement =
          nodeDom instanceof HTMLElement
            ? nodeDom.matches('table')
              ? nodeDom
              : (nodeDom.querySelector('table') ?? nodeDom)
            : null;
        if (tableElement) {
          const rect = tableElement.getBoundingClientRect();
          if (isVisibleInBounds(rect.top, rect.bottom, bounds)) {
            const anchorTop = Math.max(rect.top, bounds.top + 48);
            const position = positionAboveOrBelow(
              anchorTop,
              rect.bottom,
              rect.left + rect.width / 2,
              bounds,
              440,
              38,
              'above',
            );
            setEditingLink(false);
            setLinkError(null);
            setOverlay({ kind: 'table', table, position });
            return;
          }
        }
      }
    }

    resetOverlay();
  }, [active, editor, onInsertImage, resetOverlay, sourceMode]);

  const scheduleSync = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      syncOverlay();
    });
  }, [syncOverlay]);

  useLayoutEffect(() => {
    syncOverlay();
  }, [revision, syncOverlay]);

  useEffect(() => {
    if (editingLink) {
      requestAnimationFrame(() => {
        linkInputRef.current?.focus();
        linkInputRef.current?.select();
      });
    }
  }, [editingLink]);

  // Keep active slash item scrolled into view during keyboard navigation.
  useEffect(() => {
    if (overlay.kind !== 'slash') return;
    const activeItem = overlayRef.current?.querySelector<HTMLElement>(
      `[data-slash-index="${slashIndex}"]`,
    );
    activeItem?.scrollIntoView({ block: 'nearest' });
  }, [overlay.kind, slashIndex]);

  const openLinkEditor = useCallback((initialHref: string) => {
    setLinkDraft(initialHref);
    setLinkError(null);
    setEditingLink(true);
  }, []);

  const submitLink = useCallback(() => {
    if (!editor) return;
    const sanitized = sanitizeEditableLinkHref(linkDraft);
    if (sanitized === null) {
      setLinkError('不支持该链接协议');
      return;
    }
    const ok = sanitized ? applyLink(editor, sanitized) : removeLink(editor);
    if (ok) {
      setEditingLink(false);
      setLinkError(null);
      scheduleSync();
    }
  }, [editor, linkDraft, scheduleSync]);

  const cancelLinkEdit = useCallback(() => {
    setEditingLink(false);
    setLinkError(null);
    if (editor) {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        if (!view.isDestroyed) view.focus();
      });
    }
    scheduleSync();
  }, [editor, scheduleSync]);

  const runSlashItem = useCallback(
    (item: SlashItem, trigger: SlashTrigger) => {
      if (!editor) return;
      dismissedSlashRef.current = null;
      setOverlay({ kind: 'none' });
      executeSlashCommand(editor, item.id, trigger, onInsertImage);
      scheduleSync();
    },
    [editor, onInsertImage, scheduleSync],
  );

  // Wire ProseMirror DOM pointer/focus/scroll/keyboard listeners cleanly.
  useEffect(() => {
    if (!editor || !active || sourceMode) return;
    const view = editor.action((ctx) => ctx.get(editorViewCtx));
    if (view.isDestroyed) return;
    const dom = view.dom;
    const scroller = dom.closest<HTMLElement>('.milkdown-container');

    const onPointerDown = () => {
      pointerDownRef.current = true;
    };
    const onPointerUp = () => {
      if (!pointerDownRef.current) return;
      pointerDownRef.current = false;
      scheduleSync();
    };
    const onFocusIn = () => scheduleSync();
    const onFocusOut = () => {
      // Wait one tick so focus moving into the overlay toolbar doesn't dismiss it.
      requestAnimationFrame(() => syncOverlay());
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposingEvent(event)) return;
      const current = overlayStateRef.current;

      // Capture arrow/enter/escape while the slash menu is visible.
      if (current.kind === 'slash') {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          event.stopPropagation();
          setSlashIndex((idx) => (idx + 1) % current.items.length);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          event.stopPropagation();
          setSlashIndex((idx) => (idx - 1 + current.items.length) % current.items.length);
          return;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          event.stopPropagation();
          const chosen = current.items[slashIndexRef.current] ?? current.items[0];
          if (chosen) runSlashItem(chosen, current.trigger);
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          dismissedSlashRef.current = current.trigger.from;
          setOverlay({ kind: 'none' });
          return;
        }
      }

      // Ctrl+K opens inline link editor for selected text or active link.
      if (
        event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.metaKey &&
        event.key.toLowerCase() === 'k'
      ) {
        const { selection } = view.state;
        const link = findLinkRange(view.state);
        const canLinkSelection =
          selection instanceof TextSelection &&
          !selection.empty &&
          !isInsideNode(view.state, 'code_block');
        if (canLinkSelection || link) {
          event.preventDefault();
          event.stopPropagation();
          openLinkEditor(link?.href ?? '');
          syncOverlay();
        }
      }
    };

    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('focus', onFocusIn);
    dom.addEventListener('blur', onFocusOut);
    dom.addEventListener('keydown', onKeyDown, true);
    scroller?.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });

    return () => {
      pointerDownRef.current = false;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('focus', onFocusIn);
      dom.removeEventListener('blur', onFocusOut);
      dom.removeEventListener('keydown', onKeyDown, true);
      scroller?.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
    };
  }, [active, editor, openLinkEditor, runSlashItem, scheduleSync, sourceMode, syncOverlay]);

  if (overlay.kind === 'none' || !editor || !active || sourceMode) return null;

  const preventFocusLoss = (event: React.MouseEvent) => {
    if (!(event.target instanceof HTMLInputElement)) {
      event.preventDefault();
    }
  };

  if (overlay.kind === 'slash') {
    return (
      <div
        ref={overlayRef}
        className="editor-overlay editor-slash-menu"
        role="listbox"
        aria-label="插入块菜单"
        style={{ left: `${overlay.position.left}px`, top: `${overlay.position.top}px` }}
        onMouseDown={preventFocusLoss}
      >
        {overlay.items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={index === slashIndex}
            data-slash-index={index}
            className={`editor-slash-item${index === slashIndex ? ' active' : ''}`}
            onMouseEnter={() => setSlashIndex(index)}
            onClick={() => runSlashItem(item, overlay.trigger)}
          >
            <span className="editor-slash-badge" aria-hidden="true">
              {item.badge}
            </span>
            <span className="editor-slash-copy">
              <span className="editor-slash-label">{item.label}</span>
              <span className="editor-slash-hint">{item.hint}</span>
            </span>
          </button>
        ))}
      </div>
    );
  }

  if (overlay.kind === 'bubble') {
    const handleMark = (mark: InlineFormatMark) => {
      toggleFormatMark(editor, mark);
      scheduleSync();
    };
    const handleHeading = (level: HeadingLevel) => {
      setHeadingLevel(editor, level);
      scheduleSync();
    };

    return (
      <div
        ref={overlayRef}
        className="editor-overlay editor-bubble-bar"
        role="toolbar"
        aria-label="文本格式"
        style={{ left: `${overlay.position.left}px`, top: `${overlay.position.top}px` }}
        onMouseDown={preventFocusLoss}
      >
        {editingLink ? (
          <form
            className="editor-link-form"
            onSubmit={(event) => {
              event.preventDefault();
              submitLink();
            }}
          >
            <input
              ref={linkInputRef}
              type="text"
              className="editor-link-input"
              aria-label="链接地址"
              placeholder="输入网址或相对文档路径…"
              value={linkDraft}
              onChange={(event) => {
                setLinkDraft(event.target.value);
                setLinkError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !isComposingEvent(event)) {
                  event.preventDefault();
                  cancelLinkEdit();
                }
              }}
            />
            <button type="submit" className="editor-overlay-btn editor-overlay-btn-primary">
              应用
            </button>
            {overlay.link && (
              <button
                type="button"
                className="editor-overlay-btn editor-overlay-btn-danger"
                onClick={() => {
                  removeLink(editor);
                  setEditingLink(false);
                  scheduleSync();
                }}
              >
                移除
              </button>
            )}
            <button type="button" className="editor-overlay-btn" onClick={cancelLinkEdit}>
              取消
            </button>
            {linkError && (
              <span className="editor-link-error" role="alert">
                {linkError}
              </span>
            )}
          </form>
        ) : (
          <>
            <button
              type="button"
              className="editor-overlay-btn editor-overlay-bold"
              aria-pressed={overlay.marks.strong}
              aria-label="加粗"
              title="加粗 (Ctrl+B)"
              onClick={() => handleMark('strong')}
            >
              B
            </button>
            <button
              type="button"
              className="editor-overlay-btn editor-overlay-italic"
              aria-pressed={overlay.marks.emphasis}
              aria-label="斜体"
              title="斜体 (Ctrl+I)"
              onClick={() => handleMark('emphasis')}
            >
              I
            </button>
            <button
              type="button"
              className="editor-overlay-btn editor-overlay-strike"
              aria-pressed={overlay.marks.strike_through}
              aria-label="删除线"
              title="删除线"
              onClick={() => handleMark('strike_through')}
            >
              S
            </button>
            <button
              type="button"
              className="editor-overlay-btn editor-overlay-code"
              aria-pressed={overlay.marks.inlineCode}
              aria-label="行内代码"
              title="行内代码"
              onClick={() => handleMark('inlineCode')}
            >
              {'</>'}
            </button>
            <span className="editor-overlay-sep" aria-hidden="true" />
            {([1, 2, 3] as const).map((level) => (
              <button
                key={level}
                type="button"
                className="editor-overlay-btn"
                aria-pressed={overlay.heading === level}
                aria-label={`标题 ${level}`}
                title={`切换为 ${level} 级标题`}
                onClick={() => handleHeading(level)}
              >
                H{level}
              </button>
            ))}
            <span className="editor-overlay-sep" aria-hidden="true" />
            <button
              type="button"
              className="editor-overlay-btn"
              aria-pressed={Boolean(overlay.link)}
              aria-label="链接"
              title="设置链接 (Ctrl+K)"
              onClick={() => openLinkEditor(overlay.link?.href ?? '')}
            >
              链接
            </button>
          </>
        )}
      </div>
    );
  }

  if (overlay.kind === 'link') {
    return (
      <div
        ref={overlayRef}
        className="editor-overlay editor-link-popover"
        role="dialog"
        aria-label="链接操作"
        style={{ left: `${overlay.position.left}px`, top: `${overlay.position.top}px` }}
        onMouseDown={preventFocusLoss}
      >
        {editingLink ? (
          <form
            className="editor-link-form"
            onSubmit={(event) => {
              event.preventDefault();
              submitLink();
            }}
          >
            <input
              ref={linkInputRef}
              type="text"
              className="editor-link-input"
              aria-label="链接地址"
              placeholder="输入网址或相对文档路径…"
              value={linkDraft}
              onChange={(event) => {
                setLinkDraft(event.target.value);
                setLinkError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !isComposingEvent(event)) {
                  event.preventDefault();
                  cancelLinkEdit();
                }
              }}
            />
            <button type="submit" className="editor-overlay-btn editor-overlay-btn-primary">
              保存
            </button>
            <button type="button" className="editor-overlay-btn" onClick={cancelLinkEdit}>
              取消
            </button>
            {linkError && (
              <span className="editor-link-error" role="alert">
                {linkError}
              </span>
            )}
          </form>
        ) : (
          <>
            <span className="editor-link-href" title={overlay.link.href}>
              {overlay.link.href || '（空链接）'}
            </span>
            <span className="editor-overlay-sep" aria-hidden="true" />
            {overlay.link.href && onDocumentLink && (
              <button
                type="button"
                className="editor-overlay-btn"
                onClick={() => onDocumentLink(overlay.link.href)}
              >
                打开
              </button>
            )}
            <button
              type="button"
              className="editor-overlay-btn"
              onClick={() => openLinkEditor(overlay.link.href)}
            >
              编辑
            </button>
            <button
              type="button"
              className="editor-overlay-btn editor-overlay-btn-danger"
              onClick={() => {
                removeLink(editor);
                scheduleSync();
              }}
            >
              取消链接
            </button>
          </>
        )}
      </div>
    );
  }

  const handleTable = (action: TableAction) => {
    runTableAction(editor, action);
    scheduleSync();
  };

  return (
    <div
      ref={overlayRef}
      className="editor-overlay editor-table-bar"
      role="toolbar"
      aria-label="表格操作"
      style={{ left: `${overlay.position.left}px`, top: `${overlay.position.top}px` }}
      onMouseDown={preventFocusLoss}
    >
      <button
        type="button"
        className="editor-overlay-btn"
        title="在当前行上方插入行"
        disabled={overlay.table.inHeader}
        onClick={() => handleTable('addRowBefore')}
      >
        +上行
      </button>
      <button
        type="button"
        className="editor-overlay-btn"
        title="在当前行下方插入行"
        onClick={() => handleTable('addRowAfter')}
      >
        +下行
      </button>
      <button
        type="button"
        className="editor-overlay-btn"
        title="删除当前行"
        disabled={overlay.table.inHeader || overlay.table.rows <= 2}
        onClick={() => handleTable('deleteRow')}
      >
        删行
      </button>
      <span className="editor-overlay-sep" aria-hidden="true" />
      <button
        type="button"
        className="editor-overlay-btn"
        title="在当前列左侧插入列"
        onClick={() => handleTable('addColBefore')}
      >
        +左列
      </button>
      <button
        type="button"
        className="editor-overlay-btn"
        title="在当前列右侧插入列"
        onClick={() => handleTable('addColAfter')}
      >
        +右列
      </button>
      <button
        type="button"
        className="editor-overlay-btn"
        title="删除当前列"
        disabled={overlay.table.cols <= 1}
        onClick={() => handleTable('deleteCol')}
      >
        删列
      </button>
      <span className="editor-overlay-sep" aria-hidden="true" />
      <button
        type="button"
        className="editor-overlay-btn"
        aria-pressed={overlay.table.alignment === 'left'}
        title="列左对齐"
        onClick={() => handleTable('alignLeft')}
      >
        左
      </button>
      <button
        type="button"
        className="editor-overlay-btn"
        aria-pressed={overlay.table.alignment === 'center'}
        title="列居中对齐"
        onClick={() => handleTable('alignCenter')}
      >
        中
      </button>
      <button
        type="button"
        className="editor-overlay-btn"
        aria-pressed={overlay.table.alignment === 'right'}
        title="列右对齐"
        onClick={() => handleTable('alignRight')}
      >
        右
      </button>
      <span className="editor-overlay-sep" aria-hidden="true" />
      <button
        type="button"
        className="editor-overlay-btn editor-overlay-btn-danger"
        title="删除整个表格"
        onClick={() => handleTable('deleteTable')}
      >
        删表
      </button>
    </div>
  );
});
