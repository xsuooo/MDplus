// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { editorViewCtx } from '@milkdown/kit/core';
import { TextSelection } from '@milkdown/prose/state';
import { createEditor, getCurrentState } from '../src/lib/editor';
import {
  activeHeadingLevel,
  applyLink,
  detectSlashTrigger,
  executeSlashCommand,
  filterSlashItems,
  findLinkRange,
  getTableContext,
  isMarkActive,
  removeLink,
  runTableAction,
  sanitizeEditableLinkHref,
  setHeadingLevel,
  toggleFormatMark,
} from '../src/lib/editorFormatting';
import {
  CODE_LANGUAGES,
  normalizeCodeLanguage,
  populateCodeLanguageSelect,
  syncCodeLanguageSelect,
} from '../src/lib/codeLanguages';

const editors: Array<{ editor: ReturnType<typeof createEditor>; root: HTMLElement }> = [];

beforeAll(() => {
  const emptyRect = () =>
    ({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  const rectList = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = rectList;
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = emptyRect;
  if (!Text.prototype.getClientRects) {
    Object.defineProperty(Text.prototype, 'getClientRects', {
      value: rectList,
      configurable: true,
    });
  }
});

async function mountEditor(markdown: string) {
  const root = document.createElement('div');
  document.body.append(root);
  const editor = createEditor(root, markdown, { onUpdate: () => {} });
  await editor.create();
  editors.push({ editor, root });
  const view = editor.action((ctx) => ctx.get(editorViewCtx));
  return { editor, view, root };
}

afterEach(async () => {
  while (editors.length) {
    const entry = editors.pop()!;
    await entry.editor.destroy();
    entry.root.remove();
  }
});

describe('code language selector helpers', () => {
  it('normalizes language names and preserves custom fences cleanly', () => {
    expect(normalizeCodeLanguage('  TypeScript ')).toBe('typescript');
    expect(normalizeCodeLanguage(undefined)).toBe('');

    const select = document.createElement('select');
    populateCodeLanguageSelect(select, 'toml');
    expect(select.value).toBe('toml');
    expect(select.options.length).toBe(CODE_LANGUAGES.length + 1);

    syncCodeLanguageSelect(select, 'typescript');
    expect(select.value).toBe('typescript');
    expect(select.options.length).toBe(CODE_LANGUAGES.length);
  });
});

describe('link validation and slash filtering', () => {
  it('accepts safe relative and web URLs while blocking executable schemes', () => {
    expect(sanitizeEditableLinkHref('  https://example.com/a  ')).toBe('https://example.com/a');
    expect(sanitizeEditableLinkHref('./notes/guide.md')).toBe('./notes/guide.md');
    expect(sanitizeEditableLinkHref('#section-1')).toBe('#section-1');
    expect(sanitizeEditableLinkHref('')).toBe('');
    expect(sanitizeEditableLinkHref('javascript:alert(1)')).toBeNull();
    expect(sanitizeEditableLinkHref('  DATA:text/html,<script>')).toBeNull();
    expect(sanitizeEditableLinkHref('vbscript:msgbox(1)')).toBeNull();
  });

  it('filters slash items by Chinese labels, English aliases and image availability', () => {
    expect(filterSlashItems('表格').map((item) => item.id)).toEqual(['table']);
    expect(filterSlashItems('mer').map((item) => item.id)).toEqual(['mermaid']);
    expect(filterSlashItems('todo').map((item) => item.id)).toEqual(['task']);
    expect(filterSlashItems('', false).some((item) => item.id === 'image')).toBe(false);
    expect(filterSlashItems('图片', true).map((item) => item.id)).toEqual(['image']);
  });
});

describe('rich text formatting, links, tables and slash commands', () => {
  it('toggles inline marks and heading levels cleanly in Markdown', async () => {
    const { editor, view } = await mountEditor('Hello world');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 6)));

    expect(toggleFormatMark(editor, 'strong')).toBe(true);
    expect(isMarkActive(view.state, 'strong')).toBe(true);
    expect(getCurrentState(editor).markdown).toContain('**Hello**');

    expect(toggleFormatMark(editor, 'emphasis')).toBe(true);
    expect(isMarkActive(view.state, 'emphasis')).toBe(true);

    expect(toggleFormatMark(editor, 'strike_through')).toBe(true);
    expect(isMarkActive(view.state, 'strike_through')).toBe(true);

    expect(setHeadingLevel(editor, 2)).toBe(true);
    expect(activeHeadingLevel(view.state)).toBe(2);
    expect(getCurrentState(editor).markdown.startsWith('## ')).toBe(true);

    // Selecting the active heading level again turns it back into normal text.
    expect(setHeadingLevel(editor, 2)).toBe(true);
    expect(activeHeadingLevel(view.state)).toBe(0);
    expect(getCurrentState(editor).markdown.startsWith('## ')).toBe(false);
  });

  it('creates, finds, updates and removes links from both selection and collapsed caret', async () => {
    const { editor, view } = await mountEditor('Visit MDPlus docs today');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 7, 13)));

    expect(applyLink(editor, 'javascript:alert(1)')).toBe(false);
    expect(applyLink(editor, 'https://mdplus.example')).toBe(true);
    expect(getCurrentState(editor).markdown).toContain('[MDPlus](https://mdplus.example)');

    // Place a collapsed caret in the middle of the link and update its full range.
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 10, 10)));
    const found = findLinkRange(view.state);
    expect(found).toEqual({ from: 7, to: 13, href: 'https://mdplus.example' });

    expect(applyLink(editor, './guide.md')).toBe(true);
    expect(getCurrentState(editor).markdown).toContain('[MDPlus](./guide.md)');

    expect(removeLink(editor)).toBe(true);
    expect(findLinkRange(view.state)).toBeNull();
    expect(getCurrentState(editor).markdown).not.toContain('(./guide.md)');
  });

  it('adds, aligns and deletes table rows, columns and tables cleanly', async () => {
    const { editor, view } = await mountEditor('| A | B |\n| --- | --- |\n| 1 | 2 |');
    // Put caret inside the first body cell ("1").
    let cellPos = 0;
    view.state.doc.descendants((node, pos) => {
      if (!cellPos && node.type.name === 'table_cell') cellPos = pos + 2;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cellPos)));

    expect(getTableContext(view.state)).toMatchObject({ rows: 2, cols: 2, inHeader: false });

    expect(runTableAction(editor, 'addRowAfter')).toBe(true);
    expect(getTableContext(view.state)?.rows).toBe(3);

    expect(runTableAction(editor, 'addColAfter')).toBe(true);
    expect(getTableContext(view.state)?.cols).toBe(3);

    expect(runTableAction(editor, 'alignCenter')).toBe(true);
    expect(getTableContext(view.state)?.alignment).toBe('center');
    expect(getCurrentState(editor).markdown).toMatch(/:-+:/);

    expect(runTableAction(editor, 'deleteRow')).toBe(true);
    expect(getTableContext(view.state)?.rows).toBe(2);

    expect(runTableAction(editor, 'deleteCol')).toBe(true);
    expect(getTableContext(view.state)?.cols).toBe(2);

    expect(runTableAction(editor, 'deleteTable')).toBe(true);
    expect(getTableContext(view.state)).toBeNull();
  });

  it('detects leading slash triggers only and executes block slash commands cleanly', async () => {
    const { editor, view } = await mountEditor('mid/slash');
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, view.state.doc.content.size - 1),
      ),
    );
    expect(detectSlashTrigger(view.state)).toBeNull();

    // Replace with `/table`
    view.dispatch(view.state.tr.insertText('/table', 1, view.state.doc.content.size - 1));
    const trigger = detectSlashTrigger(view.state);
    expect(trigger).toEqual({ from: 1, to: 7, query: 'table' });

    expect(executeSlashCommand(editor, 'table', trigger!)).toBe(true);
    const md = getCurrentState(editor).markdown;
    expect(md).not.toContain('/table');
    expect(md).toContain('|');

    // Also test task list, math block, hr, and image trigger callback.
    const { editor: editor2, view: view2 } = await mountEditor('/task');
    view2.dispatch(view2.state.tr.setSelection(TextSelection.create(view2.state.doc, 6)));
    const taskTrigger = detectSlashTrigger(view2.state)!;
    expect(executeSlashCommand(editor2, 'task', taskTrigger)).toBe(true);
    expect(getCurrentState(editor2).markdown).toContain('[ ]');

    const { editor: editor3, view: view3 } = await mountEditor('/math');
    view3.dispatch(view3.state.tr.setSelection(TextSelection.create(view3.state.doc, 6)));
    const mathTrigger = detectSlashTrigger(view3.state)!;
    expect(executeSlashCommand(editor3, 'math', mathTrigger)).toBe(true);
    expect(getCurrentState(editor3).markdown).toContain('E = mc^2');

    const { editor: editor4, view: view4 } = await mountEditor('/img');
    view4.dispatch(view4.state.tr.setSelection(TextSelection.create(view4.state.doc, 5)));
    const imgTrigger = detectSlashTrigger(view4.state)!;
    const onInsertImage = vi.fn();
    expect(executeSlashCommand(editor4, 'image', imgTrigger, onInsertImage)).toBe(true);
    expect(onInsertImage).toHaveBeenCalledOnce();
    expect(getCurrentState(editor4).markdown.trim()).toBe('');
  });
});
