import { useCallback, useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { isTauri } from '@tauri-apps/api/core';
import { errorMessage } from '../lib/errors';
import { listWorkspaceFiles, type WorkspaceFileEntry } from '../lib/workspaceFs';

export const WORKSPACE_FOLDER_STORAGE_KEY = 'mdplus.workspaceFolder';

function readStoredFolder(): string | null {
  try {
    const raw = localStorage.getItem(WORKSPACE_FOLDER_STORAGE_KEY);
    return raw && raw.trim() ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredFolder(root: string | null): void {
  try {
    if (root) localStorage.setItem(WORKSPACE_FOLDER_STORAGE_KEY, root);
    else localStorage.removeItem(WORKSPACE_FOLDER_STORAGE_KEY);
  } catch {
    // ignore storage quota / private mode
  }
}

export interface WorkspaceFolderState {
  root: string | null;
  files: WorkspaceFileEntry[];
  loading: boolean;
  error: string | null;
  openFolder: (explicitRoot?: string) => Promise<boolean>;
  refreshFolder: () => Promise<void>;
  closeFolder: () => void;
}

export function useWorkspaceFolder(): WorkspaceFolderState {
  const [root, setRoot] = useState<string | null>(readStoredFolder);
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scanGeneration = useRef(0);

  const scan = useCallback(async (target: string, silentIfMissing = false): Promise<boolean> => {
    const gen = ++scanGeneration.current;
    setLoading(true);
    setError(null);
    try {
      const next = await listWorkspaceFiles(target);
      if (scanGeneration.current !== gen) return false;
      setRoot(target);
      setFiles(next);
      writeStoredFolder(target);
      return true;
    } catch (err) {
      if (scanGeneration.current !== gen) return false;
      if (silentIfMissing) {
        setRoot(null);
        setFiles([]);
        writeStoredFolder(null);
      } else {
        setError(errorMessage(err));
      }
      return false;
    } finally {
      if (scanGeneration.current === gen) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = readStoredFolder();
    if (!initial || !isTauri()) return;
    void scan(initial, true);
  }, [scan]);

  const openFolder = useCallback(
    async (explicitRoot?: string): Promise<boolean> => {
      if (explicitRoot) return scan(explicitRoot, false);
      if (!isTauri()) return false;
      const picked = await open({
        directory: true,
        multiple: false,
        title: '打开工作区文件夹',
      });
      if (typeof picked !== 'string' || !picked) return false;
      return scan(picked, false);
    },
    [scan],
  );

  const refreshFolder = useCallback(async () => {
    if (!root) return;
    await scan(root, false);
  }, [root, scan]);

  const closeFolder = useCallback(() => {
    scanGeneration.current += 1;
    setRoot(null);
    setFiles([]);
    setLoading(false);
    setError(null);
    writeStoredFolder(null);
  }, []);

  return { root, files, loading, error, openFolder, refreshFolder, closeFolder };
}
