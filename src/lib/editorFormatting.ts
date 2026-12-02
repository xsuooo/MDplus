import { commandsCtx, editorViewCtx, type Editor } from '@milkdown/kit/core';
import {
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  turnIntoTextCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInOrderedListCommand,
} from '@milkdown/kit/preset/commonmark';
import {
  addColAfterCommand,
  addColBeforeCommand,
  addRowAfterCommand,
  addRowBeforeCommand,
  createTable,
  toggleStrikethroughCommand,
} from '@milkdown/kit/preset/gfm';
import {
  TableMap,
  cellAround,
  deleteColumn,
  deleteRow,
  deleteTable,
  findTable,
  isInTable,
} from '@milkdown/kit/prose/tables';
import { setBlockType } from '@milkdown/prose/commands';
import type { Node as PMNode } from '@milkdown/prose/model';
import { TextSelection, type EditorState } from '@milkdown/prose/state';

export type InlineFormatMark = 'strong' | 'emphasis' | 'strike_through' | 'inlineCode';
export type HeadingLevel = 0 | 1 | 2 | 3;
export type TableAction =
  | 'addRowBefore'
  | 'addRowAfter'
  | 'addColBefore'
  | 'addColAfter'
  | 'alignLeft'
  | 'alignCenter'
  | 'alignRight'
  | 'deleteRow'
  | 'deleteCol'
  | 'deleteTable';

export type SlashCommandId =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullet'
  | 'ordered'
  | 'task'
  | 'quote'
  | 'table'
  | 'code'
  | 'mermaid'
  | 'math'
  | 'hr'
  | 'image';

export interface SlashItem {
  id: SlashCommandId;
  label: string;
  hint: string;
  badge: string;
  keywords: readonly string[];
}

export interface LinkRange {
  from: number;
  to: number;
  href: string;
}

export interface SlashTrigger {
  from: number;
  to: number;
  query: string;
}

export interface TableContext {
  pos: number;
  inHeader: boolean;
  rows: number;
  cols: number;
  alignment: 'left' | 'center' | 'right' | null;
}

export const SLASH_ITEMS: readonly SlashItem[] = [
  {
    id: 'h1',
    label: '一级标题',
    hint: '文档主标题',
    badge: 'H1',
    keywords: ['h1', 'heading', 'title', '标题', '一级'],
  },
  {
    id: 'h2',
    label: '二级标题',
    hint: '章节标题',
    badge: 'H2',
    keywords: ['h2', 'heading', 'section', '标题', '二级'],
  },
  {
    id: 'h3',
    label: '三级标题',
    hint: '小节标题',
    badge: 'H3',
    keywords: ['h3', 'heading', 'subsection', '标题', '三级'],
  },
  {
    id: 'bullet',
    label: '无序列表',
    hint: '项目符号列表',
    badge: '•',
    keywords: ['ul', 'bullet', 'list', '列表', '无序'],
  },
  {
    id: 'ordered',
    label: '有序列表',
    hint: '编号步骤列表',
    badge: '1.',
    keywords: ['ol', 'ordered', 'number', '列表', '有序'],
  },
  {
    id: 'task',
    label: '任务列表',
    hint: '带复选框的待办项',
    badge: '☑',
    keywords: ['todo', 'task', 'checkbox', '任务', '待办'],
  },
  {
    id: 'quote',
    label: '引用',
    hint: '引文或重点说明',
    badge: '“',
    keywords: ['quote', 'blockquote', '引用'],
  },
  {
    id: 'table',
    label: '表格',
    hint: '插入 3×3 表格',
    badge: '▦',
    keywords: ['table', 'grid', '表格'],
  },
  {
    id: 'code',
    label: '代码块',
    hint: '带语法高亮的代码区域',
    badge: '</>',
    keywords: ['code', 'codeblock', 'fence', '代码'],
  },
  {
    id: 'mermaid',
    label: 'Mermaid 图表',
    hint: '流程图 / 时序图 / 架构图',
    badge: '◇',
    keywords: ['mermaid', 'diagram', 'flowchart', '图表', '流程图'],
  },
  {
    id: 'math',
    label: '数学公式块',
    hint: 'KaTeX 独立公式块',
    badge: '∑',
    keywords: ['math', 'katex', 'latex', 'formula', '公式'],
  },
  {
    id: 'hr',
    label: '分割线',
    hint: '水平分隔符',
    badge: '—',
    keywords: ['hr', 'divider', 'line', '分割线'],
  },
  {
    id: 'image',
    label: '插入图片',
    hint: '从本地选择 PNG / JPEG',
    badge: '图',
    keywords: ['image', 'img', 'photo', 'picture', '图片'],
  },
];

