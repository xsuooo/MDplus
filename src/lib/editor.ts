import {
  Editor,
  EditorStatus,
  rootCtx,
  defaultValueCtx,
  serializerCtx,
  editorViewCtx,
} from '@milkdown/kit/core';
import { redoDepth, undoDepth } from '@milkdown/prose/history';
import { Plugin } from '@milkdown/prose/state';
import { commonmark, imageSchema } from '@milkdown/kit/preset/commonmark';
import { gfm, keepTableAlignPlugin } from '@milkdown/kit/preset/gfm';
import { history } from '@milkdown/kit/plugin/history';

import { $prose, $view } from '@milkdown/kit/utils';
import { math, katexOptionsCtx, mathInlineSchema, mathBlockSchema } from './math';
import katex from 'katex';
import { prism } from '@milkdown/plugin-prism';
import { nord } from '@milkdown/theme-nord';
import { mermaidPlugin } from './mermaid';
import { searchPlugin } from './search';
import { computeStats } from './stats';
import { taskListPlugin } from './tasklist';
import { firstClipboardImage } from './sourcePaste';
import {
  cacheMarkdownParser,
  cachedDocSchema,
  configureMarkdownSchemas,
  createSimpleDocument,
} from './markdownSchemas';
import { imageLayoutPlugin, imageSelectionPlugin } from './imageLayout';
import { imageMarqueePlugin } from './imageMarquee';
import { imageView } from './imageView';
import type { MediaPreview } from './media';
import type { EditorUpdate } from './types';
import { isComposingEvent } from './shortcuts';
import {
  extractOutline,
  historyState,
  imageHistoryKey,
  imageNodes,
  insertionPositionPlugin,
  synchronization,
} from './editorCommands';
import { configurePrismTransactions, createTableAlignmentPlugin } from './editorPerformance';
import { flushEditorUpdate, pendingEditorUpdates } from './editorUpdates';
import { TAB_RENDER_MS } from '../config/constants';

import 'katex/dist/katex.min.css';

export {
  getCurrentState,
  getEditorImageReferences,
  insertImageBatchAt,
  redo,
  setMarkdown,
  trackEditorPosition,
  undo,
  type EditorPositionLease,
  type ImageInsertion,
} from './editorCommands';

/** 编辑器更新回调 */
export interface EditorCallbacks {
  onUpdate: (update: EditorUpdate, coalesced?: boolean) => void;
  onActivity?: (update: Pick<EditorUpdate, 'canUndo' | 'canRedo'>) => void;
  /** Coalesce derived Markdown work; immediate activity still records every edit. */
  deferUpdates?: boolean;
  onImagePaste?: (file: File) => Promise<string>;
  imagePreviewUrl?: (url: string) => string;
  subscribeImageSources?: (listener: () => void) => () => void;
  /** Rich document/history attributes use identities; only serialization exposes safe disk URLs. */
  imageTokenForUrl?: (url: string) => string;
  imageUrlForToken?: (token: string) => string;
  onImageReferencesChanged?: () => void;
  onImagePasteSettled?: (token: string) => void;
  captureImagePaste?: () => () => boolean;
  onMediaPreview?: (media: MediaPreview) => void;
  onDocumentLink?: (href: string) => void;
  onSelectionChange?: () => void;
}

