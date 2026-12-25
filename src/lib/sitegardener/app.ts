import {
  fetchLatestPatrolSnapshot,
  fetchServerCapabilities,
} from './pa-assistant.ts';
import {
  createInitialState,
  createPersistScheduler,
  hydrateRevisionsFromIdb,
  initTheme,
  type AppRuntimeContext,
  type AppState,
} from './app-state.ts';
import { createArticleActions, type ArticleActions } from './article-actions.ts';
import { createPaController } from './pa-controller.ts';
import { renderAppShell } from './views-main.ts';
import { renderArticleWorkspace } from './views-article.ts';
import { bindAllEventsAndOverlays, bindUploadDropzone } from './events-and-overlays.ts';

/** 挂载 SiteGardener 桌面工作台（保留零破坏入口签名） */
export function mountSiteGardener(): void {
  const rootEl = document.getElementById('sg-root');
  if (!rootEl) return;
  const root: HTMLElement = rootEl;

  initTheme();

  let state: AppState = createInitialState();
  let idbHydrated = false;
  let stateGeneration = 1;
  let toastTimer: number | undefined;
  let llmProbePromise: Promise<void> = Promise.resolve();
  let articleActions!: ArticleActions;

  function showToast(msg: string): void {
    const el = document.getElementById('sg-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.classList.remove('show'), 3300);
  }

  const schedulePersist = createPersistScheduler({
    getState: () => state,
    showToast,
    isIdbHydrated: () => idbHydrated,
  });

  function render(): void {
    schedulePersist();
    document.body.classList.toggle('is-pa-locked', state.activeView === 'goal');
    const articleHtml = state.activeView === 'article' ? renderArticleWorkspace(state) : '';
    root.innerHTML = renderAppShell(state, articleHtml);
    bindUploadDropzone({ showToast }, articleActions);
  }

  const ctx: AppRuntimeContext = {
    root,
    getState: () => state,
    setState: (next: AppState) => {
      state = next;
    },
    render,
    schedulePersist,
    showToast,
    awaitLlmProbe: () => llmProbePromise,
    isIdbHydrated: () => idbHydrated,
    setIdbHydrated: (hydrated: boolean) => {
      idbHydrated = hydrated;
    },
    getStateGeneration: () => stateGeneration,
    bumpStateGeneration: () => {
      stateGeneration += 1;
      idbHydrated = true;
      return stateGeneration;
    },
  };

  articleActions = createArticleActions(ctx);
  const paController = createPaController(ctx, articleActions);

  bindAllEventsAndOverlays(ctx, articleActions, paController);
  render();

  window.addEventListener('sg-usage-updated', () => {
    if (state.modelMenuOpen || state.settingsOpen) {
      render();
    }
  });

  void hydrateRevisionsFromIdb(ctx);

  llmProbePromise = fetchServerCapabilities(state.ownerWriteSecret).then((info) => {
    state.llmConfig.serverAvailable = info.available;
    state.llmConfig.serverProvider = info.provider;
    state.llmConfig.serverProviderLabel = info.providerLabel;
    state.llmConfig.serverModel = info.model;
    state.actorMode = info.actorMode;
    state.serverCapabilities = info.capabilities;
    render();
  });

  // 静默拉取云端 D1 定时巡检快照（未启用 D1 时 0 报错安静忽略）
  void fetchLatestPatrolSnapshot().then((snapshot) => {
    if (!snapshot.available) return;
    if (!snapshot.latestRun && snapshot.items.length === 0) return;
    state.patrolLatestRun = snapshot.latestRun;
    state.patrolItems = snapshot.items;
    if (snapshot.latestRun?.createdAt) {
      state.lastPatrolAt = snapshot.latestRun.createdAt;
    }
    render();
  });
}
