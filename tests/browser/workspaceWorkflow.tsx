import { createRoot } from 'react-dom/client';
import App from '../../src/App';
import { WORKSPACE_FOLDER_STORAGE_KEY } from '../../src/hooks/useWorkspaceFolder';
import { createNativeMocks } from './nativeMocks';
import '../../src/styles/global.css';

export const workspaceCases = [
  'workspace-sidebar-and-quick-open',
  'workspace-tab-actions',
  'workspace-copy-rich-text',
  'workspace-marquee-text',
] as const;
export type WorkspaceCase = (typeof workspaceCases)[number];

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function until(condition: () => unknown) {
  const deadline = performance.now() + 25000;
  while (!condition()) {
    check(performance.now() < deadline, 'Workspace workflow regression timed out');
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

export async function runWorkspaceRegression(testCase: WorkspaceCase): Promise<string> {
  localStorage.removeItem(WORKSPACE_FOLDER_STORAGE_KEY);
  const files = new Map<string, string>([
    ['C:/notes/first.md', '# First Doc\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n'],
    ['C:/notes/second.md', '# Second Doc\n\nBody text.\n'],
    ['C:/notes/third.md', '# Third Doc\n\nMore text.\n'],
  ]);
  const revealed: string[] = [];
  const defaults = createNativeMocks({
    settings: new Map<string, unknown>([
      ['theme-mode', 'light'],
      ['outline-open', false],
      ['session-restore-enabled', false],
    ]),
  });

  createNativeMocks({
    settings: new Map<string, unknown>([
      ['theme-mode', 'light'],
      ['outline-open', false],
      ['session-restore-enabled', false],
    ]),
    fallback(command, args) {
      if (command === 'take_startup_files') {
        return testCase === 'workspace-tab-actions'
          ? ['C:/notes/first.md', 'C:/notes/second.md', 'C:/notes/third.md']
          : ['C:/notes/first.md'];
      }
      if (command === 'read_document' || command === 'document_revision') {
        const key = String(args.path).replace(/\\/g, '/');
        const content = files.get(key) ?? '# Empty\n';
        return { path: key, content, revision: `rev:${key}`, mtime: 1 };
      }
      if (command === 'list_workspace_files') {
        return [...files.keys()].map((p) => ({
          path: p,
          relativePath: p.slice('C:/notes/'.length),
          name: p.split('/').pop()!,
        }));
      }
      if (command === 'reveal_in_explorer') {
        revealed.push(String(args.path));
        return;
      }
      return defaults.invoke(command, args);
    },
  }).install();

  const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  let richHtml = '';
  let richPlain = '';
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        richPlain = text;
      },
      write: async (items: ClipboardItem[]) => {
        for (const item of items) {
          if (item.types.includes('text/html')) {
            richHtml = await (await item.getType('text/html')).text();
          }
          if (item.types.includes('text/plain')) {
            richPlain = await (await item.getType('text/plain')).text();
          }
        }
      },
    },
  });

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  root.render(<App />);
  try {
    await until(() => document.querySelector('.editor-tab.active .ProseMirror'));

    if (testCase === 'workspace-sidebar-and-quick-open') {
      document.querySelector<HTMLButtonElement>('button[aria-label="打开目录"]')!.click();
      await until(() => document.querySelector('.sidebar-tabs'));
      const filesTab = [...document.querySelectorAll<HTMLButtonElement>('.sidebar-tab')].find(
        (btn) => btn.textContent === '文件',
      )!;
      filesTab.click();
      await until(() =>
        [...document.querySelectorAll<HTMLButtonElement>('.workspace-action-btn')].some((btn) =>
          btn.textContent?.includes('打开当前文稿所在目录'),
        ),
      );
      [...document.querySelectorAll<HTMLButtonElement>('.workspace-action-btn')]
        .find((btn) => btn.textContent?.includes('打开当前文稿所在目录'))!
        .click();
      await until(() => document.querySelectorAll('.workspace-file-item').length === 3);

      // Click second.md from the workspace sidebar to open it.
      const secondBtn = [
        ...document.querySelectorAll<HTMLButtonElement>('.workspace-file-item'),
      ].find((btn) => btn.textContent?.includes('second.md'))!;
      secondBtn.click();
      await until(() => document.querySelectorAll('.tabbar [role="tab"]').length === 2);

      // Open Ctrl+P quick open palette and jump back to first.md.
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true }),
      );
      await until(() => document.querySelector<HTMLInputElement>('.quick-open-input'));
      const input = document.querySelector<HTMLInputElement>('.quick-open-input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'first',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await until(() => document.querySelectorAll('.quick-open-item').length === 1);
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
      await until(
        () =>
          !document.querySelector('.quick-open-modal') &&
          document.querySelector('.tab.active')?.textContent?.includes('first.md'),
      );
      return `${testCase}: sidebar workspace file list and Ctrl+P quick open passed`;
    }

    if (testCase === 'workspace-tab-actions') {
      await until(() => document.querySelectorAll('.tabbar [role="tab"]').length === 3);
      const getTabs = () => [...document.querySelectorAll<HTMLElement>('.tabbar [role="tab"]')];

      // Right-click first tab -> clicking blank editor body dismisses the context menu.
      getTabs()[0].dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: 60,
          clientY: 40,
        }),
      );
      await until(() => document.querySelector('.tab-context-menu'));
      const scroller = document.querySelector<HTMLElement>(
        '.editor-tab.active .milkdown-container',
      )!;
      const scrollerRect = scroller.getBoundingClientRect();
      scroller.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          pointerType: 'mouse',
          pointerId: 1,
          clientX: scrollerRect.left + 8,
          clientY: scrollerRect.top + 8,
        }),
      );
      document.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 0,
          pointerType: 'mouse',
          pointerId: 1,
          clientX: scrollerRect.left + 8,
          clientY: scrollerRect.top + 8,
        }),
      );
      await until(() => !document.querySelector('.tab-context-menu'));

      // Right-click first tab -> reveal in explorer.
      getTabs()[0].dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: 60,
          clientY: 40,
        }),
      );
      await until(() => document.querySelector('.tab-context-menu'));
      [...document.querySelectorAll<HTMLButtonElement>('.tab-context-menu button')]
        .find((btn) => btn.textContent === '在资源管理器中显示')!
        .click();
      await until(() => revealed.length === 1);
      check(revealed[0].endsWith('first.md'), `Revealed wrong path: ${revealed[0]}`);

      // Middle-click second tab -> closes it.
      getTabs()[1].dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
      await until(() => getTabs().length === 2);

      // Right-click remaining first tab -> close others leaves 1 tab.
      getTabs()[0].dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: 60,
          clientY: 40,
        }),
      );
      await until(() => document.querySelector('.tab-context-menu'));
      [...document.querySelectorAll<HTMLButtonElement>('.tab-context-menu button')]
        .find((btn) => btn.textContent === '关闭其他标签')!
        .click();
      await until(() => getTabs().length === 1);
      return `${testCase}: tab context-menu dismissal, reveal-in-explorer, middle-click close and close-others passed`;
    }

    if (testCase === 'workspace-marquee-text') {
      const scroller = document.querySelector<HTMLElement>(
        '.editor-tab.active .milkdown-container',
      )!;
      const heading = document.querySelector<HTMLElement>('.editor-tab.active .ProseMirror h1')!;
      const table = document.querySelector<HTMLElement>('.editor-tab.active .ProseMirror table')!;
      const scrollerRect = scroller.getBoundingClientRect();
      const headingRect = heading.getBoundingClientRect();
      const tableRect = table.getBoundingClientRect();

      // 1. Small click jitter (< 10px) in blank space must not trigger marquee or select text.
      const jitterX = scrollerRect.left + 12;
      const jitterY = Math.max(scrollerRect.top + 8, headingRect.top);
      scroller.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          pointerType: 'mouse',
          pointerId: 1,
          clientX: jitterX,
          clientY: jitterY,
        }),
      );
      document.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          pointerType: 'mouse',
          pointerId: 1,
          clientX: jitterX + 5,
          clientY: jitterY + 4,
        }),
      );
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      check(
        !document.querySelector('.md-image-marquee'),
        'Small click jitter unexpectedly triggered the marquee',
      );
      document.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 0,
          pointerType: 'mouse',
          pointerId: 1,
          clientX: jitterX + 5,
          clientY: jitterY + 4,
        }),
      );

      // 2. Dragging in empty whitespace to the right of a short heading must not select text.
      const headingRange = document.createRange();
      headingRange.selectNodeContents(heading.firstChild!);
      const headingTextRect = headingRange.getBoundingClientRect();
      const emptyStartX = Math.min(scrollerRect.right - 60, headingTextRect.right + 40);
      const emptyEndX = Math.min(scrollerRect.right - 12, emptyStartX + 48);
      scroller.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          pointerType: 'mouse',
          pointerId: 2,
          clientX: emptyStartX,
          clientY: headingTextRect.top,
        }),
      );
      document.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          pointerType: 'mouse',
          pointerId: 2,
          clientX: emptyEndX,
          clientY: headingTextRect.bottom,
        }),
      );
      await until(() => document.querySelector('.md-image-marquee'));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      check(
        (window.getSelection()?.toString() ?? '').trim() === '',
        `Dragging in empty whitespace unexpectedly selected text: ${JSON.stringify(window.getSelection()?.toString())}`,
      );
      document.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 0,
          pointerType: 'mouse',
          pointerId: 2,
          clientX: emptyEndX,
          clientY: headingTextRect.bottom,
        }),
      );
      await until(() => !document.querySelector('.md-image-marquee'));

      // 3. Deliberate marquee drag from blank margin across heading + table selects text cleanly.
      const fromX = scrollerRect.left + 8;
      const fromY = Math.max(scrollerRect.top + 4, headingRect.top - 4);
      const toX = Math.min(scrollerRect.right - 8, tableRect.right + 12);
      const toY = Math.min(scrollerRect.bottom - 8, tableRect.bottom + 8);

      scroller.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          pointerType: 'mouse',
          pointerId: 3,
          clientX: fromX,
          clientY: fromY,
        }),
      );
      document.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          pointerType: 'mouse',
          pointerId: 3,
          clientX: toX,
          clientY: toY,
        }),
      );
      await until(() => document.querySelector('.md-image-marquee'));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const selectedWhileDragging = window.getSelection()?.toString() ?? '';
      check(
        selectedWhileDragging.includes('First Doc'),
        `Marquee did not select text while dragging: ${JSON.stringify(selectedWhileDragging)}`,
      );
      document.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 0,
          pointerType: 'mouse',
          pointerId: 3,
          clientX: toX,
          clientY: toY,
        }),
      );
      await until(() => !document.querySelector('.md-image-marquee'));
      const selectedAfterRelease = window.getSelection()?.toString() ?? '';
      check(
        selectedAfterRelease.includes('First Doc'),
        `Marquee text selection did not persist after release: ${JSON.stringify(selectedAfterRelease)}`,
      );
      return `${testCase}: marquee ignores jitter/empty whitespace and selects covered text cleanly`;
    }

    // workspace-copy-rich-text
    document.querySelector<HTMLButtonElement>('button[aria-label="更多文件操作"]')!.click();
    await until(() =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].some(
        (btn) => btn.textContent === '复制为富文本',
      ),
    );
    [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      .find((btn) => btn.textContent === '复制为富文本')!
      .click();
    await until(() => richHtml.length > 0);
    check(
      /<h1\b[^>]*style=/.test(richHtml) && /<table\b[^>]*style=/.test(richHtml),
      `Copied rich HTML is missing inline heading/table styles: ${richHtml.slice(0, 240)}`,
    );
    check(richPlain.includes('First Doc'), 'Copied plain-text fallback missing document content');
    return `${testCase}: copy as rich text wrote inline-styled HTML and plain text`;
  } finally {
    root.unmount();
    host.remove();
    localStorage.removeItem(WORKSPACE_FOLDER_STORAGE_KEY);
    if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
}
