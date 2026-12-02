import { LIMITS, PRINT_LOAD_TIMEOUT_MS } from '../config/constants';
import { save } from '@tauri-apps/plugin-dialog';
import { DOMSerializer } from '@milkdown/prose/model';
import { parserCtx, type Editor } from '@milkdown/kit/core';
import katex from 'katex';
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript';
import { exportHtmlFile } from './fileOps';
import { BODY_FONTS, CODE_FONTS, type BodyFont, type CodeFont } from './editorFont';
import { embeddedFonts, dataURL } from './fontResources';
import { renderDiagramMedia } from './diagramRender';
import documentCSS from '../styles/document.css?raw';
import katexCSS from 'katex/dist/katex.min.css?raw';
import prismCSS from 'prismjs/themes/prism.css?raw';
import katexLicense from 'katex/LICENSE?raw';
import mermaidLicense from 'mermaid/LICENSE?raw';

const mathFonts = import.meta.glob('/node_modules/katex/dist/fonts/*.woff2', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

export interface ExportSnapshot {
  title: string;
  content: HTMLElement;
  bodyFont: BodyFont;
  codeFont: CodeFont;
}

/** Count UTF-8 without allocating another export-sized byte buffer. */
export function exportByteLength(text: string): number {
  let bytes = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      at + 1 < text.length &&
      text.charCodeAt(at + 1) >= 0xdc00 &&
      text.charCodeAt(at + 1) <= 0xdfff
    ) {
      bytes += 4;
      at += 1;
    } else bytes += 3;
  }
  return bytes;
}

export function assertExportBytes(bytes: number, limit = LIMITS.htmlExportBytes): void {
  if (!Number.isFinite(bytes) || bytes < 0 || bytes > limit)
    throw new Error(
      `导出内容超过 ${(limit / 1024 / 1024).toFixed(0)} MiB 上限，请减少图片或拆分文档后重试。`,
    );
}