const UNSAFE_SCHEME = /^\s*(javascript|vbscript|data):/i;
const SLASH_PATTERN = /^\/([a-zA-Z0-9\u4e00-\u9fa5_-]{0,20})$/;

export function sanitizeEditableLinkHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (UNSAFE_SCHEME.test(trimmed)) return null;
  return trimmed;
}

export function filterSlashItems(query: string, includeImage = true): SlashItem[] {
  const base = includeImage ? SLASH_ITEMS : SLASH_ITEMS.filter((item) => item.id !== 'image');
  const q = query.trim().toLowerCase();
  if (!q) return [...base];
  return base.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.id.includes(q) ||
      item.keywords.some((keyword) => keyword.toLowerCase().includes(q)),
  );
}

export function isInsideNode(state: EditorState, typeName: string): boolean {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === typeName) return true;
  }
  return false;
}

export function isMarkActive(state: EditorState, markName: InlineFormatMark): boolean {
  const markType = state.schema.marks[markName];
  if (!markType) return false;
  const { from, to, empty, $from } = state.selection;
  if (empty) {
    const marks = state.storedMarks ?? $from.marks();
    return Boolean(markType.isInSet(marks));
  }
  return state.doc.rangeHasMark(from, to, markType);
}

export function activeHeadingLevel(state: EditorState): HeadingLevel {
  const parent = state.selection.$from.parent;
  if (parent.type.name !== 'heading') return 0;
  const level = Number(parent.attrs.level ?? 0);
  return level === 1 || level === 2 || level === 3 ? level : 0;
}

/** Find the full contiguous text span carrying the active link mark around the selection. */
export function findLinkRange(state: EditorState): LinkRange | null {
  const linkType = state.schema.marks.link;
  if (!linkType) return null;
  const { $from, $to, empty } = state.selection;
  if (isInsideNode(state, 'code_block')) return null;

  let targetMark = linkType.isInSet($from.marks());
  let anchorPos = $from.pos;
  if (!targetMark && empty && $from.parentOffset > 0) {
    const before = state.doc.resolve($from.pos - 1);
    targetMark = linkType.isInSet(before.marks());
    if (targetMark) anchorPos = $from.pos - 1;
  }
  if (!targetMark && !empty) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (targetMark || !node.isText) return;
      const found = linkType.isInSet(node.marks);
      if (found) {
        targetMark = found;
        anchorPos = pos;
      }
    });
  }
  if (!targetMark) return null;

  const href = String(targetMark.attrs.href ?? '');
  const resolved = state.doc.resolve(anchorPos);
  const parent = resolved.parent;
  const parentStart = resolved.start();

  let offset = 0;
  let matched = false;
  let spanStart = -1;
  let spanEnd = -1;

  for (let index = 0; index < parent.childCount; index += 1) {
    const child = parent.child(index);
    const childFrom = parentStart + offset;
    const childTo = childFrom + child.nodeSize;
    const mark = linkType.isInSet(child.marks);
    const sameLink = Boolean(mark && String(mark.attrs.href ?? '') === href);
    if (sameLink) {
      if (spanStart < 0) spanStart = childFrom;
      spanEnd = childTo;
      if (anchorPos >= childFrom && anchorPos <= childTo) {
        matched = true;
      }
    } else {
      if (matched) {
        return { from: spanStart, to: spanEnd, href };
      }
      spanStart = -1;
      spanEnd = -1;
    }
    offset += child.nodeSize;
  }

  if (matched && spanStart >= 0 && spanEnd > spanStart) {
    return { from: spanStart, to: spanEnd, href };
  }
  return null;
}

export function detectSlashTrigger(state: EditorState): SlashTrigger | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $from } = selection;
  if ($from.parent.type.name !== 'paragraph') return null;
  if (isInsideNode(state, 'code_block') || isInsideNode(state, 'table')) return null;
  if ($from.parentOffset !== $from.parent.content.size) return null;
  const text = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
  const match = SLASH_PATTERN.exec(text);
  if (!match) return null;
  return {
    from: $from.start(),
    to: $from.pos,
    query: match[1] ?? '',
  };
}

export function getTableContext(state: EditorState): TableContext | null {
  if (!isInTable(state)) return null;
  const found = findTable(state.selection.$from);
  if (!found) return null;
  const { node: table, pos } = found;
  const rows = table.childCount;
  const cols = table.firstChild?.childCount ?? 0;
  let inHeader = false;
  let alignment: 'left' | 'center' | 'right' | null = null;
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const ancestor = $from.node(depth);
    if (ancestor.type.name === 'table_header') {
      inHeader = true;
      const raw = ancestor.attrs.alignment;
      alignment = raw === 'left' || raw === 'center' || raw === 'right' ? raw : null;
      break;
    }
    if (ancestor.type.name === 'table_cell') {
      const raw = ancestor.attrs.alignment;
      alignment = raw === 'left' || raw === 'center' || raw === 'right' ? raw : null;
      break;
    }
  }
  return { pos, inHeader, rows, cols, alignment };
}

