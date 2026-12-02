import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CloseConfirmModal } from './components/CloseConfirmModal';
import { Welcome } from './components/Welcome';
import { MediaViewer } from './components/MediaViewer';
import { OutlinePanel, type SidebarTab } from './components/OutlinePanel';
import { QuickOpenModal } from './components/QuickOpenModal';
import { RecentMenu } from './components/RecentMenu';
import { RecoveryModal } from './components/RecoveryModal';
import { SearchBar } from './components/SearchBar';
import { SettingsNotice } from './components/SettingsNotice';
import { SessionRestoreNotice } from './components/SessionRestoreNotice';
import { ImageDropNotice } from './components/ImageDropNotice';
import { ImageStashNotice } from './components/ImageStashNotice';
import { ShortcutModal } from './components/ShortcutModal';
import { SourceEditorTab } from './components/SourceEditor';
import { StatusBar } from './components/StatusBar';
import { TabBar } from './components/TabBar';
import { Toolbar } from './components/Toolbar';
import { useDocumentClose } from './hooks/useDocumentClose';
import { useDocumentExport } from './hooks/useDocumentExport';
import { useDocumentFiles } from './hooks/useDocumentFiles';
import { useDocumentSave } from './hooks/useDocumentSave';
import { useWorkspace } from './hooks/useWorkspace';
import { useWorkspaceFolder } from './hooks/useWorkspaceFolder';
import { useEditorView } from './hooks/useEditorView';
import { useSourceOutline } from './hooks/useSourceOutline';
import { useTypography } from './hooks/useTypography';
import { useExternalChanges } from './hooks/useExternalChanges';
import { useImageDrop } from './hooks/useImageDrop';
import { usePreferences } from './hooks/usePreferences';
import { useAppearance } from './hooks/useAppearance';
import { useRecovery } from './hooks/useRecovery';
import { useWindowLifecycle } from './hooks/useWindowLifecycle';
import type { MediaPreview } from './lib/media';
import type { ImageDropResult } from './lib/imageDrop';
import type { SourceEditorApi } from './lib/sourceEditorApi';
import { showMessage } from './lib/dialog';
import { errorMessage } from './lib/errors';
import { readOutlineWidth, writeOutlineWidth } from './lib/outlineWidth';
import { pathKey } from './lib/paths';
import { externalLinkUrl, openExternalLink, resolveDocumentLink } from './lib/documentLinks';
import { revealInExplorer } from './lib/workspaceFs';
import { Presence } from './lib/presence';
import {
  createShortcutIndex,
  dispatchShortcut,
  isComposingEvent,
  type ShortcutAction,
} from './lib/shortcuts';
import { startupView } from './lib/startup';
import { cycleTabIndex, type TabWheelDirection } from './lib/tabWheel';
import './styles/global.css';
import './styles/workflow.css';
import './styles/studio.css';
import './styles/welcome.css';

const EditorTab = lazy(() =>
  import('./components/EditorTab').then(({ EditorTab }) => ({ default: EditorTab })),
);

