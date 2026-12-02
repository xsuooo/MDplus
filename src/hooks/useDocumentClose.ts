import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useCallback, useEffect, useRef, useState } from 'react';
import { showMessage } from '../lib/dialog';
import { flushEditorUpdate } from '../lib/editorUpdates';
import { needsDocumentProtection } from '../lib/documentProtection';
import { errorMessage } from '../lib/errors';
import type { Tab } from '../lib/types';

import type { Workspace } from './useWorkspace';
import type { RecoveryController } from './useRecovery';
import type { WindowSessionController } from './useSessionPersistence';

export function useDocumentClose(
  workspace: Workspace,
  recovery: Pick<RecoveryController, 'deleteRecoverySnapshot' | 'saveRecoverySnapshot'>,
  doSave: (id: string, options?: { manual?: boolean }) => Promise<boolean>,
  persistWindowState: () => Promise<void>,
  onClosing: () => void,
  sessionController?: WindowSessionController,
) {
  const { tabsRef, tabRuntime, resolveContent, removeTab } = workspace;
  const { deleteRecoverySnapshot, saveRecoverySnapshot } = recovery;
  const [pendingCloseTab, setPendingCloseState] = useState<Tab | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const pendingClose = useRef<Tab | null>(null);
  const setPendingCloseTab = useCallback((tab: Tab | null) => {
    pendingClose.current = tab;
    setPendingCloseState(tab);
  }, []);
  // One request generation covers every await in tab/window close. Cancelling
  // invalidates closing continuations independently of the disk save itself.
  const closeGeneration = useRef(0);
  const confirmingClose = useRef<number | null>(null);
  const pendingWindowClose = useRef(false);
  const pendingBatchQueue = useRef<string[]>([]);
  const flushEditor = useCallback(
    (id: string) => {
      const editor = tabRuntime.current[id]?.editor;
      if (editor) flushEditorUpdate(editor);
    },
    [tabRuntime],
  );

  const closeTabRequest = useCallback(
    (id: string) => {
      flushEditor(id);
      // 从 tabsRef 读取,保证输入节流期间未落定到 state 的 dirty 也能被正确拦截
      const tab = tabsRef.current.find((t) => t.id === id);
      if (!tab || pendingWindowClose.current) return;
      const request = ++closeGeneration.current;
      confirmingClose.current = null;
      pendingBatchQueue.current = [];
      setCloseBusy(false);
      if (needsDocumentProtection(tab, resolveContent(tab))) {
        saveRecoverySnapshot(tab);
        setPendingCloseTab(tab);
      } else {
        const generation = tabRuntime.current[id]?.contentVersion;
        void deleteRecoverySnapshot(id).then((clean) => {
          if (closeGeneration.current !== request) return;
          const current = tabsRef.current.find((item) => item.id === id);
          if (
            current &&
            (tabRuntime.current[id]?.contentVersion !== generation ||
              needsDocumentProtection(current, resolveContent(current)))
          ) {
            saveRecoverySnapshot(current);
            setPendingCloseTab(current);
          } else if (clean) {
            if (current) sessionController?.forgetClosedTab?.(current);
            removeTab(id);
          } else void showMessage('无法清理恢复副本，本次关闭已取消。请重试。', 'error');
        });
      }
    },
    [
      tabsRef,
      flushEditor,
      setPendingCloseTab,
      tabRuntime,
      deleteRecoverySnapshot,
      removeTab,
      saveRecoverySnapshot,
      resolveContent,
      sessionController,
    ],
  );

  const processNextBatch = useCallback(
    async (request: number) => {
      while (pendingBatchQueue.current.length > 0) {
        if (closeGeneration.current !== request || pendingWindowClose.current) return;
        const id = pendingBatchQueue.current.shift()!;
        flushEditor(id);
        const tab = tabsRef.current.find((item) => item.id === id);
        if (!tab) continue;
        if (needsDocumentProtection(tab, resolveContent(tab))) {
          saveRecoverySnapshot(tab);
          setPendingCloseTab(tab);
          return;
        }
        const generation = tabRuntime.current[id]?.contentVersion;
        const clean = await deleteRecoverySnapshot(id);
        if (closeGeneration.current !== request || pendingWindowClose.current) return;
        const current = tabsRef.current.find((item) => item.id === id);
        if (!current) continue;
        if (
          tabRuntime.current[id]?.contentVersion !== generation ||
          needsDocumentProtection(current, resolveContent(current))
        ) {
          saveRecoverySnapshot(current);
          setPendingCloseTab(current);
          return;
        }
        if (!clean) {
          pendingBatchQueue.current = [];
          await showMessage('无法清理恢复副本，本次关闭已取消。请重试。', 'error');
          return;
        }
        sessionController?.forgetClosedTab?.(current);
        removeTab(id);
      }
    },
    [
      deleteRecoverySnapshot,
      flushEditor,
      removeTab,
      resolveContent,
      saveRecoverySnapshot,
      sessionController,
      setPendingCloseTab,
      tabRuntime,
      tabsRef,
    ],
  );

  const closeTabsRequest = useCallback(
    (ids: string[]) => {
      if (!ids.length || pendingWindowClose.current) return;
      const request = ++closeGeneration.current;
      confirmingClose.current = null;
      setCloseBusy(false);
      setPendingCloseTab(null);
      pendingBatchQueue.current = [...ids];
      void processNextBatch(request);
    },
    [processNextBatch, setPendingCloseTab],
  );

  // Initially clean windows and the final confirmed tab share the same barriers.
  // A fixed queue misses edits in tabs which were clean at the first request.
  const continueWindowClose = useCallback(
    async (request: number) => {
      const isCurrent = () => pendingWindowClose.current && closeGeneration.current === request;
      const offerDirtyTab = () => {
        for (const tab of tabsRef.current) flushEditor(tab.id);
        const dirty = tabsRef.current.find((tab) =>
          needsDocumentProtection(tab, resolveContent(tab)),
        );
        if (!dirty) return false;
        saveRecoverySnapshot(dirty);
        setPendingCloseTab(dirty);
        return true;
      };
      if (!isCurrent() || offerDirtyTab()) return;
      try {
        const cleaned = await Promise.all(
          tabsRef.current.map((tab) => deleteRecoverySnapshot(tab.id)),
        );
        if (!isCurrent()) return;
        if (cleaned.some((success) => !success)) {
          pendingWindowClose.current = false;
          sessionController?.cancelClosingSession();
          await showMessage('无法清理恢复副本，本次退出已取消。请重试。', 'error');
          return;
        }
        if (offerDirtyTab()) return;
        await persistWindowState();
        if (!isCurrent() || offerDirtyTab()) return;
        try {
          await sessionController?.commitClosingSession();
        } catch (err) {
          // Documents are already protected here; a lost session list must not trap the window.
          console.error('保存会话失败，仍继续关闭窗口', err);
        }
        if (!isCurrent() || offerDirtyTab()) return;
        await getCurrentWindow().destroy();
        if (isCurrent()) pendingWindowClose.current = false;
      } catch (err) {
        if (!isCurrent()) return;
        pendingWindowClose.current = false;
        sessionController?.cancelClosingSession();
        console.error('关闭窗口失败', err);
        await showMessage(`关闭窗口失败:${errorMessage(err)}`, 'error');
      }
    },
    [
      tabsRef,
      flushEditor,
      saveRecoverySnapshot,
      setPendingCloseTab,
      resolveContent,
      persistWindowState,
      deleteRecoverySnapshot,
      sessionController,
    ],
  );

  const confirmClose = useCallback(
    async (action: 'save' | 'discard' | 'cancel') => {
      const pendingCloseTab = pendingClose.current;
      if (!pendingCloseTab) return;
      if (action === 'cancel') {
        ++closeGeneration.current;
        confirmingClose.current = null;
        pendingBatchQueue.current = [];
        setCloseBusy(false);
        setPendingCloseTab(null);
        if (pendingWindowClose.current) sessionController?.cancelClosingSession();
        pendingWindowClose.current = false;
        return;
      }
      if (confirmingClose.current !== null) return;
      const request = closeGeneration.current;
      const isCurrent = () => closeGeneration.current === request;
      confirmingClose.current = request;
      setCloseBusy(true);
      const closedId = pendingCloseTab.id;
      try {
        if (action === 'save') {
          const saved = await doSave(closedId, { manual: true });
          const savedTab = tabsRef.current.find((candidate) => candidate.id === closedId);
          if (
            !isCurrent() ||
            !saved ||
            !savedTab ||
            needsDocumentProtection(savedTab, resolveContent(savedTab))
          )
            return;
          if (pendingWindowClose.current) sessionController?.updateClosingTab(savedTab);
        }
        const closingGeneration = tabRuntime.current[closedId]?.contentVersion;
        const clean = await deleteRecoverySnapshot(closedId);
        const current = tabsRef.current.find((tab) => tab.id === closedId);
        if (!isCurrent()) {
          if (current && needsDocumentProtection(current, resolveContent(current)))
            saveRecoverySnapshot(current);
          return;
        }
        if (!clean) {
          await showMessage('无法清理恢复副本，本次关闭已取消。请重试。', 'error');
          return;
        }
        if (
          tabRuntime.current[closedId]?.contentVersion !== closingGeneration ||
          (action === 'save' &&
            current &&
            needsDocumentProtection(current, resolveContent(current)))
        ) {
          if (current) {
            saveRecoverySnapshot(current);
            setPendingCloseTab(current);
          }
          return;
        }
        setPendingCloseTab(null);
        if (pendingWindowClose.current && current) sessionController?.updateClosingTab(current);
        else if (current) sessionController?.forgetClosedTab?.(current);
        removeTab(closedId);
        if (pendingWindowClose.current) await continueWindowClose(request);
        else if (pendingBatchQueue.current.length > 0) await processNextBatch(request);
      } catch (error) {
        if (!isCurrent()) return;
        const current = tabsRef.current.find((tab) => tab.id === closedId);
        if (current) {
          saveRecoverySnapshot(current);
          setPendingCloseTab(current);
        }
        console.error('关闭文稿失败', error);
        await showMessage(`关闭失败，文稿仍保留，请重试：${errorMessage(error)}`, 'error');
      } finally {
        if (confirmingClose.current === request) {
          confirmingClose.current = null;
          setCloseBusy(false);
        }
      }
    },
    [
      setPendingCloseTab,
      tabRuntime,
      deleteRecoverySnapshot,
      tabsRef,
      removeTab,
      continueWindowClose,
      processNextBatch,
      doSave,
      saveRecoverySnapshot,
      resolveContent,
      sessionController,
    ],
  );

  /* ---------- 关闭窗口时确认未保存改动 ---------- */
  const beginWindowClose = useCallback(async () => {
    onClosing();
    if (pendingWindowClose.current) return;
    const request = ++closeGeneration.current;
    confirmingClose.current = null;
    pendingBatchQueue.current = [];
    setCloseBusy(false);
    pendingWindowClose.current = true;
    sessionController?.captureClosingSession();
    await continueWindowClose(request);
  }, [continueWindowClose, onClosing, sessionController]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    try {
      void getCurrentWindow()
        .onCloseRequested((event) => {
          event.preventDefault();
          void beginWindowClose();
        })
        .then((dispose) => {
          if (disposed) dispose();
          else unlisten = dispose;
        })
        .catch((err) => {
          console.error('注册窗口关闭监听失败', err);
        });
    } catch {
      // 浏览器预览没有 Tauri 窗口事件,不影响编辑器使用。
    }
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [beginWindowClose]);

  const handleWindowClose = useCallback(() => {
    void beginWindowClose();
  }, [beginWindowClose]);

  return {
    pendingCloseTab,
    closeBusy,
    closeTabRequest,
    closeTabsRequest,
    confirmClose,
    handleWindowClose,
  };
}