/** 构建 Milkdown 编辑器 */
export function createEditor(
  root: HTMLElement,
  content: string,
  callbacks: EditorCallbacks,
): Editor {
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      const simpleDocument = createSimpleDocument(content);
      ctx.set(defaultValueCtx, simpleDocument ? { type: 'json', value: simpleDocument } : content);
      ctx.set(katexOptionsCtx.key, { throwOnError: true, trust: false });
      for (const mathSchema of [mathInlineSchema, mathBlockSchema]) {
        ctx.update(mathSchema.key, (original) => (ctx) => {
          const schema = original(ctx);
          return {
            ...schema,
            toDOM: (node) => {
              try {
                return schema.toDOM!(node);
              } catch (error) {
                if (!(error instanceof katex.ParseError)) throw error;
                const code = mathSchema === mathInlineSchema ? node.textContent : node.attrs.value;
                const dom = document.createElement(
                  mathSchema === mathInlineSchema ? 'span' : 'div',
                );
                dom.dataset.type = node.type.name;
                dom.dataset.value = code;
                const message = document.createElement('span');
                message.className = 'katex-error';
                message.textContent = `公式有误：${code}`;
                message.setAttribute('role', 'alert');
                message.title = error.message;
                message.style.color = 'var(--danger)';
                dom.append(message);
                return dom;
              }
            },
          };
        });
      }
    })
    .config(configureMarkdownSchemas)
    .config(configurePrismTransactions)
    .config((ctx) => {
      if (!callbacks.imageTokenForUrl && !callbacks.imageUrlForToken) return;
      ctx.update(imageSchema.key, (original) => (ctx) => {
        const schema = original(ctx);
        return {
          ...schema,
          parseDOM: schema.parseDOM?.map((rule) => {
            if (!('tag' in rule) || !rule.getAttrs) return rule;
            const getAttrs = rule.getAttrs;
            return {
              ...rule,
              getAttrs: (dom: HTMLElement) => {
                const attrs = getAttrs(dom);
                if (!attrs) return attrs;
                return { ...attrs, src: callbacks.imageTokenForUrl?.(attrs.src) ?? attrs.src };
              },
            };
          }),
          toDOM: schema.toDOM
            ? (node) => {
                const src = callbacks.imageUrlForToken?.(node.attrs.src) ?? node.attrs.src;
                return schema.toDOM!(
                  src === node.attrs.src
                    ? node
                    : node.type.create({ ...node.attrs, src }, node.content, node.marks),
                );
              }
            : undefined,
          parseMarkdown: {
            ...schema.parseMarkdown,
            runner: (state, node, type) =>
              schema.parseMarkdown.runner(
                state,
                {
                  ...node,
                  url: callbacks.imageTokenForUrl?.(String(node.url ?? '')) ?? node.url,
                },
                type,
              ),
          },
          toMarkdown: {
            ...schema.toMarkdown,
            runner: (state, node) => {
              const src = callbacks.imageUrlForToken?.(node.attrs.src) ?? node.attrs.src;
              schema.toMarkdown.runner(
                state,
                src === node.attrs.src
                  ? node
                  : node.type.create({ ...node.attrs, src }, node.content, node.marks),
              );
            },
          },
        };
      });
    })
    .use(commonmark)
    .use(
      gfm.map((plugin) =>
        plugin === keepTableAlignPlugin ? $prose(createTableAlignmentPlugin) : plugin,
      ),
    )
    .use(cachedDocSchema)
    .use(history)
    .use(
      $prose(
        () =>
          new Plugin({
            props: {
              handleDOMEvents: {
                click: (view, event) => {
                  const link =
                    event.target instanceof Element ? event.target.closest('a[href]') : null;
                  if (!link || !view.dom.contains(link)) return false;
                  event.preventDefault();
                  // A plain click only places the caret, so link text stays editable.
                  if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey)
                    return false;
                  callbacks.onDocumentLink?.(link.getAttribute('href') ?? '');
                  return true;
                },
              },
              handleKeyDown: (view, event) => {
                if (
                  isComposingEvent(event) ||
                  event.key !== 'Enter' ||
                  !event.ctrlKey ||
                  event.altKey ||
                  event.shiftKey ||
                  event.metaKey ||
                  !view.state.selection.empty
                )
                  return false;
                const link = view.state.selection.$from
                  .marks()
                  .find((mark) => mark.type.name === 'link');
                if (!link || typeof link.attrs.href !== 'string') return false;
                event.preventDefault();
                if (!event.repeat) callbacks.onDocumentLink?.(link.attrs.href);
                return true;
              },
            },
          }),
      ),
    )
    .use($prose(() => insertionPositionPlugin))
    // Milkdown 的 listener 会防抖 200ms，不能作为保存/关闭的内容源。
    // view.update 在事务提交后同步执行；仅 UI 渲染仍由 App 节流。
    .use(
      $prose(
        (ctx) =>
          new Plugin({
            key: synchronization,
            state: {
              init: () => false,
              apply: (transaction) => transaction.getMeta(synchronization) === true,
            },
            appendTransaction: (transactions, _previous, state) => {
              if (!callbacks.imageTokenForUrl || !transactions.some((item) => item.docChanged))
                return null;
              const tr = state.tr;
              for (const { node, pos } of imageNodes(state.doc)) {
                const src = callbacks.imageTokenForUrl!(node.attrs.src);
                if (src !== node.attrs.src)
                  tr.setNodeMarkup(pos, undefined, { ...node.attrs, src });
              }
              if (!tr.docChanged) return null;
              // Join a user insertion's history event, so its redo stores the token,
              // not a directory-dependent raw URL. Silent sync stays non-history.
              const silent = transactions.every((item) => item.getMeta(synchronization) === true);
              tr.setMeta(synchronization, silent);
              if (transactions.every((item) => item.getMeta('addToHistory') === false))
                tr.setMeta('addToHistory', false);
              return tr;
            },
            view: (view) => {
              const restoreParser = cacheMarkdownParser(ctx);
              const normalize = () => {
                if (!callbacks.imageTokenForUrl || view.isDestroyed) return;
                const tr = view.state.tr;
                for (const { node, pos } of imageNodes(view.state.doc)) {
                  const src = callbacks.imageTokenForUrl!(node.attrs.src);
                  if (src !== node.attrs.src)
                    tr.setNodeMarkup(pos, undefined, { ...node.attrs, src });
                }
                if (tr.docChanged)
                  view.dispatch(tr.setMeta(synchronization, true).setMeta('addToHistory', false));
              };
              const unsubscribe = callbacks.subscribeImageSources?.(normalize);
              // Text-only edits preserve reachability; undo/redo branch changes require a fresh scan.
              let previousImages = imageNodes(view.state.doc).map(({ node }) =>
                String(node.attrs.src),
              );
              let previousUndoDepth = undoDepth(view.state);
              let previousRedoDepth = redoDepth(view.state);
              return {
                update: (view, previous) => {
                  if (
                    view.state.doc !== previous.doc ||
                    imageHistoryKey?.getState(view.state) !== imageHistoryKey?.getState(previous)
                  ) {
                    const images = imageNodes(view.state.doc).map(({ node }) =>
                      String(node.attrs.src),
                    );
                    const imagesChanged =
                      images.length !== previousImages.length ||
                      images.some((src, index) => src !== previousImages[index]);
                    const undoDepthNow = undoDepth(view.state);
                    const redoDepthNow = redoDepth(view.state);
                    const historyNavigation =
                      undoDepthNow < previousUndoDepth || redoDepthNow !== previousRedoDepth;
                    if (imagesChanged || historyNavigation) callbacks.onImageReferencesChanged?.();
                    previousImages = images;
                    previousUndoDepth = undoDepthNow;
                    previousRedoDepth = redoDepthNow;
                  }
                  if (
                    !view.state.selection.eq(previous.selection) ||
                    !view.state.doc.eq(previous.doc)
                  ) {
                    callbacks.onSelectionChange?.();
                  }
                  if (synchronization.getState(view.state)) return;
                  if (view.state.doc.eq(previous.doc)) return;
                  const publish = (coalesced = false) => {
                    if (view.isDestroyed) return;
                    const markdown = ctx.get(serializerCtx)(view.state.doc);
                    const update = {
                      markdown,
                      outline: extractOutline(view.state.doc),
                      stats: computeStats(markdown),
                      ...historyState(view.state),
                    };
                    if (coalesced) callbacks.onUpdate(update, true);
                    else callbacks.onUpdate(update);
                  };
                  if (callbacks.deferUpdates && callbacks.onActivity) {
                    if (!pendingEditorUpdates.has(editor)) {
                      const timer = setTimeout(() => flushEditorUpdate(editor), TAB_RENDER_MS);
                      pendingEditorUpdates.set(editor, { timer, publish: () => publish(true) });
                    }
                    callbacks.onActivity(historyState(view.state));
                    return;
                  }
                  publish();
                },
                destroy: () => {
                  const pending = pendingEditorUpdates.get(editor);
                  if (pending) {
                    clearTimeout(pending.timer);
                    pendingEditorUpdates.delete(editor);
                  }
                  unsubscribe?.();
                  restoreParser();
                },
              };
            },
          }),
      ),
    )
    .use(math)
    .use(prism)
    .use(nord as unknown as import('@milkdown/kit/ctx').MilkdownPlugin)
    .use(mermaidPlugin(callbacks.onMediaPreview))
    .use($prose(() => searchPlugin))
    .use($prose(() => imageLayoutPlugin))
    .use($prose(() => imageSelectionPlugin))
    .use($prose(() => imageMarqueePlugin))
    .use($prose(() => taskListPlugin));

  editor.use(
    $view(imageSchema.node, () =>
      imageView(
        callbacks.imagePreviewUrl ?? ((src) => src),
        callbacks.onMediaPreview,
        callbacks.subscribeImageSources,
      ),
    ),
  );

  // 添加图片粘贴支持
  if (callbacks.onImagePaste) {
    let removePasteListener: (() => void) | null = null;
    editor.onStatusChange((status) => {
      if (status === EditorStatus.Destroyed) {
        removePasteListener?.();
        removePasteListener = null;
      }
    });
    editor.config((ctx) => {
      ctx.get(editorViewCtx);
      // 在编辑器挂载后添加粘贴监听
      setTimeout(() => {
        if (editor.status === EditorStatus.Destroyed) return;
        const view = ctx.get(editorViewCtx);
        const handlePaste = async (e: ClipboardEvent) => {
          const file = firstClipboardImage(e.clipboardData);
          if (!file || !callbacks.onImagePaste) return;
          e.preventDefault();
          const original = view.state;
          const isCurrent = callbacks.captureImagePaste?.();
          let imagePath = '';
          try {
            imagePath = await callbacks.onImagePaste(file);
            if (
              !imagePath ||
              !view.dom.isConnected ||
              view.isDestroyed ||
              view.state !== original ||
              isCurrent?.() === false
            )
              return;
            const { state, dispatch } = view;
            // 插入真正的 image 节点而非纯文本,否则 Markdown 不会渲染成图片。
            const imageType = state.schema.nodes.image;
            if (imageType) {
              const node = imageType.create({ src: imagePath, alt: '', title: '' });
              dispatch(state.tr.replaceSelectionWith(node).scrollIntoView());
            } else {
              dispatch(state.tr.insertText(`![](${imagePath})`));
            }
          } catch (err) {
            console.error('粘贴图片失败', err);
          } finally {
            if (imagePath) callbacks.onImagePasteSettled?.(imagePath);
          }
        };

        // Capture before ProseMirror consumes the text/HTML part of mixed clipboard data.
        view.dom.addEventListener('paste', handlePaste, true);
        removePasteListener = () => view.dom.removeEventListener('paste', handlePaste, true);
      }, 100);
    });
  }

  return editor;
}
