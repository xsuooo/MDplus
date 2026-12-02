import { invoke, isTauri } from '@tauri-apps/api/core';

export interface WorkspaceFileEntry {
  path: string;
  relativePath: string;
  name: string;
}

export async function listWorkspaceFiles(root: string): Promise<WorkspaceFileEntry[]> {
  if (!isTauri()) return [];
  return invoke<WorkspaceFileEntry[]>('list_workspace_files', { root });
}

export async function revealInExplorer(path: string): Promise<void> {
  if (!isTauri()) return;
  await invoke<void>('reveal_in_explorer', { path });
}

export function parentDirectory(filePath: string): string | null {
  const cleaned = filePath.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  if (idx <= 0) return null;
  const dir = cleaned.slice(0, idx);
  // Keep trailing backslash on Windows drive roots like "C:".
  return /^[a-zA-Z]:$/.test(dir) ? `${dir}\\` : dir;
}

export function folderBaseName(folderPath: string): string {
  const cleaned = folderPath.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  return idx >= 0 ? cleaned.slice(idx + 1) || cleaned : cleaned;
}