/** Capture parser/model data and frozen image references before any dialog/await. */
export function captureExport(
  editor: Editor,
  markdown: string,
  title: string,
  bodyFont: BodyFont,
  codeFont: CodeFont,
  resolveImage: (src: string) => string,
): ExportSnapshot {
  const content = document.createElement('div');
  content.className = 'ProseMirror';
  editor.action((ctx) => {
    const doc = ctx.get(parserCtx)(markdown);
    if (!doc) throw new Error('无法解析当前文档');
    const serializer = DOMSerializer.fromSchema(doc.type.schema);
    const nodes = { ...serializer.nodes };
    nodes.code_block = (node) => [
      'pre',
      ['code', { 'data-language': String(node.attrs.language ?? '') }, node.textContent],
    ];
    for (const name of ['math_inline', 'math_block']) {
      nodes[name] = (node) => {
        const element = document.createElement(name === 'math_inline' ? 'span' : 'div');
        element.innerHTML = katex.renderToString(
          name === 'math_inline' ? node.textContent : node.attrs.value,
          { displayMode: name === 'math_block', throwOnError: true, trust: false },
        );
        return element;
      };
    }
    const listItem = nodes.list_item;
    nodes.list_item = (node) => {
      if (typeof node.attrs.checked !== 'boolean') return listItem(node);
      const dom = document.createElement('li'),
        text = document.createElement('div'),
        box = document.createElement('input');
      box.type = 'checkbox';
      box.disabled = true;
      box.className = 'md-task-checkbox';
      if (node.attrs.checked) box.setAttribute('checked', '');
      dom.append(box, text);
      return { dom, contentDOM: text };
    };
    content.append(new DOMSerializer(nodes, serializer.marks).serializeFragment(doc.content));
  });
  content.querySelectorAll('img').forEach((image) => {
    image.src = resolveImage(image.getAttribute('src') ?? '');
    image.removeAttribute('srcset');
    image.loading = 'eager';
  });
  content.querySelectorAll('p').forEach((paragraph) => {
    if (
      paragraph.querySelector('img') &&
      [...paragraph.childNodes].every((node) =>
        node.nodeType === Node.TEXT_NODE
          ? !node.textContent?.trim()
          : node instanceof Element &&
            (['IMG', 'BR'].includes(node.tagName) ||
              // Milkdown serializes a soft break as a whitespace span, not a BR.
              (node.matches('span[data-type="hardbreak"]') && !node.textContent?.trim())),
      )
    ) {
      paragraph.classList.add('md-image-only');
    }
  });
  content.querySelectorAll('a').forEach((link) => {
    if (!/^(https?:|mailto:|#)/i.test(link.getAttribute('href') ?? ''))
      link.removeAttribute('href');
    link.setAttribute('rel', 'noopener noreferrer');
  });
  return { title, content, bodyFont, codeFont };
}

function escapeHTML(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );
}

async function mathCSS(): Promise<string> {
  let css = katexCSS;
  for (const [face] of katexCSS.matchAll(/@font-face\s*\{[^}]*\}/g)) {
    const file = face.match(/url\((?:["']?)(?:fonts\/)?([^)"']+\.woff2)/)?.[1];
    if (!file) throw new Error('公式字体清单不完整');
    const src = await dataURL(mathFonts[`/node_modules/katex/dist/fonts/${file}`]);
    css = css.replace(face, face.replace(/src:[^;}]*/, `src:url("${src}") format("woff2")`));
  }
  return css;
}

export async function buildExport(snapshot: ExportSnapshot): Promise<string> {
  // Check repeated large resources before outerHTML can create an enormous string.
  let imageBytes = 0;
  for (const image of snapshot.content.querySelectorAll('img, image')) {
    imageBytes += exportByteLength(
      image.getAttribute('src') ??
        image.getAttribute('href') ??
        image.getAttribute('xlink:href') ??
        '',
    );
    assertExportBytes(imageBytes);
  }
  const content = snapshot.content.cloneNode(true) as HTMLElement;
  const body = BODY_FONTS.find((font) => font.id === snapshot.bodyFont)!;
  const code = CODE_FONTS.find((font) => font.id === snapshot.codeFont)!;
  const fonts = await embeddedFonts(snapshot.bodyFont, snapshot.codeFont);
  assertExportBytes(imageBytes + exportByteLength(fonts.css));
  for (const block of content.querySelectorAll<HTMLElement>('pre > code[data-language]')) {
    const language = block.dataset.language!.toLowerCase();
    if (language === 'mermaid') {
      const media = await renderDiagramMedia(block.textContent ?? '', 'light', snapshot.bodyFont);
      const svg = new DOMParser().parseFromString(media.svg, 'text/html').querySelector('svg')!;
      svg.style.cssText = `width:${media.width}px;max-width:100%;height:auto`;
      const diagram = document.createElement('div');
      diagram.className = 'export-diagram';
      diagram.append(svg);
      block.parentElement!.replaceWith(diagram);
    } else if (Prism.languages[language]) {
      block.innerHTML = Prism.highlight(
        block.textContent ?? '',
        Prism.languages[language],
        language,
      );
    }
  }
  // A local/missing/remote resource is a failed export, never an empty placeholder.
  for (const image of content.querySelectorAll('img, image')) {
    const attr = image.tagName.toLowerCase() === 'img' ? 'src' : 'href';
    const src = image.getAttribute(attr) ?? image.getAttribute('xlink:href') ?? '';
    if (!/^data:image\/(?:png|jpeg|gif|webp|bmp|svg\+xml|avif|x-icon)[;,]/i.test(src)) {
      throw new Error(`图片尚未内嵌或不可读取：${src.slice(0, 160)}。请修复图片后重试。`);
    }
    const probe = new Image();
    probe.src = src;
    try {
      await probe.decode();
    } catch {
      throw new Error('图片数据无法解码，已中止导出');
    }
  }
  for (const element of content.querySelectorAll('style, [style]')) {
    const css =
      element.tagName.toLowerCase() === 'style'
        ? (element.textContent ?? '')
        : (element.getAttribute('style') ?? '');
    if (
      /@import/i.test(css) ||
      [...css.matchAll(/url\(\s*["']?([^)"']+)/gi)].some((match) => !/^(#|data:)/i.test(match[1]))
    ) {
      throw new Error('图表包含外部样式资源，无法保证离线完整性');
    }
  }
  const notices: string[] = [];
  for (const license of fonts.licenses) {
    const url = new URL(`/font-licenses/${license}`, document.baseURI).href;
    if (license.endsWith('.pdf'))
      notices.push(
        `<p>本作品使用 MiSans，版权归 Xiaomi Technology Co., Ltd.。<a download="MiSans-License.pdf" href="${await dataURL(url)}">完整字体许可协议（内嵌 PDF）</a></p>`,
      );
    else {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`无法保留字体许可：${license}`);
      notices.push(`<pre>${escapeHTML(await response.text())}</pre>`);
    }
  }
  const math = content.querySelector('.katex') ? await mathCSS() : '';
  if (math) notices.push(`<pre>${escapeHTML(katexLicense)}</pre>`);
  if (content.querySelector('.export-diagram'))
    notices.push(`<pre>${escapeHTML(mermaidLicense)}</pre>`);
  const css = `
    :root { color-scheme:light; --font-body:${body.family}; --font-code:${code.family}; --body-strong-weight:${body.strongWeight};
      --reading-leading:1.75; --code-leading:1.6; --code-size:14px; --radius:7px; --radius-sm:5px;
      --text:#344054; --text-strong:#172333; --text-muted:#667085; --border:#dce4ea; --border-strong:#c7d3dc;
      --accent:#0f766e; --accent-text:#0b615b; --accent-soft:#d4e9e5; --code-bg:#edf2f6; --code-text:#334155;
      --quote-bg:#f1f6f7; --quote-border:#b9d7d5; --table-stripe:#f2f6f8; }
    * { box-sizing:border-box; } body { margin:32px auto; padding:0 24px; max-width:768px; background:white; font:16px/1.75 ${body.family}; }
    ${fonts.css}\n${documentCSS}\n${prismCSS}\n${math}
    .milkdown .ProseMirror { outline:none; } .milkdown .ProseMirror p.md-image-only > img { width:auto; }
    .export-diagram { margin:1.2em 0; text-align:center; break-inside:avoid; } .export-diagram svg { display:block; margin:auto; }
    .milkdown .ProseMirror pre { white-space:pre-wrap; overflow-wrap:anywhere; }
    .milkdown .ProseMirror pre code { white-space:inherit; } .milkdown .ProseMirror .tableWrapper { overflow:visible; }
    .milkdown .ProseMirror table { table-layout:fixed; } .milkdown .ProseMirror th, .milkdown .ProseMirror td { overflow-wrap:anywhere; }
    .export-notices { margin-top:40px; font:12px/1.5 sans-serif; color:#667085; } .export-notices pre { white-space:pre-wrap; }
    @page { margin:16mm; } @media print { body { margin:0; padding:0; max-width:none; } .export-notices { display:none; }
      h1,h2,h3,h4,h5,h6 { break-after:avoid; } p { orphans:3; widows:3; } tr, img { break-inside:avoid; }
      .milkdown .ProseMirror img, .export-diagram svg { max-height:245mm; object-fit:contain; }
      * { print-color-adjust:exact; -webkit-print-color-adjust:exact; } }
  `;
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
    <title>${escapeHTML(snapshot.title)}</title><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head>
    <body><main class="milkdown">${content.outerHTML}</main><details class="export-notices"><summary>内嵌字体许可</summary>${notices.join('\n')}</details></body></html>`;
  assertExportBytes(exportByteLength(html));
  return html;
}

/** Returns false on cancellation; callers must not announce a successful write. */
export async function exportHTML(snapshot: ExportSnapshot): Promise<boolean> {
  const html = await buildExport(snapshot);
  const path = await save({
    defaultPath: `${snapshot.title.replace(/\.(md|markdown)$/i, '')}.html`,
    filters: [{ name: 'HTML', extensions: ['html'] }],
    title: '导出 HTML',
  });
  if (!path) return false;
  await exportHtmlFile(path, html);
  return true;
}

/** Print the same frozen, fully-loaded light document without touching the editor. */
export async function exportPDF(snapshot: ExportSnapshot): Promise<void> {
  const html = await buildExport(snapshot);
  // Tauri adds CSP style hashes. Apply trusted generated styles through CSSOM
  // instead of relaxing the host CSP or letting inherited hashes block srcdoc.
  const shell = new DOMParser().parseFromString(html, 'text/html');
  const rules = [...shell.querySelectorAll('style')]
    .map((style) => {
      const css = style.textContent ?? '';
      style.remove();
      return css;
    })
    .join('\n');
  shell.querySelectorAll<HTMLElement>('[style]').forEach((element) => {
    element.setAttribute('data-print-style', element.getAttribute('style')!);
    element.removeAttribute('style');
  });
  const frame = document.createElement('iframe');
  frame.className = 'export-print-frame';
  frame.title = 'PDF 导出预览';
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0';
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('打印页面加载超时')), PRINT_LOAD_TIMEOUT_MS);
      frame.onload = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    frame.srcdoc = shell.documentElement.outerHTML;
    document.body.append(frame);
    await loaded;
    const doc = frame.contentDocument!,
      win = frame.contentWindow!;
    const Sheet = (win as unknown as { CSSStyleSheet: typeof CSSStyleSheet }).CSSStyleSheet;
    const sheet = new Sheet();
    sheet.replaceSync(rules);
    doc.adoptedStyleSheets = [sheet];
    doc.querySelectorAll<HTMLElement>('[data-print-style]').forEach((element) => {
      element.style.cssText = element.getAttribute('data-print-style')!;
      element.removeAttribute('data-print-style');
    });
    // Font loading starts during layout, not merely when the stylesheet is adopted.
    void doc.body.offsetHeight;
    await doc.fonts.ready;
    await Promise.all([...doc.images].map((image) => image.decode()));
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        win.removeEventListener('afterprint', finish);
        resolve();
      };
      win.addEventListener('afterprint', finish, { once: true });
      try {
        win.print();
      } catch (error) {
        win.removeEventListener('afterprint', finish);
        reject(error);
      }
    });
  } finally {
    frame.remove();
  }
}

const RICH_INLINE_STYLES: Record<string, string> = {
  h1: 'font-size:1.75em;font-weight:600;line-height:1.35;margin:1.2em 0 0.55em;padding-bottom:0.3em;border-bottom:1px solid #dce4ea;color:#172333;',
  h2: 'font-size:1.45em;font-weight:600;line-height:1.35;margin:1.1em 0 0.5em;color:#172333;',
  h3: 'font-size:1.25em;font-weight:600;line-height:1.35;margin:1em 0 0.45em;color:#172333;',
  h4: 'font-size:1.1em;font-weight:600;line-height:1.4;margin:0.9em 0 0.4em;color:#172333;',
  h5: 'font-size:1em;font-weight:600;line-height:1.4;margin:0.8em 0 0.35em;color:#172333;',
  h6: 'font-size:0.94em;font-weight:600;line-height:1.4;margin:0.8em 0 0.35em;color:#344054;',
  p: 'margin:0 0 0.85em;line-height:1.75;color:#344054;',
  blockquote:
    'margin:1em 0;padding:0.5em 1em;border-left:3px solid #b5422c;background:#f6f5ee;color:#383b32;',
  pre: 'margin:1em 0;padding:12px 16px;border-radius:6px;background:#eff0e8;color:#334155;font-family:Consolas,monospace;font-size:13px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;',
  code: 'padding:0.15em 0.38em;border-radius:4px;background:#eff0e8;color:#334155;font-family:Consolas,monospace;font-size:0.9em;',
  table: 'width:100%;border-collapse:collapse;margin:1em 0;font-size:14px;line-height:1.6;',
  th: 'border:1px solid #c7d3dc;padding:8px 12px;background:#f2f3eb;color:#172333;font-weight:600;text-align:left;',
  td: 'border:1px solid #c7d3dc;padding:8px 12px;color:#344054;text-align:left;',
  ul: 'margin:0.75em 0;padding-left:1.6em;color:#344054;',
  ol: 'margin:0.75em 0;padding-left:1.6em;color:#344054;',
  li: 'margin:0.3em 0;line-height:1.7;',
  a: 'color:#a63823;text-decoration:underline;',
  hr: 'border:none;border-top:1px solid #c7d3dc;margin:1.5em 0;',
  img: 'max-width:100%;height:auto;border-radius:4px;',
};

function directTaskCheckbox(item: HTMLElement): HTMLInputElement | null {
  for (const input of item.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
    if (input.closest('li') === item) return input;
  }
  return null;
}

function extractStructuredPlainText(node: Node, listDepth = 0): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? '';
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') return '\n';
  if (tag === 'hr') return '\n\n---\n\n';
  if (tag === 'img') {
    const alt = el.getAttribute('alt')?.trim();
    return alt ? `[${alt}]` : '';
  }
  if (tag === 'pre') {
    const code = (el.textContent ?? '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    return code ? `\n\n${code}\n\n` : '';
  }
  if (tag === 'table') {
    const rows: string[] = [];
    for (const row of el.querySelectorAll('tr')) {
      const cells = Array.from(row.children)
        .filter((cell) => {
          const cellTag = cell.tagName.toLowerCase();
          return cellTag === 'th' || cellTag === 'td';
        })
        .map((cell) =>
          Array.from(cell.childNodes)
            .map((child) => extractStructuredPlainText(child, listDepth))
            .join('')
            .replace(/\s+/g, ' ')
            .trim(),
        );
      if (cells.length) rows.push(cells.join('\t'));
    }
    return rows.length ? `\n\n${rows.join('\n')}\n\n` : '';
  }
  if (tag === 'ul' || tag === 'ol') {
    const startAttr = Number.parseInt(el.getAttribute('start') ?? '1', 10);
    const start = Number.isFinite(startAttr) ? startAttr : 1;
    const indent = '  '.repeat(listDepth);
    const items = Array.from(el.children)
      .filter((child): child is HTMLElement => child.tagName.toLowerCase() === 'li')
      .map((item, index) => {
        const dataChecked = item.getAttribute('data-checked');
        const checkbox = directTaskCheckbox(item);
        const marker =
          dataChecked === 'true' || dataChecked === 'false'
            ? `- [${dataChecked === 'true' ? 'x' : ' '}] `
            : checkbox
              ? `- [${checkbox.checked || checkbox.hasAttribute('checked') ? 'x' : ' '}] `
              : tag === 'ol'
                ? `${start + index}. `
                : '- ';
        const parts: string[] = [];
        for (const child of Array.from(item.childNodes)) {
          if (child.nodeType === Node.ELEMENT_NODE) {
            const childTag = (child as HTMLElement).tagName.toLowerCase();
            if (childTag === 'ul' || childTag === 'ol') {
              const nested = extractStructuredPlainText(child, listDepth + 1).replace(
                /^\n+|\n+$/g,
                '',
              );
              if (nested) parts.push(`\n${nested}`);
              continue;
            }
          }
          parts.push(extractStructuredPlainText(child, listDepth));
        }
        const raw = parts.join('').replace(/\n{2,}/g, '\n');
        const [firstLine = '', ...restLines] = raw.replace(/^\n+|\n+$/g, '').split('\n');
        const head = firstLine.trim();
        if (!head && !restLines.length) return '';
        const tail = restLines.length ? `\n${restLines.join('\n')}` : '';
        return `${indent}${marker}${head}${tail}`;
      })
      .filter(Boolean);
    return items.length ? `\n\n${items.join('\n')}\n\n` : '';
  }

  const inner = Array.from(el.childNodes)
    .map((child) => extractStructuredPlainText(child, listDepth))
    .join('');
  if (
    tag === 'h1' ||
    tag === 'h2' ||
    tag === 'h3' ||
    tag === 'h4' ||
    tag === 'h5' ||
    tag === 'h6' ||
    tag === 'p' ||
    tag === 'blockquote' ||
    tag === 'div' ||
    tag === 'section' ||
    tag === 'article'
  ) {
    const trimmed = inner.replace(/^\n+|\n+$/g, '');
    return trimmed ? `\n\n${trimmed}\n\n` : '';
  }
  return inner;
}

/**
 * Build clipboard-ready inline-styled HTML and plain text for pasting into Feishu,
 * Yuque, WeChat MP, Word, or email clients that strip `<style>` tags.
 */
export async function buildRichClipboardPayload(
  snapshot: ExportSnapshot,
): Promise<{ html: string; text: string }> {
  const content = snapshot.content.cloneNode(true) as HTMLElement;
  for (const block of content.querySelectorAll<HTMLElement>('pre > code[data-language]')) {
    const language = block.dataset.language!.toLowerCase();
    if (language === 'mermaid') {
      const media = await renderDiagramMedia(block.textContent ?? '', 'light', snapshot.bodyFont);
      const wrapper = document.createElement('p');
      wrapper.setAttribute('style', 'margin:1em 0;text-align:center;');
      const img = document.createElement('img');
      img.src = media.src;
      img.alt = 'Mermaid 图表';
      img.setAttribute('style', `width:${media.width}px;max-width:100%;height:auto;`);
      wrapper.append(img);
      block.parentElement!.replaceWith(wrapper);
    }
  }
  for (const [selector, style] of Object.entries(RICH_INLINE_STYLES)) {
    content.querySelectorAll<HTMLElement>(selector).forEach((element) => {
      if (selector === 'code' && element.parentElement?.tagName.toLowerCase() === 'pre') {
        element.setAttribute('style', 'background:transparent;padding:0;font-size:inherit;');
        return;
      }
      const existing = element.getAttribute('style');
      element.setAttribute('style', existing ? `${style}${existing}` : style);
    });
  }
  const html = `<section style="font-family:-apple-system,'Segoe UI','Microsoft YaHei',sans-serif;font-size:15px;line-height:1.75;color:#344054;">${content.innerHTML}</section>`;
  const text = extractStructuredPlainText(content)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { html, text };
}

export async function copyRichHTML(snapshot: ExportSnapshot): Promise<void> {
  const { html, text } = await buildRichClipboardPayload(snapshot);
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      }),
    ]);
    return;
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  throw new Error('当前环境不支持剪贴板写入');
}
