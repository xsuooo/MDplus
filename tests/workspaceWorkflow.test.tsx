// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TabBar } from '../src/components/TabBar';
import { buildQuickOpenCandidates } from '../src/components/QuickOpenModal';
import { DEFAULT_SHORTCUTS } from '../src/lib/shortcuts';
import { folderBaseName, parentDirectory } from '../src/lib/workspaceFs';
import { buildRichClipboardPayload } from '../src/lib/export';
import type { Tab } from '../src/lib/types';

function makeTab(id: string, title: string, path: string | null): Tab {
  return {
    id,
    title,
    path,
    isNew: path === null,
    dirty: false,
    diskMtime: 1,
    diskRevision: path ? 'rev:1' : null,
    externalChanged: false,
    preserveLocal: false,
    initialContent: '',
    savedContent: '',
    markdown: '',
    stats: { words: 0, chars: 0, lines: 1 },
  };
}

afterEach(() => {
  cleanup();
});

describe('workspace path helpers and quick-open ranking', () => {
  it('extracts parent directory and folder names across Windows paths', () => {
    expect(parentDirectory('C:\\notes\\sub\\doc.md')).toBe('C:\\notes\\sub');
    expect(parentDirectory('C:\\doc.md')).toBe('C:\\');
    expect(parentDirectory('doc.md')).toBeNull();
    expect(folderBaseName('C:\\Users\\xsu\\Notes\\')).toBe('Notes');
    expect(folderBaseName('D:/My Project/MDplus')).toBe('MDplus');
  });

  it('deduplicates open tabs, workspace files and recent files cleanly', () => {
    const tabs = [makeTab('t1', 'intro.md', 'C:\\notes\\intro.md'), makeTab('t2', '草稿.md', null)];
    const workspaceFiles = [
      { path: 'C:/notes/intro.md', relativePath: 'intro.md', name: 'intro.md' },
      { path: 'C:/notes/guide.md', relativePath: 'docs/guide.md', name: 'guide.md' },
    ];
    const recentFiles = [
      { path: 'C:\\notes\\guide.md', name: 'guide.md', time: 20 },
      { path: 'D:\\archive\\plan.md', name: 'plan.md', time: 10 },
    ];

    const all = buildQuickOpenCandidates(tabs, workspaceFiles, recentFiles, '');
    expect(all.map((item) => `${item.badge}:${item.title}`)).toEqual([
      '已打开:intro.md',
      '已打开:草稿.md',
      '工作区:guide.md',
      '最近:plan.md',
    ]);

    const filtered = buildQuickOpenCandidates(tabs, workspaceFiles, recentFiles, 'docs guide');
    expect(filtered.map((item) => item.title)).toEqual(['guide.md']);
  });
});

describe('tab bar desktop interactions', () => {
  it('supports middle-click close, context menu actions and drag reorder', () => {
    const tabs = [
      makeTab('a', 'a.md', 'C:\\notes\\a.md'),
      makeTab('b', 'b.md', 'C:\\notes\\b.md'),
      makeTab('c', 'draft.md', null),
    ];
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const onCloseOthers = vi.fn();
    const onCloseRight = vi.fn();
    const onCopyPath = vi.fn();
    const onRevealInExplorer = vi.fn();
    const onReorder = vi.fn();

    render(
      <TabBar
        bindings={DEFAULT_SHORTCUTS}
        tabs={tabs}
        activeId="a"
        onSelect={onSelect}
        onClose={onClose}
        onCloseOthers={onCloseOthers}
        onCloseRight={onCloseRight}
        onCopyPath={onCopyPath}
        onRevealInExplorer={onRevealInExplorer}
        onReorder={onReorder}
        onNew={() => {}}
      />,
    );

    const renderedTabs = screen.getAllByRole('tab');
    // Middle click on tab B closes it directly.
    fireEvent.mouseUp(renderedTabs[1], { button: 1 });
    fireEvent(renderedTabs[1], new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onClose).toHaveBeenCalledWith('b');

    // Right click on tab A opens context menu with path & batch close actions.
    fireEvent.contextMenu(renderedTabs[0], { clientX: 80, clientY: 40 });
    fireEvent.click(screen.getByRole('menuitem', { name: '关闭其他标签' }));
    expect(onCloseOthers).toHaveBeenCalledWith('a');

    fireEvent.contextMenu(renderedTabs[0], { clientX: 80, clientY: 40 });
    fireEvent.click(screen.getByRole('menuitem', { name: '关闭右侧标签' }));
    expect(onCloseRight).toHaveBeenCalledWith('a');

    fireEvent.contextMenu(renderedTabs[0], { clientX: 80, clientY: 40 });
    fireEvent.click(screen.getByRole('menuitem', { name: '复制文件路径' }));
    expect(onCopyPath).toHaveBeenCalledWith('C:\\notes\\a.md');

    fireEvent.contextMenu(renderedTabs[0], { clientX: 80, clientY: 40 });
    fireEvent.click(screen.getByRole('menuitem', { name: '在资源管理器中显示' }));
    expect(onRevealInExplorer).toHaveBeenCalledWith('C:\\notes\\a.md');

    // Unsaved tab disables path actions.
    fireEvent.contextMenu(renderedTabs[2], { clientX: 180, clientY: 40 });
    expect(
      (screen.getByRole('menuitem', { name: '在资源管理器中显示' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    // Drag tab A onto tab C reorders them.
    const dataTransfer = {
      effectAllowed: '',
      dropEffect: '',
      setData: vi.fn(),
    };
    fireEvent.dragStart(renderedTabs[0], { dataTransfer });
    fireEvent.dragOver(renderedTabs[2], { dataTransfer });
    fireEvent.drop(renderedTabs[2], { dataTransfer });
    expect(onReorder).toHaveBeenCalledWith('a', 'c');
  });
});

describe('rich clipboard HTML builder', () => {
  it('inlines styles on headings, code blocks and tables and preserves plain-text block and list markers', async () => {
    const content = document.createElement('div');
    content.innerHTML =
      '<h1>标题</h1><p>段落与<code>inline</code></p><ul><li>第一项</li><li>第二项</li></ul><ol start="3"><li>步骤三</li><li>步骤四</li></ol><ul><li><input type="checkbox" checked />已完成</li><li><input type="checkbox" />待处理</li></ul><blockquote><p>引用</p></blockquote><pre><code data-language="ts">const a = 1;\nconst b = 2;</code></pre><table><thead><tr><th>列1</th><th>列2</th></tr></thead><tbody><tr><td>值1</td><td>值2</td></tr></tbody></table>';
    const { html, text } = await buildRichClipboardPayload({
      title: '测试',
      content,
      bodyFont: 'misans',
      codeFont: 'jetbrains-sarasa',
    });

    expect(html).not.toContain('<style');
    expect(html).toContain('<h1 style="');
    expect(html).toContain('<blockquote style="');
    expect(html).toContain('<pre style="');
    expect(html).toContain('<table style="');
    expect(text).toBe(
      [
        '标题',
        '',
        '段落与inline',
        '',
        '- 第一项',
        '- 第二项',
        '',
        '3. 步骤三',
        '4. 步骤四',
        '',
        '- [x] 已完成',
        '- [ ] 待处理',
        '',
        '引用',
        '',
        'const a = 1;',
        'const b = 2;',
        '',
        '列1\t列2',
        '值1\t值2',
      ].join('\n'),
    );
  });
});
