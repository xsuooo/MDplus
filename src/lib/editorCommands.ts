import { editorViewCtx, parserCtx, type Editor } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { headingIdGenerator } from '@milkdown/kit/preset/commonmark';
import { getMarkdown as utilsGetMarkdown } from '@milkdown/kit/utils';
import {
  history as pmHistory,
  undo as pmUndo,
  redo as pmRedo,
  undoDepth,
  redoDepth,
  closeHistory,
} from '@milkdown/prose/history';
import { Fragment } from '@milkdown/prose/model';
import { Plugin, PluginKey, Selection, type EditorState } from '@milkdown/prose/state';
import { Transform } from '@milkdown/prose/transform';
import { createNodeIndex } from './documentNodes';
import { computeStats } from './stats';
import type { EditorUpdate, OutlineItem } from './types';

export const synchronization = new PluginKey<boolean>('mdplus-synchronization');
const insertionPositions = new PluginKey<ReadonlyMap<object, number>>('mdplus-insertion-positions');
type PositionOperation = { add: object; position: number } | { remove: object };

/** Positions belong to one live editor and map through every real transaction,
 * including input, undo, reload and image migrations during asynchronous I/O. */
export const insertionPositionPlugin = new Plugin<ReadonlyMap<object, number>>({
  key: insertionPositions,
  state: {
    init: () => new Map(),
    apply: (transaction, previous) => {
      if (!transaction.docChanged && !transaction.getMeta(insertionPositions)) return previous;
      const positions = new Map(
        [...previous].map(([key, position]) => [key, transaction.mapping.map(position, 1)]),
      );
      const operation = transaction.getMeta(insertionPositions) as PositionOperation | undefined;
      if (operation && 'add' in operation) positions.set(operation.add, operation.position);
      else if (operation) positions.delete(operation.remove);
      return positions;
    },
  },
});

/** 从 ProseMirror doc 提取标题大纲 */
const headingNodes = createNodeIndex('heading');
export const imageNodes = createNodeIndex('image');
export function extractOutline(doc: import('@milkdown/prose/model').Node): OutlineItem[] {
  return headingNodes(doc).map(({ node, pos }) => ({
    level: node.attrs.level as number,
    text: node.textContent,
    pos,
  }));
}

/** 读取撤销/重做深度(history 插件未启用时安全返回 false) */
export function historyState(doc: EditorState): {
  canUndo: boolean;
  canRedo: boolean;
} {
  try {
    return { canUndo: undoDepth(doc) > 0, canRedo: redoDepth(doc) > 0 };
  } catch {
    return { canUndo: false, canRedo: false };
  }
}

/** 获取当前文档状态；已有原文时无需为初始化再次序列化。 */
export function getCurrentState(editor: Editor, sourceMarkdown?: string): EditorUpdate {
  const markdown = sourceMarkdown ?? editor.action((ctx: Ctx) => utilsGetMarkdown()(ctx));
  const { outline, canUndo, canRedo } = editor.action((ctx: Ctx) => {
    const view = ctx.get(editorViewCtx);
    return {
      outline: extractOutline(view.state.doc),
      ...historyState(view.state),
    };
  });
  return { markdown, outline, stats: computeStats(markdown), canUndo, canRedo };
}

/** 局部同步 Markdown，不抢焦点；调用方接收派生状态，避免把同步当成新输入。 */
export function setMarkdown(editor: Editor, markdown: string, addToHistory = true): EditorUpdate {
  editor.action((ctx: Ctx) => {
    const parser = ctx.get(parserCtx);
    const view = ctx.get(editorViewCtx);
    const parsed = parser(markdown);
    if (!parsed) return;
    const normalized = new Transform(parsed);
    const headingId = ctx.get(headingIdGenerator.key);
    parsed.descendants((node, pos) => {
      if (node.type.name === 'heading')
        normalized.setNodeMarkup(pos, undefined, { ...node.attrs, id: headingId(node) });
    });
    const doc = normalized.doc;
    if (doc.eq(view.state.doc)) return;
    const scroller = view.dom.closest<HTMLElement>('.milkdown-container');
    const top = scroller?.scrollTop;
    const left = scroller?.scrollLeft;
    // Saving pasted images changes attributes, not document structure or selection.
    let tr = view.state.tr;
    for (const { node, pos } of imageNodes(view.state.doc)) {
      const next = doc.nodeAt(pos);
      if (next?.type === node.type && !next.eq(node))
        tr.setNodeMarkup(pos, undefined, next.attrs, next.marks);
    }
    if (tr.doc.eq(doc)) {
      tr.setSelection(Selection.fromJSON(tr.doc, view.state.selection.toJSON()));
    } else {
      const start = view.state.doc.content.findDiffStart(doc.content);
      const end = view.state.doc.content.findDiffEnd(doc.content);
      if (start == null || !end) return;
      const overlap = start - Math.min(end.a, end.b);
      if (overlap > 0) {
        end.a += overlap;
        end.b += overlap;
      }
      tr = view.state.tr.replace(start, end.a, doc.slice(start, end.b));
    }
    tr.setMeta(synchronization, true).setMeta('addToHistory', addToHistory);
    view.dispatch(tr);
    if (scroller && top !== undefined && left !== undefined) {
      scroller.scrollTop = top;
      scroller.scrollLeft = left;
    }
  });
  return getCurrentState(editor);
}

export interface EditorPositionLease {
  read: () => number | null;
  release: () => void;
}

/** Capture synchronously before reading image bytes. Hidden tabs retain their
 * editor; closing/destroying it invalidates this lease rather than redirecting it. */