export default function App() {
  const { appearance, changeAppearance } = useAppearance();
  const workspace = useWorkspace();
  const sourceApis = useRef<Record<string, SourceEditorApi>>({});
  const imageDropHandler = useRef<
    | ((paths: readonly string[], position: { x: number; y: number }) => Promise<ImageDropResult>)
    | null
  >(null);
  const [imageDropResult, setImageDropResult] = useState<ImageDropResult | null>(null);
  const registerSourceApi = useCallback((id: string, api: SourceEditorApi | null) => {
    if (api) sourceApis.current[id] = api;
    else delete sourceApis.current[id];
  }, []);
  const getSourceApi = useCallback((id: string) => sourceApis.current[id] ?? null, []);
  const routeImageDrop = useCallback(
    async (paths: string[], position: { x: number; y: number }) => {
      const handle = imageDropHandler.current;
      if (!handle) return;
      setImageDropResult(null);
      try {
        setImageDropResult(await handle(paths, position));
      } catch (error) {
        setImageDropResult({
          attempted: paths.length,
          inserted: 0,
          failures: paths.map((path) => ({ path, message: errorMessage(error) })),
        });
      }
    },
    [],
  );
  const {
    themeMode,
    outlineOpen,
    shortcuts,
    settingsError,
    preferencesReady,
    retrySettings,
    changeThemeMode,
    changeOutlineOpen,
    changeShortcuts,
    changeSourcePreference,
  } = usePreferences(workspace.setSourceMode);
  const {
    tabs,
    activeId,
    sourceMode,
    searchOpen,
    setSearchOpen,
    activeTab,
    tabRuntime,
    isAutoSavePaused,
    selectTab,
    registerSource,
    resolveContent,
    reorderTab,
  } = workspace;
  const workspaceFolder = useWorkspaceFolder();
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('outline');
  const [quickOpen, setQuickOpen] = useState(false);
  const [mediaPreview, setMediaPreview] = useState<MediaPreview | null>(null);
  useEffect(() => {
    setMediaPreview(null);
  }, [activeId, sourceMode]);
  const [outlineWidth, setOutlineWidth] = useState(readOutlineWidth);
  const [recentMenuOpen, setRecentMenuOpen] = useState(false);
  // 快捷键表先用默认值渲染,启动后由已保存的绑定覆盖,避免首帧闪断
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const {
    recentFiles,
    recentFilesReady,
    setRecentFiles,
    startupResolved,
    openFileFromPath,
    handleOpen,
    handleRemoveRecent,
    createDocument,
    sessionRestoreEnabled,
    changeSessionRestore,
    sessionFailures,
    retrySessionFailures,
    sessionRestoreBusy,
    sessionController,
  } = useDocumentFiles(workspace, { onImageDrop: routeImageDrop });
  const handleDocumentLink = useCallback(
    async (tabId: string, href: string) => {
      const tab = workspace.tabsRef.current.find((candidate) => candidate.id === tabId);
      if (!tab) return;
      try {
        // Web addresses leave the app; only relative Markdown links open as tabs.
        if (externalLinkUrl(href)) {
          await openExternalLink(href);
          return;
        }
        const link = await resolveDocumentLink(href, tab.path);
        const opened = await openFileFromPath(link.path);
        if (opened && link.hasFragment)
          await showMessage('文档已打开，暂时无法跳到链接指定的标题。可在目录中查找。');
      } catch (error) {
        await showMessage(errorMessage(error), 'error');
      }
    },
    [workspace.tabsRef, openFileFromPath],
  );
  const { persistWindowState, windowReady } = useWindowLifecycle(
    preferencesReady && recentFilesReady,
  );
  const recovery = useRecovery(workspace);
  useExternalChanges(workspace, recovery);
  const { doSave, scheduleAutoSave, handleSave, handleSaveAs, savingId } = useDocumentSave(
    workspace,
    recovery,
    setRecentFiles,
  );
  const { bodyFont, codeFont, editorWidth, changeBodyFont, changeCodeFont, changeEditorWidth } =
    useTypography(workspace);
  const {
    editorAreaRef,
    handleTabUpdate,
    handleEditorActivity,
    registerEditor,
    handleImagePaste,
    handleUndo,
    handleRedo,
    toggleSourceMode,
    handleSourceChange,
  } = useEditorView(workspace, recovery, scheduleAutoSave, changeSourcePreference);
  const { outlineItems, outlineStatus, jumpToOutline } = useSourceOutline(workspace, outlineOpen);
  const {
    handle: dropImages,
    pick: pickImages,
    picking: pickingImage,
    progress: imageDropProgress,
  } = useImageDrop(workspace, getSourceApi);
  imageDropHandler.current = dropImages;
  const undoActiveView = useCallback(() => {
    const current = workspace.currentView.current;
    if (current.sourceMode && current.activeId) sourceApis.current[current.activeId]?.undo();
    else handleUndo();
  }, [workspace.currentView, handleUndo]);
  const redoActiveView = useCallback(() => {
    const current = workspace.currentView.current;
    if (current.sourceMode && current.activeId) sourceApis.current[current.activeId]?.redo();
    else handleRedo();
  }, [workspace.currentView, handleRedo]);
  const handleSessionRestoreChange = useCallback(
    (enabled: boolean) => {
      void changeSessionRestore(enabled).catch((error) => {
        void showMessage(`无法保存启动设置：${errorMessage(error)}`, 'error');
      });
    },
    [changeSessionRestore],
  );
  const { exporting, handleExportHTML, handleExportPDF, handleCopyRichText } = useDocumentExport(
    workspace,
    recovery,
    bodyFont,
    codeFont,
  );
  const onClosing = useCallback(() => setMediaPreview(null), []);
  const {
    pendingCloseTab,
    closeBusy,
    closeTabRequest,
    closeTabsRequest,
    confirmClose,
    handleWindowClose,
  } = useDocumentClose(
    workspace,
    recovery,
    doSave,
    persistWindowState,
    onClosing,
    sessionController,
  );
  const {
    refreshRecovery,
    handleRestore,
    recoveryEntries,
    recoveryOpen,
    setRecoveryOpen,
    recoveryStates,
    handleRecoveryRemoved,
  } = recovery;

  /* ---------- 标签页操作 ---------- */
  useEffect(() => {
    writeOutlineWidth(outlineWidth);
  }, [outlineWidth]);

  useEffect(() => {
    if (!outlineOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // 输入法组字时的 Esc 是取消候选词(Chrome 上 keyCode 为 229),不能顺手关面板
      if (isComposingEvent(event)) return;
      // 搜索框、mermaid 编辑框、对话框等已经消费了这次 Esc,不要再关大纲
      if (event.defaultPrevented) return;
      event.preventDefault();
      changeOutlineOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [outlineOpen, changeOutlineOpen]);

  /* ---------- 全局快捷键(唯一分发点) ---------- */
  const cycleTab = useCallback(
    (delta: TabWheelDirection | number) => {
      const currentIndex = tabs.findIndex((t) => t.id === activeId);
      const nextIndex = cycleTabIndex(currentIndex, tabs.length, delta);
      if (nextIndex === null) return;
      selectTab(tabs[nextIndex]?.id ?? null);
    },
    [activeId, tabs, selectTab],
  );

  const runShortcut = useCallback(
    (action: ShortcutAction) => {
      switch (action) {
        case 'new':
          createDocument('blank');
          return;
        case 'open':
          void handleOpen();
          return;
        case 'quickOpen':
          setQuickOpen((v) => !v);
          return;
        case 'save':
          void handleSave();
          return;
        case 'saveAs':
          void handleSaveAs();
          return;
        case 'search':
          if (!activeId) return;
          setSearchOpen(true);
          editorAreaRef.current?.querySelector<HTMLInputElement>('.search-input')?.focus();
          return;
        case 'toggleOutline':
          changeOutlineOpen((v) => !v);
          return;
        case 'toggleSource':
          toggleSourceMode();
          return;
        case 'exportHtml':
          void handleExportHTML();
          return;
        case 'exportPdf':
          void handleExportPDF();
          return;
        case 'closeTab':
          if (activeId) void closeTabRequest(activeId);
          return;
        case 'nextTab':
          cycleTab(1);
          return;
        case 'prevTab':
          cycleTab(-1);
          return;
      }
    },
    [
      activeId,
      changeOutlineOpen,
      closeTabRequest,
      cycleTab,
      createDocument,
      editorAreaRef,
      handleExportHTML,
      handleExportPDF,
      handleOpen,
      handleSave,
      handleSaveAs,
      setSearchOpen,
      toggleSourceMode,
    ],
  );

  // 键位索引:一个动作可以挂多个键位,规范化后建表;同一组合键按定义顺序取第一个,与冲突提示一致
  const shortcutIndex = useMemo(() => createShortcutIndex(shortcuts), [shortcuts]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 目标元素已处理过该按键(编辑器 keymap、工具栏菜单)时不再重复响应
      if (e.defaultPrevented) return;
      // 输入法组字中(e.key === 'Process' 覆盖部分中文输入法)不响应
      if (isComposingEvent(e) || e.getModifierState('AltGraph')) return;
      // 有模态框/确认对话框打开时不响应
      if (shortcutsOpen || pendingCloseTab || recoveryOpen || mediaPreview || quickOpen) return;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      // Alt 组合不参与:AltGr 布局下 Ctrl+Alt+Z 是正常输入,Ctrl+Alt+Z 交给下面的快捷键表处理
      if (mod && !e.altKey && (key === 'z' || key === 'y')) {
        // 撤销/重做不走快捷键表:编辑器(contenteditable)聚焦时交给 Milkdown 自身 history keymap,避免重复撤销;
        // 源码组件自行处理撤销;其它 textarea/input 交给浏览器。
        const target = e.target as HTMLElement | null;
        const inEditable =
          !!target &&
          (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'INPUT');
        if (inEditable) return;
        e.preventDefault();
        if (key === 'y' || e.shiftKey) redoActiveView();
        else undoActiveView();
        return;
      }

      dispatchShortcut(e, shortcutIndex, runShortcut);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    shortcutIndex,
    shortcutsOpen,
    pendingCloseTab,
    recoveryOpen,
    mediaPreview,
    quickOpen,
    undoActiveView,
    redoActiveView,
    runShortcut,
  ]);

  /* ---------- 渲染 ---------- */
  const openRecents = useMemo(
    () =>
      recentFiles.filter((f) => !tabs.some((t) => t.path && pathKey(t.path) === pathKey(f.path))),
    [recentFiles, tabs],
  );

  const activeSaveState = !activeTab
    ? 'idle'
    : savingId === activeTab.id
      ? 'saving'
      : isAutoSavePaused(activeTab.id) || activeTab.externalChanged
        ? 'paused'
        : activeTab.isNew
          ? 'unsaved'
          : activeTab.dirty
            ? 'dirty'
            : 'saved';
  const view = startupView(startupResolved && (tabs.length > 0 || recentFilesReady), tabs.length);

  const handleInsertImage = useCallback(() => {
    setImageDropResult(null);
    void pickImages()
      .then((result) => {
        if (result) setImageDropResult(result);
      })
      .catch((error) => showMessage(`无法插入本地图片：${errorMessage(error)}`, 'error'));
  }, [pickImages]);

  const handleOpenFolder = useCallback(() => {
    void workspaceFolder
      .openFolder()
      .then((opened) => {
        if (opened) {
          setSidebarTab('files');
          changeOutlineOpen(true);
        }
      })
      .catch((error) => showMessage(`无法打开文件夹：${errorMessage(error)}`, 'error'));
  }, [changeOutlineOpen, workspaceFolder]);

  return (
    <div className="app" data-body-font={bodyFont} data-starting={!windowReady}>
      <SettingsNotice error={settingsError} onRetry={retrySettings} />
      <SessionRestoreNotice
        failures={sessionFailures}
        busy={sessionRestoreBusy}
        onRetry={() => void retrySessionFailures()}
      />
      <Toolbar
        bindings={shortcuts}
        exporting={exporting}
        onOpen={() => void handleOpen()}
        onNew={() => createDocument('blank')}
        onNewExample={() => createDocument('basic')}
        onSave={() => void handleSave()}
        onSaveAs={() => void handleSaveAs()}
        onOpenFolder={handleOpenFolder}
        onCopyRichText={() => void handleCopyRichText()}
        onInsertImage={handleInsertImage}
        pickingImage={pickingImage || imageDropProgress !== null}
        onExportHTML={() => void handleExportHTML()}
        onExportPDF={() => void handleExportPDF()}
        hasActiveTab={Boolean(activeTab)}
        activeIsNew={Boolean(activeTab?.isNew)}
        saving={savingId === activeTab?.id}
        onSearch={() => setSearchOpen((v) => !v)}
        searchOpen={searchOpen}
        onToggleOutline={() => changeOutlineOpen((v) => !v)}
        outlineOpen={outlineOpen}
        sourceMode={sourceMode}
        onToggleSource={toggleSourceMode}
        onRecent={() => setRecentMenuOpen((v) => !v)}
        recentOpen={recentMenuOpen}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onWindowClose={handleWindowClose}
      />

      {view === 'loading' && tabs.length === 0 && <div className="tabbar" aria-hidden="true" />}
      <TabBar
        bindings={shortcuts}
        tabs={tabs}
        activeId={activeId}
        onSelect={selectTab}
        onClose={closeTabRequest}
        onCloseOthers={(id) => closeTabsRequest(tabs.filter((t) => t.id !== id).map((t) => t.id))}
        onCloseRight={(id) => {
          const index = tabs.findIndex((t) => t.id === id);
          if (index >= 0) closeTabsRequest(tabs.slice(index + 1).map((t) => t.id));
        }}
        onCopyPath={(path) => {
          void navigator.clipboard
            .writeText(path)
            .catch((error) => showMessage(`无法复制路径：${errorMessage(error)}`, 'error'));
        }}
        onRevealInExplorer={(path) => {
          void revealInExplorer(path).catch((error) =>
            showMessage(`无法在资源管理器中显示：${errorMessage(error)}`, 'error'),
          );
        }}
        onReorder={reorderTab}
        onNew={() => createDocument('blank')}
        onWheelSwitch={cycleTab}
      />

      <ImageDropNotice
        result={imageDropResult}
        progress={imageDropProgress}
        onDismiss={() => setImageDropResult(null)}
      />

      <ImageStashNotice tabId={activeId} />

      <div className="app-body">
        <Presence present={outlineOpen}>
          <button
            className="outline-backdrop"
            onClick={() => changeOutlineOpen(false)}
            aria-label="关闭目录"
            tabIndex={-1}
          />
        </Presence>
        <OutlinePanel
          open={outlineOpen}
          onToggle={() => changeOutlineOpen((v) => !v)}
          width={outlineWidth}
          onWidthChange={setOutlineWidth}
          items={activeTab ? outlineItems : []}
          status={outlineStatus}
          onJump={jumpToOutline}
          activeTab={sidebarTab}
          onTabChange={setSidebarTab}
          workspaceFolder={workspaceFolder}
          activeFilePath={activeTab?.path ?? null}
          onOpenFile={(path) => void openFileFromPath(path)}
        />

        <main
          className="editor-area"
          data-source-mode={sourceMode}
          data-editor-width={editorWidth}
          ref={editorAreaRef}
        >
          {view === 'loading' ? (
            <div className="startup-placeholder" aria-hidden="true" />
          ) : view === 'welcome' ? (
            <Welcome
              recents={openRecents}
              onNew={() => createDocument('blank')}
              onOpen={() => void handleOpen()}
              onExample={() => createDocument('basic')}
              onRecent={(path) => void openFileFromPath(path)}
            />
          ) : (
            <Suspense fallback={<div className="startup-placeholder" aria-hidden="true" />}>
              {tabs.map((tab) => (
                <EditorTab
                  key={tab.id}
                  tabId={tab.id}
                  initialContent={tab.initialContent}
                  isNew={tab.isNew}
                  active={tab.id === activeId}
                  sourceMode={tab.id === activeId && sourceMode}
                  onUpdate={handleTabUpdate}
                  onActivity={handleEditorActivity}
                  onRegister={registerEditor}
                  onImagePaste={handleImagePaste}
                  onInsertImage={handleInsertImage}
                  onMediaPreview={setMediaPreview}
                  onDocumentLink={handleDocumentLink}
                />
              ))}
            </Suspense>
          )}

          <Presence key={activeId} present={Boolean(activeTab) && searchOpen}>
            <SearchBar
              documentId={activeId ?? undefined}
              editor={
                !sourceMode && activeId ? (tabRuntime.current[activeId]?.editor ?? null) : null
              }
              source={
                sourceMode && activeTab
                  ? {
                      input: tabRuntime.current[activeTab.id]?.sourceInput ?? null,
                      text: resolveContent(activeTab),
                      api: getSourceApi(activeTab.id),
                    }
                  : undefined
              }
              onClose={() => setSearchOpen(false)}
            />
          </Presence>

          {tabs.map((tab) => (
            <SourceEditorTab
              key={tab.id}
              tabId={tab.id}
              active={tab.id === activeId && sourceMode}
              value={resolveContent(tab)}
              onRegister={registerSource}
              onApi={registerSourceApi}
              imageRewrites={tabRuntime.current[tab.id]?.sourceRewrites}
              onChange={handleSourceChange}
              onClose={toggleSourceMode}
              onImagePaste={handleImagePaste}
            />
          ))}
        </main>
      </div>

      <StatusBar
        bindings={shortcuts}
        tab={activeTab}
        themeMode={themeMode}
        onThemeMode={changeThemeMode}
        sourceMode={sourceMode}
        saveState={activeSaveState}
        editorAreaRef={editorAreaRef}
        bodyFont={bodyFont}
        codeFont={codeFont}
        onBodyFont={changeBodyFont}
        onCodeFont={changeCodeFont}
        editorWidth={editorWidth}
        onEditorWidth={changeEditorWidth}
        appearance={appearance}
        onAppearance={changeAppearance}
        recoveryStatus={activeId ? recoveryStates[activeId] : undefined}
        onRecovery={() => {
          setRecoveryOpen(true);
          void refreshRecovery();
        }}
      />

      <Presence present={Boolean(mediaPreview)}>
        {mediaPreview && <MediaViewer media={mediaPreview} onClose={() => setMediaPreview(null)} />}
      </Presence>
      <Presence present={recoveryOpen}>
        <RecoveryModal
          entries={recoveryEntries}
          onRestore={handleRestore}
          onRemove={handleRecoveryRemoved}
          onClose={() => setRecoveryOpen(false)}
        />
      </Presence>

      <Presence present={quickOpen}>
        <QuickOpenModal
          tabs={tabs}
          workspaceFiles={workspaceFolder.files}
          recentFiles={recentFiles}
          onSelectTab={selectTab}
          onOpenPath={(path) => void openFileFromPath(path)}
          onClose={() => setQuickOpen(false)}
        />
      </Presence>

      <Presence present={shortcutsOpen}>
        <ShortcutModal
          bindings={shortcuts}
          onChange={changeShortcuts}
          onClose={() => setShortcutsOpen(false)}
        />
      </Presence>

      <Presence present={Boolean(pendingCloseTab)}>
        {pendingCloseTab && (
          <CloseConfirmModal
            title={pendingCloseTab.title}
            busy={closeBusy}
            onConfirm={(action) => void confirmClose(action)}
          />
        )}
      </Presence>

      <Presence present={recentMenuOpen}>
        <RecentMenu
          items={recentFiles}
          onOpen={(path) => {
            setRecentMenuOpen(false);
            void openFileFromPath(path);
          }}
          onRemove={(path) => void handleRemoveRecent(path)}
          restoreSessionEnabled={sessionRestoreEnabled}
          onRestoreSessionChange={handleSessionRestoreChange}
          sessionRestoreBusy={sessionRestoreBusy}
          sessionFailureCount={sessionFailures.length}
          onRetrySession={() => void retrySessionFailures()}
          onClose={() => setRecentMenuOpen(false)}
        />
      </Presence>
    </div>
  );
}
