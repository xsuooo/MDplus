import { $view } from '@milkdown/kit/utils';
import { isComposingEvent } from './shortcuts';
import { codeBlockSchema } from '@milkdown/kit/preset/commonmark';
import type { EditorView, NodeViewConstructor } from '@milkdown/prose/view';
import type { Node as PMNode } from '@milkdown/prose/model';
import { errorMessage } from './errors';
import { NodeSelection } from '@milkdown/prose/state';
import type { MediaPreview } from './media';
import { renderDiagramMedia } from './diagramRender';
import { normalizeBodyFont, type BodyFont } from './editorFont';
import { THEME_FADE_MS, afterThemeFade } from './themeFade';
import { registerMermaidRenderer } from './mermaidTheme';

export { refreshMermaidTheme } from './mermaidTheme';

/**
 * Mermaid 图表渲染插件。
 * Milkdown 的 $view 对返回 null 不回退默认视图,因此这里接管所有代码块:
 *  - language 为 mermaid 时渲染为图表，选中、查看与编辑分别操作;
 *  - 其它语言渲染为普通可编辑代码块。
 */
const mermaidView =
  (onPreview?: (media: MediaPreview) => void): NodeViewConstructor =>
  (node: PMNode, view: EditorView, getPos: () => number | undefined) => {
    const lang = String(node.attrs.language ?? '').toLowerCase();

    /* ---------- 非 mermaid:普通代码块 ---------- */
    if (lang !== 'mermaid') {
      const dom = document.createElement('div');
      dom.className = 'md-code-block';
      const controls = document.createElement('div');
      controls.className = 'md-code-controls';
      controls.contentEditable = 'false';
      const label = document.createElement('span');
      label.className = 'md-code-language';
      label.textContent = lang || '文本';
      const status = document.createElement('span');
      status.className = 'md-code-status';
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      status.setAttribute('aria-atomic', 'true');
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'md-code-copy';
      copy.textContent = '复制';
      copy.title = '复制代码块内容';
      copy.setAttribute('aria-label', '复制代码块内容');
      controls.append(label, status, copy);
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      if (lang) code.className = `language-${lang}`;
      pre.appendChild(code);
      dom.append(controls, pre);

      let currentNode = node;
      let isDestroyed = false;
      let copying = false;
      let resetTimer: ReturnType<typeof setTimeout> | undefined;
      // Keep pointer copying out of the document selection and undo history.
      controls.onmousedown = (event) => event.preventDefault();
      copy.onclick = async () => {
        if (copying || isDestroyed) return;
        copying = true;
        clearTimeout(resetTimer);
        copy.setAttribute('aria-disabled', 'true');
        copy.setAttribute('aria-busy', 'true');
        copy.textContent = '复制中…';
        delete copy.dataset.state;
        status.textContent = '';
        try {
          await navigator.clipboard.writeText(currentNode.textContent);
          if (isDestroyed) return;
          copy.textContent = '已复制';
          copy.dataset.state = 'copied';
          copy.title = '已复制到剪贴板';
          status.textContent = '代码块内容已复制到剪贴板';
          resetTimer = setTimeout(() => {
            copy.textContent = '复制';
            copy.title = '复制代码块内容';
            delete copy.dataset.state;
            status.textContent = '';
          }, 2000);
        } catch {
          if (isDestroyed) return;
          copy.textContent = '复制失败';
          copy.dataset.state = 'error';
          copy.title = '请点击重试，或选中文本后按 Ctrl+C 复制';
          status.textContent = '复制失败。请点击重试，或选中文本后按 Ctrl+C 复制。';
        } finally {
          copying = false;
          if (!isDestroyed) {
            copy.removeAttribute('aria-disabled');
            copy.removeAttribute('aria-busy');
          }
        }
      };
      return {
        dom,
        contentDOM: code,
        update(next: PMNode): boolean {
          const nextLang = String(next.attrs.language ?? '').toLowerCase();
          if (next.type !== node.type || nextLang === 'mermaid') return false;
          currentNode = next;
          code.className = nextLang ? `language-${nextLang}` : '';
          label.textContent = nextLang || '文本';
          return true;
        },
        // View-owned attributes/chrome are not code edits; keep observing text and selection.
        ignoreMutation: (mutation) =>
          mutation.type !== 'selection' &&
          (mutation.type === 'attributes' || !code.contains(mutation.target)),
        stopEvent: (event) => event.target instanceof Node && controls.contains(event.target),
        destroy: () => {
          isDestroyed = true;
          clearTimeout(resetTimer);
          copy.onclick = null;
        },
      };
    }

    /* ---------- mermaid 图表视图 ---------- */
    const dom = document.createElement('div');
    dom.className = 'md-mermaid-node';
    const holder = document.createElement('div');
    holder.className = 'md-mermaid-holder';
    const contentPre = document.createElement('pre');
    contentPre.className = 'md-mermaid-contentdom';
    const contentCode = document.createElement('code');
    contentPre.appendChild(contentCode);
    dom.appendChild(holder);
    dom.appendChild(contentPre);
    const controls = document.createElement('div');
    controls.className = 'md-media-controls';
    controls.contentEditable = 'false';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'md-mermaid-edit';
    edit.textContent = '编辑图表';
    const enlarge = document.createElement('button');
    enlarge.type = 'button';
    enlarge.className = 'md-mermaid-enlarge';
    enlarge.textContent = '放大查看';
    enlarge.setAttribute('aria-label', '放大查看图表');
    enlarge.disabled = true;
    controls.append(edit, enlarge);
    dom.append(controls);

    let currentCode = node.textContent;
    let isDestroyed = false;
    let isEditing = false;
    let renderToken = 0;
    let pendingRender: AbortController | undefined;
    let finishPendingLoad: (() => void) | undefined;
    let warmController: AbortController | undefined;
    let warmIdentity: string | undefined;
    let warmTimer: ReturnType<typeof setTimeout> | undefined;
    let leaveTimer: ReturnType<typeof setTimeout> | undefined;
    let leaveOverlay: HTMLDivElement | undefined;
    let media: MediaPreview | undefined;
    let layout: { identity: string; width: number; height: number } | undefined;
    let previewIdentity: string | undefined;
    let displayedPreview: HTMLDivElement | undefined;
    const previews = new Map<'light' | 'dark', { preview: HTMLDivElement; media: MediaPreview }>();
    let sourceInput: HTMLTextAreaElement | undefined;
    const select = () => {
      const pos = getPos();
      if (pos == null || view.isDestroyed) return;
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
      view.focus();
    };
    holder.onclick = (event) => {
      if (!isEditing) {
        event.stopPropagation();
        select();
      }
    };
    controls.addEventListener('mousedown', (event) => event.preventDefault());
    edit.onclick = () => {
      select();
      showEditor(holder, currentCode);
    };
    enlarge.onclick = () => {
      select();
      if (media) onPreview?.(media);
    };

    /** 当前主题,mermaid 也跟随 */
    function diagramTheme(): 'dark' | 'light' {
      const theme = document.documentElement.dataset.theme;
      return theme === 'dark' ? 'dark' : 'light';
    }

    function clearLeaveOverlay(): void {
      clearTimeout(leaveTimer);
      leaveTimer = undefined;
      leaveOverlay?.remove();
      leaveOverlay = undefined;
    }

    function cancelWarm(): void {
      clearTimeout(warmTimer);
      warmTimer = undefined;
      warmController?.abort();
      warmController = undefined;
      warmIdentity = undefined;
    }

    function buildPreview(nextMedia: MediaPreview): {
      preview: HTMLDivElement;
      image: HTMLImageElement;
    } {
      const preview = document.createElement('div');
      preview.className = 'md-mermaid-preview';
      const image = document.createElement('img');
      image.src = nextMedia.src;
      image.draggable = false;
      image.alt = 'Mermaid 图表预览';
      image.style.width = `${nextMedia.width}px`;
      image.style.aspectRatio = `${nextMedia.width} / ${nextMedia.height}`;
      preview.append(image);
      return { preview, image };
    }

    function showPreview(
      nextPreview: HTMLDivElement,
      nextMedia: MediaPreview,
      crossFade: boolean,
    ): void {
      const reducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const canCrossFade =
        crossFade &&
        !reducedMotion &&
        displayedPreview !== undefined &&
        displayedPreview !== nextPreview &&
        holder.contains(displayedPreview) &&
        holder.scrollLeft === 0 &&
        holder.scrollWidth <= holder.clientWidth;

      clearLeaveOverlay();
      holder.className = 'md-mermaid-holder';
      if (canCrossFade && displayedPreview) {
        const overlay = displayedPreview.cloneNode(true) as HTMLDivElement;
        overlay.className = 'md-mermaid-preview-leaving';
        overlay.setAttribute('aria-hidden', 'true');
        holder.replaceChildren(nextPreview, overlay);
        leaveOverlay = overlay;
        // Start the opacity fade in the same frame as the surface theme transition.
        void overlay.offsetWidth;
        overlay.classList.add('md-mermaid-preview-leaving-active');
        const finishLeave = () => {
          if (leaveOverlay === overlay) clearLeaveOverlay();
        };
        overlay.addEventListener('transitionend', finishLeave, { once: true });
        leaveTimer = setTimeout(finishLeave, THEME_FADE_MS + 60);
      } else if (holder.firstElementChild !== nextPreview || holder.childElementCount !== 1) {
        holder.replaceChildren(nextPreview);
      }
      displayedPreview = nextPreview;
      media = nextMedia;
      enlarge.disabled = !onPreview;
      dom.classList.remove('loading');
    }

    function scheduleWarmAlternate(
      code: string,
      identity: string,
      font: BodyFont,
      alternate: 'light' | 'dark',
    ): void {
      if (isDestroyed || isEditing || previews.has(alternate)) return;
      if (warmIdentity === identity && (warmTimer !== undefined || warmController)) return;
      cancelWarm();
      warmIdentity = identity;
      const controller = new AbortController();
      warmController = controller;
      warmTimer = setTimeout(() => {
        warmTimer = undefined;
        void (async () => {
          try {
            if (
              isDestroyed ||
              isEditing ||
              controller.signal.aborted ||
              previewIdentity !== identity ||
              previews.has(alternate)
            )
              return;
            await afterThemeFade();
            if (
              isDestroyed ||
              isEditing ||
              controller.signal.aborted ||
              previewIdentity !== identity ||
              previews.has(alternate)
            )
              return;
            const nextMedia = await renderDiagramMedia(code, alternate, font, {
              signal: controller.signal,
              reuse: true,
            });
            if (
              isDestroyed ||
              controller.signal.aborted ||
              previewIdentity !== identity ||
              previews.has(alternate)
            )
              return;
            if (layout?.identity === identity) {
              nextMedia.width = layout.width;
              nextMedia.height = layout.height;
            }
            const { preview, image } = buildPreview(nextMedia);
            if (!(image.complete && image.naturalWidth > 0)) {
              if (typeof image.decode === 'function') {
                await image.decode();
              } else {
                await new Promise<void>((resolve, reject) => {
                  image.addEventListener('load', () => resolve(), { once: true });
                  image.addEventListener('error', () => reject(new Error('图表预热图像无法解码')), {
                    once: true,
                  });
                });
              }
            }
            if (
              isDestroyed ||
              controller.signal.aborted ||
              previewIdentity !== identity ||
              previews.has(alternate)
            )
              return;
            previews.set(alternate, { preview, media: nextMedia });
          } catch {
            // Background warming is best-effort; foreground render handles failures.
          } finally {
            if (warmController === controller) {
              warmController = undefined;
              warmIdentity = undefined;
            }
          }
        })();
      }, 180);
    }

    /** 异步渲染图表 */
    async function renderDiagram(code: string): Promise<void> {
      const token = ++renderToken;
      pendingRender?.abort();
      finishPendingLoad?.();
      if (isDestroyed) return;
      // The constructor starts rendering before ProseMirror attaches this node.
      // Read inherited font settings only after it belongs to its actual tab.
      if (!dom.isConnected) await Promise.resolve();
      if (isDestroyed || token !== renderToken) return;
      const font = normalizeBodyFont(
        dom.closest<HTMLElement>('[data-body-font]')?.dataset.bodyFont,
      );
      const theme = diagramTheme();
      const alternate: 'light' | 'dark' = theme === 'dark' ? 'light' : 'dark';
      const identity = `${font}\0${code}`;
      if (previewIdentity !== identity) cancelWarm();
      const cached = previewIdentity === identity ? previews.get(theme) : undefined;
      if (cached) {
        // Editing only detaches the decoded preview. An unchanged blur or a
        // return to this theme restores it synchronously without flashing controls.
        const shouldCrossFade =
          displayedPreview !== undefined && displayedPreview !== cached.preview;
        showPreview(cached.preview, cached.media, shouldCrossFade);
        scheduleWarmAlternate(code, identity, font, alternate);
        return;
      }

      const controller = new AbortController();
      pendingRender = controller;
      dom.classList.add('loading');
      enlarge.disabled = true;
      let preview: HTMLDivElement | undefined;

      try {
        clearLeaveOverlay();
        holder.className = 'md-mermaid-holder';
        if (displayedPreview) {
          if (holder.firstElementChild !== displayedPreview || holder.childElementCount !== 1)
            holder.replaceChildren(displayedPreview);
        } else holder.replaceChildren();
        // Mermaid lays out synchronously for a long time. After a theme change the surfaces
        // finish their color fade first; the current diagram stays in place meanwhile.
        await afterThemeFade();
        if (isDestroyed || token !== renderToken) return;
        const nextMedia = await renderDiagramMedia(code, theme, font, {
          signal: controller.signal,
          reuse: true,
        });
        if (isDestroyed || token !== renderToken) return;
        // Mermaid themes can differ by a few border pixels. Only content/font
        // changes may resize the document; a color change retains its layout box.
        if (layout?.identity === identity) {
          nextMedia.width = layout.width;
          nextMedia.height = layout.height;
        } else layout = { identity, width: nextMedia.width, height: nextMedia.height };
        // Load the replacement invisibly without collapsing the current diagram.
        const built = buildPreview(nextMedia);
        preview = built.preview;
        const image = built.image;
        preview.classList.add('md-mermaid-preview-pending');
        const ready = new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            image.removeEventListener('load', finish);
            image.removeEventListener('error', fail);
            if (finishPendingLoad === finish) finishPendingLoad = undefined;
          };
          const finish = () => {
            cleanup();
            resolve();
          };
          const fail = () => {
            cleanup();
            reject(new Error('图表图像无法解码'));
          };
          finishPendingLoad = finish;
          image.addEventListener('load', finish, { once: true });
          image.addEventListener('error', fail, { once: true });
        });
        holder.appendChild(preview);
        await ready;
        if (isDestroyed || token !== renderToken) {
          preview.remove();
          return;
        }
        preview.classList.remove('md-mermaid-preview-pending');
        const sameDiagram = previewIdentity === identity;
        // Retain only the current source/font's two decoded theme variants.
        if (!sameDiagram) {
          previews.clear();
          previewIdentity = identity;
        }
        previews.set(theme, { preview, media: nextMedia });
        showPreview(preview, nextMedia, sameDiagram);
        scheduleWarmAlternate(code, identity, font, alternate);
      } catch (err) {
        preview?.remove();
        if (isDestroyed || token !== renderToken) return;
        clearLeaveOverlay();
        cancelWarm();
        media = undefined;
        displayedPreview = undefined;
        enlarge.disabled = true;
        holder.textContent = `图表无法预览。请点击“编辑图表”检查内容。\n${errorMessage(err)}`;
        holder.className = 'md-mermaid-holder md-mermaid-error';
        dom.classList.remove('loading');
      } finally {
        if (pendingRender === controller) pendingRender = undefined;
      }
    }

    /** 显示源码编辑区 */
    function showEditor(holder: HTMLElement, code: string): void {
      isEditing = true;
      controls.hidden = true;
      renderToken += 1;
      pendingRender?.abort();
      finishPendingLoad?.();
      cancelWarm();
      clearLeaveOverlay();
      dom.classList.remove('loading');
      holder.className = 'md-mermaid-holder md-mermaid-editing';
      const ta = document.createElement('textarea');
      sourceInput = ta;
      ta.className = 'md-mermaid-textarea';
      ta.setAttribute('aria-label', 'Mermaid 图表内容');
      ta.value = code;
      const bar = document.createElement('div');
      bar.className = 'md-mermaid-bar';
      const hint = document.createElement('span');
      hint.className = 'md-mermaid-hint';
      hint.textContent = '编辑 Mermaid 图表';
      const btn = document.createElement('button');
      btn.className = 'md-mermaid-commit';
      btn.textContent = '预览';
      bar.appendChild(hint);
      bar.appendChild(btn);

      holder.replaceChildren(bar, ta);

      const write = (): void => {
        if (isDestroyed || !isEditing) return;
        const value = ta.value;
        const changed = value !== currentCode;
        currentCode = value;
        const pos = getPos();
        // 内容有变化才 dispatch(避免 blur 产生无意义的撤销历史);
        // pos 为 null 说明节点已销毁/替换,直接跳过写回
        if (pos != null) {
          const nodeAt = view.state.doc.nodeAt(pos);
          if (
            nodeAt?.type.name === 'code_block' &&
            String(nodeAt.attrs.language).toLowerCase() === 'mermaid' &&
            changed
          ) {
            const tr = view.state.tr.insertText(value, pos + 1, pos + nodeAt.nodeSize - 1);
            view.dispatch(tr);
          }
        }
      };
      const commit = (): void => {
        if (isDestroyed || !isEditing) return;
        write();
        isEditing = false;
        sourceInput = undefined;
        controls.hidden = false;
        // The matching decoded preview is restored immediately when unchanged.
        void renderDiagram(currentCode);
      };
      // Save/recovery must see the draft even when Ctrl+S never blurs this textarea.
      ta.addEventListener('input', write);
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', commit);
      ta.addEventListener('blur', commit);
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !isComposingEvent(e)) {
          e.preventDefault();
          ta.blur();
        }
      });
      ta.focus();
    }

    void renderDiagram(currentCode);

    // 注册到主题刷新集合,销毁时移除
    const unregisterRenderer = registerMermaidRenderer(() =>
      isEditing ? Promise.resolve() : renderDiagram(currentCode),
    );

    return {
      dom,
      // 隐藏的 contentDOM,让 ProseMirror 与文档文本保持同步
      contentDOM: contentCode,
      update(node: PMNode): boolean {
        if (String(node.attrs.language ?? '').toLowerCase() !== 'mermaid') return false;
        if (node.textContent !== currentCode) {
          currentCode = node.textContent;
          if (isEditing && sourceInput) sourceInput.value = currentCode;
          else void renderDiagram(currentCode);
        }
        return true;
      },
      ignoreMutation: () => true,
      stopEvent: (event) =>
        event.target instanceof Element &&
        !!event.target.closest('.md-media-controls, .md-mermaid-textarea, .md-mermaid-bar'),
      destroy: () => {
        isDestroyed = true;
        pendingRender?.abort();
        finishPendingLoad?.();
        cancelWarm();
        clearLeaveOverlay();
        previews.clear();
        displayedPreview = undefined;
        unregisterRenderer();
      },
    };
  };

export const mermaidPlugin = (onPreview?: (media: MediaPreview) => void) =>
  $view(codeBlockSchema.node, () => mermaidView(onPreview));