export function toggleFormatMark(editor: Editor, mark: InlineFormatMark): boolean {
  return editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    if (view.isDestroyed) return false;
    const commands = ctx.get(commandsCtx);
    const ok =
      mark === 'strong'
        ? commands.call(toggleStrongCommand.key)
        : mark === 'emphasis'
          ? commands.call(toggleEmphasisCommand.key)
          : mark === 'strike_through'
            ? commands.call(toggleStrikethroughCommand.key)
            : commands.call(toggleInlineCodeCommand.key);
    view.focus();
    return ok;
  });
}

export function setHeadingLevel(editor: Editor, level: HeadingLevel): boolean {
  return editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    if (view.isDestroyed) return false;
    const current = activeHeadingLevel(view.state);
    if (level === 0 || current === level) {
      const ok = ctx.get(commandsCtx).call(turnIntoTextCommand.key);
      view.focus();
      return ok;
    }
    const headingType = view.state.schema.nodes.heading;
    if (!headingType) return false;
    const ok = setBlockType(headingType, { level })(view.state, view.dispatch);
    view.focus();
    return ok;
  });
}

export function applyLink(editor: Editor, rawHref: string): boolean {
  const safe = sanitizeEditableLinkHref(rawHref);
  if (safe === null) return false;
  if (!safe) return removeLink(editor);
  return editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    if (view.isDestroyed) return false;
    const linkType = view.state.schema.marks.link;
    if (!linkType) return false;
    const { from, to, empty } = view.state.selection;
    const existing = findLinkRange(view.state);
    const rangeFrom = empty ? existing?.from : from;
    const rangeTo = empty ? existing?.to : to;
    if (rangeFrom == null || rangeTo == null || rangeTo <= rangeFrom) return false;
    const tr = view.state.tr
      .removeMark(rangeFrom, rangeTo, linkType)
      .addMark(rangeFrom, rangeTo, linkType.create({ href: safe }));
    view.dispatch(tr);
    view.focus();
    return true;
  });
}

export function removeLink(editor: Editor): boolean {
  return editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    if (view.isDestroyed) return false;
    const linkType = view.state.schema.marks.link;
    if (!linkType) return false;
    const { from, to, empty } = view.state.selection;
    const existing = findLinkRange(view.state);
    const rangeFrom = empty ? existing?.from : from;
    const rangeTo = empty ? existing?.to : to;
    if (rangeFrom == null || rangeTo == null || rangeTo <= rangeFrom) return false;
    view.dispatch(view.state.tr.removeMark(rangeFrom, rangeTo, linkType));
    view.focus();
    return true;
  });
}

function setColumnAlignment(
  view: import('@milkdown/prose/view').EditorView,
  alignment: 'left' | 'center' | 'right',
): boolean {
  const found = findTable(view.state.selection.$from);
  const cell = cellAround(view.state.selection.$from);
  if (!found || !cell) return false;
  const map = TableMap.get(found.node);
  const tableStart = found.pos + 1;
  const rect = map.findCell(cell.pos - tableStart);
  const tr = view.state.tr;
  for (let row = 0; row < map.height; row += 1) {
    const cellOffset = map.positionAt(row, rect.left, found.node);
    const cellPos = tableStart + cellOffset;
    const cellNode = view.state.doc.nodeAt(cellPos);
    if (!cellNode) continue;
    tr.setNodeMarkup(cellPos, undefined, { ...cellNode.attrs, alignment });
  }
  if (!tr.docChanged) return false;
  view.dispatch(tr);
  return true;
}

