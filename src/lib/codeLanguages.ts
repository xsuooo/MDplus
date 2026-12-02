export interface CodeLanguageOption {
  id: string;
  label: string;
}

/**
 * Curated code block languages supported by Refractor (plus Mermaid diagrams).
 * Unknown languages already present in a Markdown fence are preserved dynamically.
 */
export const CODE_LANGUAGES: readonly CodeLanguageOption[] = [
  { id: '', label: '文本' },
  { id: 'javascript', label: 'javascript' },
  { id: 'typescript', label: 'typescript' },
  { id: 'python', label: 'python' },
  { id: 'rust', label: 'rust' },
  { id: 'go', label: 'go' },
  { id: 'java', label: 'java' },
  { id: 'c', label: 'c' },
  { id: 'cpp', label: 'cpp' },
  { id: 'csharp', label: 'csharp' },
  { id: 'bash', label: 'bash' },
  { id: 'json', label: 'json' },
  { id: 'yaml', label: 'yaml' },
  { id: 'sql', label: 'sql' },
  { id: 'html', label: 'html' },
  { id: 'css', label: 'css' },
  { id: 'markdown', label: 'markdown' },
  { id: 'diff', label: 'diff' },
  { id: 'mermaid', label: 'mermaid' },
];

export function normalizeCodeLanguage(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

export function populateCodeLanguageSelect(select: HTMLSelectElement, current: string): void {
  select.replaceChildren();
  for (const entry of CODE_LANGUAGES) {
    const option = document.createElement('option');
    option.value = entry.id;
    option.textContent = entry.label;
    select.append(option);
  }
  syncCodeLanguageSelect(select, current);
}

export function syncCodeLanguageSelect(select: HTMLSelectElement, current: string): void {
  const normalized = normalizeCodeLanguage(current);
  const existing = select.querySelector<HTMLOptionElement>('option[data-custom="1"]');
  const builtIn = CODE_LANGUAGES.some((entry) => entry.id === normalized);
  if (builtIn) {
    existing?.remove();
  } else if (existing) {
    existing.value = normalized;
    existing.textContent = normalized;
  } else {
    const custom = document.createElement('option');
    custom.dataset.custom = '1';
    custom.value = normalized;
    custom.textContent = normalized;
    select.append(custom);
  }
  select.value = normalized;
}
