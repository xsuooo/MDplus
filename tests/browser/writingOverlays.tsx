import { createRoot } from 'react-dom/client';
import { Editor, editorViewCtx } from '@milkdown/kit/core';
import { TextSelection } from '@milkdown/prose/state';
import App from '../../src/App';
import { createNativeMocks } from './nativeMocks';
import '../../src/styles/global.css';

export const writingCases = [
  'writing-bubble-and-link',
  'writing-slash-menu',
  'writing-table-bar',
  'writing-code-language',
] as const;
export type WritingCase = (typeof writingCases)[number];

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function until(condition: () => unknown) {
  const deadline = performance.now() + 25000;
  while (!condition()) {
    check(performance.now() < deadline, 'Writing overlays regression timed out');
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

export async function runWritingRegression(testCase: WritingCase): Promise<string> {
  const path = 'C:/notes/writing.md';
  const markdown =
    testCase === 'writing-table-bar'
      ? '| 列一 | 列二 |\n| --- | --- |\n| 甲 | 乙 |\n'
      : testCase === 'writing-code-language'
        ? '```typescript\nconst x = 1;\n```\n'
        : testCase === 'writing-slash-menu'
          ? '\n'
          : 'Hello world in MDPlus\n';

  const defaults = createNativeMocks();
  createNativeMocks({
    fallback(command, args) {
      if (command === 'take_startup_files') return [path];
      if (command === 'read_document' || command === 'document_revision')
        return { path: args.path, content: markdown, revision: 'writing:1', mtime: 1 };
      return defaults.invoke(command, args);
    },
  }).install();

  const make = Editor.make;
  let activeEditor: Editor | undefined;
  Editor.make = () => {
    activeEditor = make();
    return activeEditor;
  };

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  root.render(<App />);
  try {
    await until(() => activeEditor && document.querySelector('.editor-tab.active .ProseMirror'));
    const view = activeEditor!.action((ctx) => ctx.get(editorViewCtx));
    view.focus();

    if (testCase === 'writing-bubble-and-link') {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 6)));
      await until(() => document.querySelector('.editor-bubble-bar'));
      document.querySelector<HTMLButtonElement>('button[aria-label="加粗"]')!.click();
      await until(() => document.querySelector('.ProseMirror strong')?.textContent === 'Hello');
      document.querySelector<HTMLButtonElement>('button[aria-label="链接"]')!.click();
      await until(() => document.querySelector<HTMLInputElement>('.editor-link-input'));
      const input = document.querySelector<HTMLInputElement>('.editor-link-input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'https://example.com/mdplus',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector<HTMLButtonElement>('.editor-overlay-btn-primary')!.click();
      await until(() =>
        document.querySelector('.ProseMirror a[href="https://example.com/mdplus"]'),
      );

      // Move collapsed caret inside the link -> link popover appears and can remove link.
      view.focus();
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 3, 3)));
      await until(() => document.querySelector('.editor-link-popover'));
      check(
        document.querySelector('.editor-link-href')?.textContent === 'https://example.com/mdplus',
        'Link popover did not display active URL',
      );
      const removeButton = [
        ...document.querySelectorAll<HTMLButtonElement>('.editor-link-popover button'),
      ].find((btn) => btn.textContent === '取消链接')!;
      removeButton.click();
      await until(() => !document.querySelector('.ProseMirror a'));
      return `${testCase}: bubble formatting, inline link creation, popover inspection and unlink passed`;
    }

    if (testCase === 'writing-slash-menu') {
      view.dispatch(view.state.tr.insertText('/tab', 1, 1));
      await until(() => document.querySelector('.editor-slash-menu'));
      const options = [...document.querySelectorAll('.editor-slash-item')];
      check(
        options.length === 1 && options[0].textContent?.includes('表格'),
        `Slash menu did not filter to table: ${options.map((el) => el.textContent).join(', ')}`,
      );
      view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
      await until(
        () =>
          document.querySelector('.ProseMirror table') &&
          !document.querySelector('.editor-slash-menu'),
      );
      check(
        !document.querySelector('.ProseMirror')!.textContent?.includes('/tab'),
        'Slash trigger text remained after executing command',
      );
      return `${testCase}: slash trigger, live filtering and Enter insertion passed`;
    }

    if (testCase === 'writing-table-bar') {
      let cellPos = 0;
      view.state.doc.descendants((node, pos) => {
        if (!cellPos && node.type.name === 'table_cell') cellPos = pos + 2;
      });
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cellPos)));
      await until(() => document.querySelector('.editor-table-bar'));
      const clickTableBtn = (label: string) => {
        const button = [
          ...document.querySelectorAll<HTMLButtonElement>('.editor-table-bar button'),
        ].find((el) => el.textContent === label);
        check(button && !button.disabled, `Missing enabled table button: ${label}`);
        button.click();
      };
      clickTableBtn('+下行');
      await until(() => document.querySelectorAll('.ProseMirror tr').length === 3);
      clickTableBtn('+右列');
      await until(() => document.querySelectorAll('.ProseMirror th').length === 3);
      clickTableBtn('删表');
      await until(() => !document.querySelector('.ProseMirror table'));
      return `${testCase}: table floating bar row/column add and table delete passed`;
    }

    const select = document.querySelector<HTMLSelectElement>('.md-code-language-select');
    check(
      select && select.value === 'typescript',
      'Code block language select missing initial value',
    );
    select.value = 'python';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => document.querySelector('.md-code-block code.language-python'));
    select.value = 'mermaid';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => document.querySelector('.md-mermaid-node'));
    return `${testCase}: code language selector switches highlighting and converts to Mermaid`;
  } finally {
    root.unmount();
    host.remove();
    Editor.make = make;
  }
}
