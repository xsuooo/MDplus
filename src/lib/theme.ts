import { refreshMermaidTheme } from './mermaidTheme';

/**
 * Commit a whole-window theme or appearance change in one single paint frame.
 * Suppressing transitions across a synchronous layout flush ensures buttons,
 * tabs, and panels never lag behind document text, tables, or code blocks.
 */
export function commitInstantThemeChange(apply: () => void): void {
  const root = document.documentElement;
  root.dataset.themeSwitching = '1';
  try {
    apply();
    // Force a full style/layout flush while transitions are disabled so the
    // browser records every element's new colors before transitions return.
    void root.offsetHeight;
  } finally {
    delete root.dataset.themeSwitching;
  }
}

/** Live colors keep controls editable while diagrams refresh independently. */
export function applyTheme(theme: 'light' | 'dark'): void {
  const root = document.documentElement;
  if (root.dataset.theme === theme) return;
  commitInstantThemeChange(() => {
    root.dataset.theme = theme;
  });
  void refreshMermaidTheme().catch((error) => console.warn('图表主题刷新失败', error));
}