export function runTableAction(editor: Editor, action: TableAction): boolean {
  return editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    if (view.isDestroyed || !isInTable(view.state)) return false;
    const tableCtx = getTableContext(view.state);
    if (!tableCtx) return false;
    const commands = ctx.get(commandsCtx);
    let ok = false;
    switch (action) {
      case 'addRowBefore':
        // Milkdown's table_header_row stays at row 0; insert below header when cursor is in header.
        ok = commands.call(tableCtx.inHeader ? addRowAfterCommand.key : addRowBeforeCommand.key);
        break;
      case 'addRowAfter':
        ok = commands.call(addRowAfterCommand.key);
        break;
      case 'addColBefore':
        ok = commands.call(addColBeforeCommand.key);
        break;
      case 'addColAfter':
        ok = commands.call(addColAfterCommand.key);
        break;
      case 'alignLeft':
        ok = setColumnAlignment(view, 'left');
        break;
      case 'alignCenter':
        ok = setColumnAlignment(view, 'center');
        break;
      case 'alignRight':
        ok = setColumnAlignment(view, 'right');
        break;
      case 'deleteRow':
        if (tableCtx.inHeader || tableCtx.rows <= 2) return false;
        ok = deleteRow(view.state, view.dispatch);
        break;
      case 'deleteCol':
        if (tableCtx.cols <= 1) return false;
        ok = deleteColumn(view.state, view.dispatch);
        break;
      case 'deleteTable':
        ok = deleteTable(view.state, view.dispatch);
        break;
    }
    view.focus();
    return ok;
  });
}

function replaceCurrentBlock(
  view: import('@milkdown/prose/view').EditorView,
  node: PMNode,
  selectInsideOffset?: number,
): boolean {
  const { $from } = view.state.selection;
  const blockPos = $from.before($from.depth);
  const blockEnd = $from.after($from.depth);
  const tr = view.state.tr.replaceWith(blockPos, blockEnd, node);
  if (selectInsideOffset != null) {
    const target = Math.min(blockPos + selectInsideOffset, tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(target)));
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

export function executeSlashCommand(
  editor: Editor,
  commandId: SlashCommandId,
  range: { from: number; to: number },
  onInsertImage?: () => void,
): boolean {
  const result = editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    if (view.isDestroyed) return false;
    const { schema } = view.state;
    // Strip the `/query` trigger first so every command acts on a clean paragraph.
    if (range.to > range.from && range.to <= view.state.doc.content.size) {
      view.dispatch(view.state.tr.delete(range.from, range.to));
    }

    if (commandId === 'image') {
      view.focus();
      return true;
    }

    const commands = ctx.get(commandsCtx);
    let ok = false;
    switch (commandId) {
      case 'h1':
      case 'h2':
      case 'h3': {
        const level = Number(commandId[1]) as 1 | 2 | 3;
        const headingType = schema.nodes.heading;
        ok = headingType ? setBlockType(headingType, { level })(view.state, view.dispatch) : false;
        break;
      }
      case 'bullet':
        ok = commands.call(wrapInBulletListCommand.key);
        break;
      case 'ordered':
        ok = commands.call(wrapInOrderedListCommand.key);
        break;
      case 'task': {
        const bulletType = schema.nodes.bullet_list;
        const itemType = schema.nodes.list_item;
        const paraType = schema.nodes.paragraph;
        if (bulletType && itemType && paraType) {
          const taskList = bulletType.create(
            null,
            itemType.create({ checked: false }, paraType.create()),
          );
          ok = replaceCurrentBlock(view, taskList, 3);
        }
        break;
      }
      case 'quote':
        ok = commands.call(wrapInBlockquoteCommand.key);
        break;
      case 'table': {
        const table = createTable(ctx, 3, 3);
        ok = replaceCurrentBlock(view, table, 4);
        break;
      }
      case 'code': {
        const codeBlock = schema.nodes.code_block;
        if (codeBlock) {
          ok = replaceCurrentBlock(view, codeBlock.create({ language: '' }), 1);
        }
        break;
      }
      case 'mermaid': {
        const codeBlock = schema.nodes.code_block;
        if (codeBlock) {
          const starter = 'graph TD\n  A[开始] --> B[结束]';
          ok = replaceCurrentBlock(
            view,
            codeBlock.create({ language: 'mermaid' }, schema.text(starter)),
          );
        }
        break;
      }
      case 'math': {
        const mathBlock = schema.nodes.math_block;
        if (mathBlock) {
          ok = replaceCurrentBlock(view, mathBlock.create({ value: 'E = mc^2' }));
        }
        break;
      }
      case 'hr': {
        const hrType = schema.nodes.hr;
        const paraType = schema.nodes.paragraph;
        if (hrType && paraType) {
          const { $from } = view.state.selection;
          const blockPos = $from.before($from.depth);
          const blockEnd = $from.after($from.depth);
          const tr = view.state.tr.replaceWith(blockPos, blockEnd, [
            hrType.create(),
            paraType.create(),
          ]);
          tr.setSelection(TextSelection.near(tr.doc.resolve(blockPos + 2)));
          view.dispatch(tr.scrollIntoView());
          ok = true;
        }
        break;
      }
    }
    view.focus();
    return ok;
  });

  if (result && commandId === 'image') {
    onInsertImage?.();
  }
  return result;
}