export function trackEditorPosition(editor: Editor, position: number): EditorPositionLease | null {
  return editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    if (view.isDestroyed || !view.dom.isConnected || !insertionPositions.getState(view.state))
      return null;
    const key = {};
    const at = Math.max(0, Math.min(view.state.doc.content.size, position));
    view.dispatch(
      view.state.tr
        .setMeta(insertionPositions, { add: key, position: at } satisfies PositionOperation)
        .setMeta('addToHistory', false),
    );
    let released = false;
    return {
      read: () =>
        released || view.isDestroyed || !view.dom.isConnected
          ? null
          : (insertionPositions.getState(view.state)?.get(key) ?? null),
      release: () => {
        if (released) return;
        released = true;
        if (!view.isDestroyed)
          view.dispatch(
            view.state.tr
              .setMeta(insertionPositions, { remove: key } satisfies PositionOperation)
              .setMeta('addToHistory', false),
          );
      },
    };
  });
}

export interface ImageInsertion {
  src: string;
  alt?: string;
  title?: string;
}

/** Insert the whole batch in one isolated history event, with schema-valid
 * inline images or a paragraph when the original textblock forbids images. */
export function insertImageBatchAt(
  editor: Editor,
  position: number,
  images: readonly ImageInsertion[],
  foreground = false,
): boolean {
  if (!images.length || images.some((image) => !image.src)) return false;
  return editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    if (view.isDestroyed || !view.dom.isConnected || view.composing) return false;
    const state = view.state;
    const imageType = state.schema.nodes.image;
    const paragraphType = state.schema.nodes.paragraph;
    if (!imageType || !paragraphType || position < 0 || position > state.doc.content.size)
      return false;
    try {
      const fragment = Fragment.fromArray(
        images.map((image) =>
          imageType.create({ src: image.src, alt: image.alt ?? '', title: image.title ?? '' }),
        ),
      );
      const $position = state.doc.resolve(position);
      const tr = state.tr;
      if ($position.parent.isTextblock) {
        const offset = $position.parentOffset;
        const content = $position.parent.content
          .cut(0, offset)
          .append(fragment)
          .append($position.parent.content.cut(offset));
        if ($position.parent.type.validContent(content)) tr.insert(position, fragment);
        else {
          // For code/plain-text blocks, keep both sides with their original
          // node attributes and marks, and put real images between paragraphs.
          const before = $position.parent.cut(0, offset);
          const after = $position.parent.cut(offset);
          tr.replaceWith(
            $position.before(),
            $position.after(),
            Fragment.fromArray([
              ...(before.content.size ? [before] : []),
              paragraphType.create(null, fragment),
              ...(after.content.size ? [after] : []),
            ]),
          );
        }
      } else tr.replaceRangeWith(position, position, paragraphType.create(null, fragment));
      if (!tr.docChanged || tr.doc.textContent !== state.doc.textContent) return false;
      tr.doc.check();
      if (foreground) {
        // Mapping gives the boundary after a plain inline insertion. For a
        // split block use the last image's actual new position instead.
        let end = tr.mapping.map(position, 1);
        const sources = new Set(images.map((image) => image.src));
        tr.doc.descendants((node, pos) => {
          if (node.type === imageType && sources.has(node.attrs.src)) end = pos + node.nodeSize;
        });
        tr.setSelection(Selection.near(tr.doc.resolve(end), 1)).scrollIntoView();
      }
      view.dispatch(closeHistory(tr));
      // A second, non-history boundary keeps immediately following typing out
      // of the drop's one-step undo event, even inside the coalescing window.
      view.dispatch(closeHistory(view.state.tr).setMeta('addToHistory', false));
      if (foreground) view.focus();
      return true;
    } catch (error) {
      console.warn('图片批量插入失败', error);
      return false;
    }
  });
}

const reachableImages = new WeakMap<
  Editor,
  { doc: EditorState['doc']; history: unknown; urls: ReadonlySet<string> }
>();
export const imageHistoryKey = pmHistory().spec.key;
/** Read history through public commands on isolated states; never run live editor plugins. */
export function getEditorImageReferences(editor: Editor): ReadonlySet<string> {
  return editor.action((ctx) => {
    const state = ctx.get(editorViewCtx).state;
    const history = imageHistoryKey?.getState(state);
    const cached = reachableImages.get(editor);
    if (cached?.doc === state.doc && cached.history === history) return cached.urls;
    const urls = new Set<string>();
    const collect = (current: EditorState) => {
      for (const { node } of imageNodes(current.doc)) urls.add(node.attrs.src);
    };
    collect(state);
    // Keep the original history plugin/configuration and its immutable state field.
    // Other plugins can have side effects: Milkdown's tracker writes editorStateCtx
    // even when apply() is called on a shadow rather than the visible editor state.
    const historyPlugin = imageHistoryKey?.get(state);
    const isolated = state.reconfigure({ plugins: historyPlugin ? [historyPlugin] : [] });
    for (const [command, depth] of [
      [pmUndo, undoDepth(isolated)],
      [pmRedo, redoDepth(isolated)],
    ] as const) {
      let shadow = isolated;
      for (let remaining = depth; remaining > 0; remaining--) {
        if (
          !command(shadow, (transaction) => {
            shadow = shadow.apply(transaction);
          })
        )
          break;
        collect(shadow);
      }
    }
    reachableImages.set(editor, { doc: state.doc, history, urls });
    return urls;
  });
}

/** 撤销 */
export function undo(editor: Editor): void {
  editor.action((ctx: Ctx) => {
    const view = ctx.get(editorViewCtx);
    pmUndo(view.state, view.dispatch);
  });
}

/** 重做 */
export function redo(editor: Editor): void {
  editor.action((ctx: Ctx) => {
    const view = ctx.get(editorViewCtx);
    pmRedo(view.state, view.dispatch);
  });
}
