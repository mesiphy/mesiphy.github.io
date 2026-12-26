import type {
  ArticleRevision,
  DraftPrResult,
  InlineAnnotation,
  SiteArticle,
  TaskCategory,
  WorkspaceMode,
} from './types.ts';
import {
  computeUnifiedGitDiff,
  countVisibleChars,
  findBannedTerms,
  formatStandardUnifiedPatch,
  mergeDefaultLiveReminders,
  mergeRepoLessons,
  parseLessonsMarkdown,
  parseMarkdownDocument,
  renderLessonsMd,
  scanSiteHealth,
  serializeArticleMarkdown,
  verifyProposalWithGuardrails,
} from './guardrails.ts';
import {
  fetchDraftPrStatus,
  submitDraftPrRequest,
} from './pa-assistant.ts';
import { createCycleTwoArticle } from './sample-site.ts';
import {
  makeTrace,
  parseCustomMarkdown,
  redoProposalWithFeedback,
  runInspectionCycle,
} from './agent-engine.ts';
import { runAiSlopReview } from './ai-slop-reviewer.ts';
import { runPublishReview } from './publish-reviewer.ts';
import {
  extractCandidateTermsFromRule,
  runRuleGoldenRegression,
} from './rule-regression.ts';
import { buildCrossPostLinkPatches, runCrossPostCheck } from './cross-post.ts';
import { applyStructuredPatch } from './patcher.ts';
import { clearHarnessCheckpoint, mergeRealCorpusWithSaved } from './storage.ts';
import { clearSiteGardenerIdb } from './storage-idb.ts';
import {
  buildFreshArticlesForMode,
  createInitialState,
  ensureRevisionsForArticles,
  getArticleRevisions,
  getPrimaryProposal,
  type AppRuntimeContext,
  type AppState,
} from './app-state.ts';
import {
  appendAttemptAsRevision,
  appendAttemptIfChanged,
  copyTextToClipboard,
  createOriginalRevision,
  downloadTextFile,
  extractTermsFromFeedback,
  formatRevisionShort,
  formatRevisionTitle,
  nowStamp,
} from './ui-utils.ts';

export interface ArticleActions {
  openArticle: (
    articleId: string,
    preferredTab?: 'diff' | 'edit' | 'preview' | 'slop' | 'crosspost',
  ) => void;
  ingestUploadedMarkdown: (
    rawText: string,
    fileName?: string,
    options?: { stayInCurrentView?: boolean },
  ) => SiteArticle;
  commitEditorDraftToRevision: () => void;
  applyRevisionToArticle: (articleId: string, rev: ArticleRevision) => void;
  runAgentIteration: (
    articleId: string,
    feedback: string,
    rememberLesson: boolean,
    annotations?: InlineAnnotation[],
    options?: { stayInCurrentView?: boolean },
  ) => Promise<void>;
  triggerRuleRegression: (params: {
    candidateRule: string;
    scope: TaskCategory | 'global';
    explicitTerms?: string[];
    targetLessonId?: string;
    badExample?: string;
    silentCandidateOnFail?: boolean;
  }) => Promise<void>;
  triggerCrossPostCheck: (articleId: string, force?: boolean) => Promise<void>;
  applyCrossPostPatchAction: (
    articleId: string,
    insightId: string,
    mode: 'both' | 'forward-only',
  ) => void;
  dismissCrossPostInsight: (articleId: string, insightId: string) => void;
  triggerPublishReview: (articleId: string, force?: boolean) => Promise<void>;
  triggerAiSlopReview: (articleId: string) => Promise<void>;
  applySlopSuggestion: (articleId: string, flagId: string) => void;
  dismissSlopFlagAsAllowed: (articleId: string, flagId: string) => void;
  rescanCurrentCycle: (triggerLabel?: string) => void;
  advanceNextCycle: (triggerLabel?: string, addDays?: number) => void;
  switchWorkspaceMode: (targetMode?: WorkspaceMode) => void;
  loadRepoBaselineLessons: (options?: { includeReminders?: boolean; silent?: boolean }) => number;
  resetArticleCacheOnly: () => void;
  resetAllSandbox: () => void;
  downloadArticlePatch: (articleId?: string) => void;
  downloadArticleMarkdown: (articleId?: string) => void;
  copyArticleMarkdown: (articleId?: string) => Promise<void>;
  openDraftPrModal: (articleId?: string) => void;
  submitArticleDraftPr: (
    articleId?: string,
    options?: { includeLessons?: boolean; prTitle?: string },
  ) => Promise<DraftPrResult | null>;
  refreshDraftPrStatus: (prNumber: number, articleId?: string) => Promise<void>;
  previewDraftPr: (articleId?: string) => void;
}

function splitNormalizedParagraphs(body: string): string[] {
  return body
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** 从文章的 manual-edit 修订与前驱基准对比提取近期手改段落，并排除当前用户 annotations 显式指定修改的片段 */
function extractProtectedManualQuotes(
  revs: readonly ArticleRevision[],
  baseRev: ArticleRevision | undefined,
  workingArticle: SiteArticle,
  annotations: readonly InlineAnnotation[],
): string[] {
  if (revs.length < 2) return [];
  const baseIdx = baseRev ? revs.findIndex((r) => r.id === baseRev.id) : revs.length - 1;
  const endIdx = baseIdx >= 0 ? baseIdx : revs.length - 1;

  const workingBodyNorm = workingArticle.body.replace(/\r\n/g, '\n');
  const workingDescNorm = workingArticle.frontmatter.description.replace(/\r\n/g, '\n').trim();
  const allowedQuotes = annotations
    .map((a) => a.quote.replace(/\r\n/g, '\n').trim())
    .filter(Boolean);

  const isAnnotatedForEdit = (quote: string): boolean =>
    allowedQuotes.some((aq) => quote.includes(aq) || aq.includes(quote));

  const collected: string[] = [];
  const seen = new Set<string>();

  for (let i = 1; i <= endIdx; i += 1) {
    const rev = revs[i];
    if (rev.source !== 'manual-edit') continue;
    const prevRev = revs[i - 1] ?? revs[0];
    if (!prevRev) continue;

    const prevParaSet = new Set(splitNormalizedParagraphs(prevRev.body));
    for (const para of splitNormalizedParagraphs(rev.body)) {
      if (para.length < 4 || prevParaSet.has(para)) continue;
      if (!workingBodyNorm.includes(para)) continue;
      if (isAnnotatedForEdit(para)) continue;
      if (!seen.has(para)) {
        seen.add(para);
        collected.push(para);
      }
    }

    const prevDesc = prevRev.frontmatter.description.replace(/\r\n/g, '\n').trim();
    const curDesc = rev.frontmatter.description.replace(/\r\n/g, '\n').trim();
    if (
      curDesc.length >= 4 &&
      curDesc !== prevDesc &&
      workingDescNorm === curDesc &&
      !isAnnotatedForEdit(curDesc) &&
      !seen.has(curDesc)
    ) {
      seen.add(curDesc);
      collected.push(curDesc);
    }
  }

  return collected.slice(-12);
}

export function createArticleActions(ctx: AppRuntimeContext): ArticleActions {
  const { getState, setState, render, showToast, awaitLlmProbe, bumpStateGeneration } = ctx;

  function collectShownDemoHackKeys(state: AppState): Set<string> {
    const keys = new Set<string>();
    for (const p of state.proposals) {
      const revs = state.revisionsByArticle[p.articleId] ?? [];
      if (p.hadSelfHeal || revs.some((r) => r.source === 'agent-blocked')) {
        keys.add(p.key);
      }
    }
    return keys;
  }

  function resolveArticleTargetAndBase(
    state: AppState,
    articleId?: string,
  ): {
    article: SiteArticle;
    baseRev: ArticleRevision;
    targetRev: ArticleRevision;
  } | null {
    const targetId = articleId ?? state.selectedArticleId;
    const article = state.articles.find((a) => a.id === targetId) ?? state.articles[0];
    if (!article) return null;
    const revs = getArticleRevisions(state, article.id);
    if (revs.length === 0) return null;
    const isSelected = article.id === state.selectedArticleId;
    const targetRev =
      (isSelected ? revs.find((r) => r.id === state.diffTargetRevId) : undefined) ??
      revs.at(-1) ??
      revs[0];
    const appliedId = state.appliedRevisionIdByArticle[article.id] ?? revs[0].id;
    let baseRev =
      (isSelected ? revs.find((r) => r.id === state.diffBaseRevId) : undefined) ??
      revs.find((r) => r.id === appliedId) ??
      revs[0];
    if (baseRev.id === targetRev.id && revs.length > 1) {
      const appliedRev = revs.find((r) => r.id === appliedId);
      if (appliedRev && appliedRev.id !== targetRev.id) {
        baseRev = appliedRev;
      } else if (revs[0].id !== targetRev.id) {
        baseRev = revs[0];
      }
    }
    return { article, baseRev, targetRev };
  }

  /** 打开指定文章的审阅/编辑工作区：有未采纳修订时默认看 Diff，无变更时默认进发布预览 */
  function openArticle(
    articleId: string,
    preferredTab?: 'diff' | 'edit' | 'preview' | 'slop' | 'crosspost',
  ): void {
    const state = getState();
    const art = state.articles.find((a) => a.id === articleId);
    const revs = getArticleRevisions(state, articleId);
    const appliedId = state.appliedRevisionIdByArticle[articleId] ?? revs[0]?.id ?? '';
    const latest = revs.at(-1);
    const prevOfLatest = revs.length >= 2 ? revs[revs.length - 2] : revs[0];
    const hasPendingDiff = Boolean(latest && latest.id !== appliedId);
    const resolvedTab = preferredTab ?? (hasPendingDiff ? 'diff' : 'preview');

    state.activeView = 'article';
    state.selectedArticleId = articleId;
    state.articleTab = resolvedTab;
    state.marginMode = 'review';
    state.suggestRememberLesson = undefined;

    if (latest && latest.id !== appliedId) {
      state.diffBaseRevId = appliedId;
      state.diffTargetRevId = latest.id;
    } else {
      state.diffBaseRevId = prevOfLatest?.id ?? appliedId;
      state.diffTargetRevId = latest?.id ?? appliedId;
    }
    state.editorDraftText = latest?.markdown ?? '';
    state.editorDirty = false;
    render();

    // 待发布草稿首次打开时自动异步生成一次「发布前复核」（已生成过的直接复用缓存，不重复调用）
    if (art?.location === 'inbox' && !state.publishReviewsByArticle[articleId]) {
      void triggerPublishReview(articleId, false);
    }
    if (resolvedTab === 'crosspost' && !state.crossPostReportsByArticle[articleId]) {
      void triggerCrossPostCheck(articleId, false);
    }
  }

  /** 接收真实上传或粘贴的 .md 文件，归入「待发布草稿」并运行发布前复核 */
  function ingestUploadedMarkdown(
    rawText: string,
    fileName?: string,
    options?: { stayInCurrentView?: boolean },
  ): SiteArticle {
    const state = getState();
    const newArticle = parseCustomMarkdown(rawText, fileName);
    newArticle.userModified = true;

    state.articles = [...state.articles.filter((a) => a.id !== newArticle.id), newArticle];
    delete state.publishReviewsByArticle[newArticle.id];
    delete state.crossPostReportsByArticle[newArticle.id];

    const v0 = createOriginalRevision(newArticle, state.cycle);
    v0.label = fileName ? `上传原稿 (${fileName})` : '新增草稿原稿';
    state.revisionsByArticle[newArticle.id] = [v0];
    state.appliedRevisionIdByArticle[newArticle.id] = v0.id;

    // 始终传入完整全站 articles 供站内链接与双链索引核验，通过 targetArticleIds 精准限定仅扫描新导入草稿
    const scan = runInspectionCycle({
      cycle: state.cycle,
      currentDay: state.currentDay,
      articles: state.articles,
      targetArticleIds: new Set([newArticle.id]),
      guardrails: state.guardrails,
      lessons: state.lessons,
      memoryLog: [],
    });

    state.proposals = [
      ...state.proposals.filter((p) => p.articleId !== newArticle.id),
      ...scan.proposals,
    ];
    state.traces.push(
      makeTrace(
        state.cycle,
        'info',
        'SCAN',
        `事件触发：收到新上传草稿「${fileName ?? newArticle.frontmatter.title}」，自动完成发布前规范与内容完整性复核。`,
      ),
      ...scan.traces,
    );

    const revs = state.revisionsByArticle[newArticle.id];
    for (const p of scan.proposals) {
      for (const att of p.attempts) {
        appendAttemptAsRevision(revs, newArticle.id, att, state.cycle, false);
      }
    }

    const latestTl = state.timeline[0];
    if (latestTl) {
      latestTl.highlights.unshift(
        `新增草稿：上传「${fileName ?? newArticle.frontmatter.title}」，已触发发布前复核并生成修订 Diff`,
      );
    }

    state.pasteModalOpen = false;
    if (options?.stayInCurrentView) {
      state.paDrawerOpen = true;
      state.drawerTab = 'artifact';
      state.artifactArticleId = newArticle.id;
      render();
      showToast(`已在收件箱创建草稿《${newArticle.frontmatter.title}》，右侧抽屉已展开原地预览。`);
    } else {
      openArticle(newArticle.id, 'diff');
      showToast(`已导入《${newArticle.frontmatter.title}》，正在生成发布前复核意见。`);
    }
    return newArticle;
  }

  /** 保存全宽 Markdown 编辑器的修改为新版本，并自动切换到 Git Diff 视图展示变化 */
  function commitEditorDraftToRevision(): void {
    const state = getState();
    const article = state.articles.find((a) => a.id === state.selectedArticleId);
    if (!article) return;

    const editorEl = document.getElementById('sg-md-editor') as HTMLTextAreaElement | null;
    const raw = editorEl ? editorEl.value : state.editorDraftText;
    const revs = getArticleRevisions(state, article.id);
    const prevRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1);

    if (prevRev && raw.trim() === prevRev.markdown.trim()) {
      state.articleTab = 'diff';
      render();
      showToast('内容暂无变化，已切回 Git Diff 视图。');
      return;
    }

    const parsed = parseMarkdownDocument(raw, article.frontmatter);
    const prop = getPrimaryProposal(state, article.id);
    const checkCategory: TaskCategory = prop?.category ?? 'voice-polish';
    const verified = verifyProposalWithGuardrails({
      original: article,
      proposedFrontmatter: parsed.frontmatter,
      proposedBody: parsed.body,
      allArticles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
      category: checkCategory,
    });

    const num = revs.length;
    const normalizedMd = serializeArticleMarkdown(parsed.frontmatter, parsed.body);
    const newRev: ArticleRevision = {
      id: `${article.id}-v${num}`,
      versionNumber: num,
      label: '主编手动微调',
      source: 'manual-edit',
      summary: '在全宽 Markdown 编辑器中手动微调',
      cycle: state.cycle,
      timestamp: nowStamp(),
      markdown: normalizedMd,
      frontmatter: parsed.frontmatter,
      body: parsed.body,
      guardrailPassed: verified.passed,
      violations: verified.violations,
      checks: verified.checks,
      injectedLessonIds: [],
    };
    revs.push(newRev);
    article.userModified = true;

    // 检测主编是否顺手删掉了上一版里的 AI 腔，如是则温和询问是否记入长期偏好
    if (prevRev) {
      const oldCliches = findBannedTerms(
        prevRev.frontmatter.description,
        state.guardrails,
        state.lessons,
      );
      const newCliches = findBannedTerms(
        parsed.frontmatter.description,
        state.guardrails,
        state.lessons,
      );
      const removedTerms = oldCliches.filter((t) => !newCliches.includes(t));
      if (removedTerms.length > 0 && state.lessons.length === 0) {
        state.suggestRememberLesson = {
          articleId: article.id,
          removedTerms,
          oldSummary: prevRev.frontmatter.description,
          newSummary: parsed.frontmatter.description,
        };
      }
    }

    state.diffBaseRevId = prevRev?.id ?? revs[0].id;
    state.diffTargetRevId = newRev.id;
    state.editorDraftText = normalizedMd;
    state.editorDirty = false;
    state.articleTab = 'diff';
    state.traces.push(
      makeTrace(
        state.cycle,
        verified.passed ? 'pass' : 'block',
        'HUMAN',
        `主编在 Markdown 编辑器保存微调为 v${num}（护栏：${verified.passed ? '通过' : '发现违规项'}），已自动切至 Git Diff。`,
      ),
    );
    render();
    showToast(`已生成 v${num}（主编手动微调）并自动切换为 Git Diff 对照！`);
  }

  /** 将指定版本正式应用为文章当前线上版本（支持多次采纳、也支持任意历史版本恢复） */
  function applyRevisionToArticle(articleId: string, rev: ArticleRevision): void {
    const state = getState();
    const art = state.articles.find((a) => a.id === articleId);
    if (!art) return;

    const wasInbox = art.location === 'inbox';
    art.frontmatter = { ...rev.frontmatter, tags: [...rev.frontmatter.tags] };
    art.body = rev.body;
    art.userModified = true;
    if (wasInbox) {
      art.location = 'published';
      art.filePath = `content/posts/${art.slug}.md`;
      art.frontmatter.draft = false;
    }

    state.appliedRevisionIdByArticle[articleId] = rev.id;

    // 同步当前文章关联提案状态（但文章永远可以继续修改、不被锁死）
    const prop = getPrimaryProposal(state, articleId);
    if (prop && prop.status === 'pending') {
      prop.status = 'approved';
      state.memoryLog.push({
        id: `mem-${Date.now()}-${state.memoryLog.length + 1}`,
        proposalKey: prop.key,
        articleId: art.id,
        title: prop.title,
        decision: 'approved',
        reason: `采纳「${formatRevisionTitle(rev)}」`,
        recordedCycle: state.cycle,
        recordedDay: state.currentDay,
        wordCountAtDecision: countVisibleChars(art.body),
      });
    }

    const latestTl = state.timeline[0];
    if (latestTl) {
      latestTl.healthAfter = scanSiteHealth(state.articles, state.guardrails, state.lessons).score;
    }

    state.traces.push(
      makeTrace(
        state.cycle,
        'pass',
        'HUMAN',
        wasInbox
          ? `[发布上线] 《${art.frontmatter.title}》（${formatRevisionShort(rev)}）已归入「已上线文章」。`
          : `[采纳版本] 《${art.frontmatter.title}》已更新为「${formatRevisionTitle(rev)}」。`,
      ),
    );

    state.editorDraftText = rev.markdown;
    state.editorDirty = false;
    state.marginMode = 'review';
    render();
    showToast(
      wasInbox
        ? `已将《${art.frontmatter.title}》发布至左侧「已上线文章」列表。`
        : `已应用「${formatRevisionTitle(rev)}」为当前线上版本（仍可随时继续修改或回滚）。`,
    );
  }

  /** 支持无限次多轮向 Agent 提出新修改要求（支持批量行内定位批注 + 底部指令 + 原地不跳页模式） */
  async function runAgentIteration(
    articleId: string,
    feedback: string,
    rememberLesson: boolean,
    annotations: InlineAnnotation[] = [],
    options?: { stayInCurrentView?: boolean },
  ): Promise<void> {
    const state = getState();
    const art = state.articles.find((a) => a.id === articleId);
    if (!art) return;

    let prop = getPrimaryProposal(state, articleId);
    const revs = getArticleRevisions(state, articleId);
    const baseRev =
      (articleId === state.selectedArticleId
        ? revs.find((r) => r.id === state.diffTargetRevId)
        : undefined) ?? revs.at(-1);

    const combinedText = [
      ...annotations.map((a) => `针对「${a.quote.slice(0, 40)}」：${a.comment}`),
      feedback.trim(),
    ]
      .filter(Boolean)
      .join('；');

    if (rememberLesson && combinedText) {
      const terms = [
        ...new Set([
          ...extractTermsFromFeedback(combinedText),
          ...extractCandidateTermsFromRule(combinedText),
        ]),
      ];
      const ruleScope = prop?.category === 'voice-polish' ? 'voice-polish' : 'global';
      void triggerRuleRegression({
        candidateRule: combinedText,
        scope: ruleScope,
        explicitTerms: terms,
        badExample: baseRev?.frontmatter.description || undefined,
        silentCandidateOnFail: true,
      });
    }

    if (!prop) {
      prop = {
        id: `prop-c${state.cycle}-iter-${Date.now()}`,
        key: `iter:${art.id}`,
        cycle: state.cycle,
        articleId: art.id,
        category: art.location === 'inbox' ? 'inbox-promotion' : 'voice-polish',
        priority: 'P1',
        autonomy: 'approval',
        title: `多轮修订《${art.frontmatter.title}》`,
        evidence: combinedText
          ? `按主编标注修订：${combinedText.slice(0, 68)}`
          : '按主编最新意图继续打磨内容质量',
        whyNow: '按主编最新行内批注与指令精准定向修改，依然受全部确定性护栏约束。',
        status: 'pending',
        attempts: [],
        activeAttemptIndex: 0,
        hadSelfHeal: false,
      };
      state.proposals.push(prop);
    } else if (prop.status !== 'pending') {
      prop.status = 'pending';
    }

    state.busyRedo = true;
    render();

    const workingArticle: SiteArticle = baseRev
      ? {
          ...art,
          frontmatter: { ...baseRev.frontmatter, tags: [...baseRev.frontmatter.tags] },
          body: baseRev.body,
        }
      : art;

    const protectedManualQuotes = extractProtectedManualQuotes(
      revs,
      baseRev,
      workingArticle,
      annotations,
    );

    const res = await redoProposalWithFeedback({
      proposal: prop,
      article: workingArticle,
      allArticles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
      maxRetries: state.goal.maxRetries,
      userFeedback: combinedText,
      annotations,
      protectedManualQuotes,
      llmConfig: state.llmConfig,
      cycle: state.cycle,
    });

    state.busyRedo = false;
    state.marginMode = 'review';
    if (res.resolvedModel) {
      if (state.llmConfig.mode === 'auto') {
        state.llmConfig.serverModel = res.resolvedModel;
      }
    }
    state.annotations = state.annotations.filter((a) => a.articleId !== articleId);
    state.composerText = '';

    prop.attempts.push(...res.newAttempts);
    prop.activeAttemptIndex = prop.attempts.length - 1;
    state.traces.push(...res.traces);

    if (res.circuitBroken) {
      prop.status = 'circuit-broken';
      prop.circuitBreakReason = res.circuitBreakReason;
    } else {
      prop.circuitBreakReason = undefined;
    }

    let lastCreatedRev: ArticleRevision | undefined;
    for (const att of res.newAttempts) {
      lastCreatedRev = appendAttemptAsRevision(revs, art.id, att, state.cycle, true);
      for (const lid of att.injectedLessonIds) {
        const found = state.lessons.find((l) => l.id === lid);
        if (found) {
          found.hitCount += 1;
          if (att.guardrailPassed && att.proposedFrontmatter.description) {
            found.goodExample = att.proposedFrontmatter.description;
          }
        }
      }
    }

    if (lastCreatedRev) {
      if (options?.stayInCurrentView) {
        state.paDrawerOpen = true;
        state.drawerTab = 'artifact';
        state.artifactArticleId = art.id;
      } else {
        state.diffBaseRevId = baseRev?.id ?? revs[0].id;
        state.diffTargetRevId = lastCreatedRev.id;
        state.editorDraftText = lastCreatedRev.markdown;
        state.editorDirty = false;
        state.articleTab = 'diff';
      }
    }

    render();
    if (res.circuitBroken) {
      showToast('护栏已触发熔断停机，请查看诊断并选择人工接管。');
    } else if (res.fallbackNotice) {
      showToast(res.fallbackNotice);
    } else if (options?.stayInCurrentView) {
      showToast(
        `已为《${art.frontmatter.title}》生成 v${lastCreatedRev?.versionNumber ?? ''}，右侧抽屉已原地展开 Diff。`,
      );
    } else {
      const annNote = annotations.length > 0 ? `按 ${annotations.length} 处行内批注` : '';
      showToast(
        rememberLesson
          ? `${annNote}已记住偏好并生成 v${lastCreatedRev?.versionNumber ?? ''}！`
          : `${annNote}已生成新版本 v${lastCreatedRev?.versionNumber ?? ''}，已在 Git Diff 中展示变化。`,
      );
    }
  }

  /**
   * 写时黄金回归门禁（代码预筛 + Agent 在全站真实旧文上亲自试跑回测）：
   * - 0 误伤且无冲突：直接固化写入/升格 LESSONS.md；
   * - 存在误伤或冲突：拦截硬固化，亮出被误伤的真旧文原句与收窄建议，由作者决定采纳收窄版或降为待观察。
   */
  async function triggerRuleRegression(params: {
    candidateRule: string;
    scope: TaskCategory | 'global';
    explicitTerms?: string[];
    targetLessonId?: string;
    badExample?: string;
    silentCandidateOnFail?: boolean;
  }): Promise<void> {
    const state = getState();
    const cleanRule = params.candidateRule.trim();
    if (!cleanRule || state.busyRuleRegression) return;

    state.busyRuleRegression = true;
    state.pendingRuleCheck = null;
    render();

    await awaitLlmProbe();

    const existing = params.targetLessonId
      ? state.lessons.filter((l) => l.id !== params.targetLessonId)
      : state.lessons;

    const report = await runRuleGoldenRegression({
      candidateRule: cleanRule,
      scope: params.scope,
      explicitTerms: params.explicitTerms,
      existingLessons: existing,
      publishedArticles: state.articles,
      llmConfig: state.llmConfig,
    });

    state.busyRuleRegression = false;

    if (report.verdict === 'pass') {
      const terms = [
        ...new Set([
          ...(params.explicitTerms ?? []),
          ...extractCandidateTermsFromRule(cleanRule),
        ]),
      ];
      const regNote = `${report.goldenSampleCount} 篇真旧文回归 · 0 误伤（${report.usedLiveLlm ? report.modelName : '本地回归'}）`;
      if (params.targetLessonId) {
        const found = state.lessons.find((l) => l.id === params.targetLessonId);
        if (found) {
          found.status = 'confirmed';
          found.regressionNote = regNote;
        }
        state.traces.push(
          makeTrace(
            state.cycle,
            'pass',
            'GUARDRAIL',
            `[黄金回归通过] ${params.targetLessonId} 经 Agent 试跑 0 误伤，已升格为已固化规则。`,
          ),
        );
        render();
        showToast(
          `${params.targetLessonId} 通过 ${report.goldenSampleCount} 篇真旧文回归校验，已升格生效。`,
        );
        return;
      }

      const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
      state.lessons.push({
        id: nextId,
        scope: params.scope,
        status: 'confirmed',
        rule: cleanRule,
        bannedTerms: terms.length > 0 ? terms : undefined,
        badExample: params.badExample,
        regressionNote: regNote,
        addedCycle: state.cycle,
        hitCount: 0,
      });
      state.newLessonInput = '';
      state.traces.push(
        makeTrace(
          state.cycle,
          'pass',
          'GUARDRAIL',
          `[黄金回归通过] 新规则 [${nextId}] 经 Agent 试跑 ${report.goldenSampleCount} 篇真旧文 0 误伤，已写入 LESSONS.md。`,
        ),
      );
      render();
      showToast(`已通过 ${report.goldenSampleCount} 篇旧文回归测试并写入 ${nextId}。`);
      return;
    }

    state.pendingRuleCheck = {
      report,
      targetLessonId: params.targetLessonId,
      badExample: params.badExample,
    };

    if (params.silentCandidateOnFail && !params.targetLessonId) {
      const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
      state.lessons.push({
        id: nextId,
        scope: params.scope,
        status: 'candidate',
        rule: cleanRule,
        badExample: params.badExample,
        regressionNote: `回归检出 ${report.falsePositiveHits.length} 处旧文误伤风险 · 暂存待观察`,
        addedCycle: state.cycle,
        hitCount: 0,
      });
      state.pendingRuleCheck.targetLessonId = nextId;
      state.traces.push(
        makeTrace(
          state.cycle,
          'warn',
          'GUARDRAIL',
          `[黄金回归拦截] 偏好 [${nextId}] 经 Agent 试跑可能误伤旧文，已降为「待观察」，待收窄后再升格。`,
        ),
      );
      render();
      showToast(
        '该偏好回归检出旧文误伤风险，已暂存为「待观察」，可在「演进与规则 → 长期品味」查看收窄建议。',
      );
      return;
    }

    state.traces.push(
      makeTrace(
        state.cycle,
        'block',
        'GUARDRAIL',
        `[黄金回归拦截] 候选规则「${cleanRule.slice(0, 26)}」经 Agent 试跑判定 ${report.verdict}（检出 ${report.falsePositiveHits.length} 处旧文误伤），已阻止直接固化。`,
      ),
    );
    render();
    showToast(
      `黄金回归已拦截：检出 ${report.falsePositiveHits.length} 处旧文误伤风险，请查看下方收窄建议。`,
    );
  }

  /**
   * 跨文章观点演进与双向关联对照（缓存复用，支持手动重跑）
   */
  async function triggerCrossPostCheck(articleId: string, force = false): Promise<void> {
    const state = getState();
    const art = state.articles.find((a) => a.id === articleId);
    if (!art) return;
    if (!force && state.crossPostReportsByArticle[articleId]) return;
    if (state.busyCrossPostArticleId === articleId) return;

    state.busyCrossPostArticleId = articleId;
    render();

    await awaitLlmProbe();

    const revs = getArticleRevisions(state, articleId);
    const targetRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1) ?? revs[0];
    const working: SiteArticle = targetRev
      ? {
          ...art,
          frontmatter: { ...targetRev.frontmatter, tags: [...targetRev.frontmatter.tags] },
          body: targetRev.body,
        }
      : art;

    const report = await runCrossPostCheck({
      article: working,
      revisionId: targetRev?.id ?? 'v0',
      allArticles: state.articles,
      memoryLog: state.memoryLog,
      llmConfig: state.llmConfig,
    });

    state.crossPostReportsByArticle[articleId] = report;
    if (state.busyCrossPostArticleId === articleId) {
      state.busyCrossPostArticleId = null;
    }
    state.traces.push(
      makeTrace(
        state.cycle,
        report.insights.length > 0 ? 'info' : 'pass',
        'CRITIC',
        `[跨篇对照] 《${art.frontmatter.title}》对照 ${report.checkedPastTitles.slice(0, 2).join('、') || '全站旧文'}：识别 ${report.insights.length} 处演进/关联线索${report.hallucinatedDropCount > 0 ? `（代码过滤 ${report.hallucinatedDropCount} 条幻觉）` : ''}。`,
      ),
    );
    render();
    if (force) {
      showToast(`跨篇对照已更新：发现 ${report.insights.length} 处线索。`);
    }
  }

  /** 执行跨篇双向联动补丁（或仅改本文），双方版本均过确定性护栏校验 */
  function applyCrossPostPatchAction(
    articleId: string,
    insightId: string,
    mode: 'both' | 'forward-only',
  ): void {
    const state = getState();
    const report = state.crossPostReportsByArticle[articleId];
    const insight = report?.insights.find((i) => i.id === insightId);
    const draftArt = state.articles.find((a) => a.id === articleId);
    const pastArt = insight ? state.articles.find((a) => a.id === insight.pastArticleId) : undefined;
    if (!insight || !draftArt || !pastArt) return;

    const draftRevs = getArticleRevisions(state, draftArt.id);
    const baseDraftRev =
      draftRevs.find((r) => r.id === state.diffTargetRevId) ?? draftRevs.at(-1) ?? draftRevs[0];
    const workingDraft: SiteArticle = baseDraftRev
      ? {
          ...draftArt,
          frontmatter: { ...baseDraftRev.frontmatter, tags: [...baseDraftRev.frontmatter.tags] },
          body: baseDraftRev.body,
        }
      : draftArt;

    const pastRevs = getArticleRevisions(state, pastArt.id);
    const latestPastRev = pastRevs.at(-1) ?? pastRevs[0];
    const workingPast: SiteArticle = latestPastRev
      ? {
          ...pastArt,
          frontmatter: { ...latestPastRev.frontmatter, tags: [...latestPastRev.frontmatter.tags] },
          body: latestPastRev.body,
        }
      : pastArt;

    const patched = buildCrossPostLinkPatches({
      draftArticle: workingDraft,
      pastArticle: workingPast,
      insight,
      mode,
      allArticles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
    });

    const dNum = draftRevs.length;
    const draftPassed = patched.draftResult.passed;
    const newDraftRev: ArticleRevision = {
      id: `${draftArt.id}-v${dNum}`,
      versionNumber: dNum,
      label: draftPassed
        ? mode === 'both'
          ? '双向呼应补丁'
          : '跨篇呼应补丁'
        : '护栏拦截版',
      source: draftPassed ? 'agent-rewrite' : 'agent-blocked',
      summary: draftPassed
        ? `补充与《${pastArt.frontmatter.title}》的跨篇呼应链接`
        : `跨篇呼应补丁未通过确定性护栏校验`,
      cycle: state.cycle,
      timestamp: nowStamp(),
      markdown: serializeArticleMarkdown(patched.draftResult.frontmatter, patched.draftResult.body),
      frontmatter: patched.draftResult.frontmatter,
      body: patched.draftResult.body,
      guardrailPassed: draftPassed,
      violations: patched.draftResult.violations,
      checks: patched.draftResult.checks,
      injectedLessonIds: [],
    };
    draftRevs.push(newDraftRev);
    state.diffBaseRevId = baseDraftRev?.id ?? draftRevs[0].id;
    state.diffTargetRevId = newDraftRev.id;
    state.editorDraftText = newDraftRev.markdown;
    state.editorDirty = false;

    if (mode === 'both' && patched.pastResult) {
      const pNum = pastRevs.length;
      const pastPassed = patched.pastResult.passed;
      const newPastRev: ArticleRevision = {
        id: `${pastArt.id}-v${pNum}`,
        versionNumber: pNum,
        label: pastPassed ? '反向延伸呼应' : '护栏拦截版',
        source: pastPassed ? 'agent-rewrite' : 'agent-blocked',
        summary: pastPassed
          ? `补充指向《${draftArt.frontmatter.title}》的反向延伸注记（保留原发布日与锚点）`
          : `反向延伸呼应补丁未通过确定性护栏校验`,
        cycle: state.cycle,
        timestamp: nowStamp(),
        markdown: serializeArticleMarkdown(patched.pastResult.frontmatter, patched.pastResult.body),
        frontmatter: patched.pastResult.frontmatter,
        body: patched.pastResult.body,
        guardrailPassed: pastPassed,
        violations: patched.pastResult.violations,
        checks: patched.pastResult.checks,
        injectedLessonIds: [],
      };
      pastRevs.push(newPastRev);

      if (!draftPassed || !pastPassed) {
        const blockReasons = [
          ...patched.draftResult.violations.map((v) => v.message),
          ...patched.pastResult.violations.map((v) => v.message),
        ];
        state.articleTab = 'diff';
        state.traces.push(
          makeTrace(
            state.cycle,
            'block',
            'GUARDRAIL',
            `[跨篇补丁拦截] 《${draftArt.frontmatter.title}》↔《${pastArt.frontmatter.title}》未通过确定性护栏，未标记为已应用：${blockReasons.slice(0, 2).join('；') || '校验未通过'}`,
          ),
        );
        render();
        showToast(
          `跨篇双向补丁已被护栏拦截，未标记为已应用：${blockReasons[0] ?? '请切至 Git Diff 查看拦截明细。'}`,
        );
        return;
      }

      insight.status = 'applied-both';
      state.traces.push(
        makeTrace(
          state.cycle,
          'pass',
          'HUMAN',
          `[双向联动补丁] 已为《${draftArt.frontmatter.title}》生成 v${dNum}，并同步为旧文《${pastArt.frontmatter.title}》生成 v${pNum}（已保原 date 与锚点）。`,
        ),
      );
      render();
      showToast(`已生成双向补丁：本文 v${dNum} + 旧文《${pastArt.frontmatter.title}》v${pNum}。`);
      return;
    }

    if (!draftPassed) {
      const blockReasons = patched.draftResult.violations.map((v) => v.message);
      state.articleTab = 'diff';
      state.traces.push(
        makeTrace(
          state.cycle,
          'block',
          'GUARDRAIL',
          `[跨篇补丁拦截] 《${draftArt.frontmatter.title}》呼应补丁未通过确定性护栏，未标记为已应用：${blockReasons.slice(0, 2).join('；') || '校验未通过'}`,
        ),
      );
      render();
      showToast(
        `跨篇呼应补丁已被护栏拦截，未标记为已应用：${blockReasons[0] ?? '请查看 Git Diff 拦截明细。'}`,
      );
      return;
    }

    insight.status = 'applied-forward';
    state.articleTab = 'diff';
    state.traces.push(
      makeTrace(
        state.cycle,
        'pass',
        'HUMAN',
        `[跨篇呼应] 已在《${draftArt.frontmatter.title}》中补充对《${pastArt.frontmatter.title}》的锚点呼应（v${dNum}）。`,
      ),
    );
    render();
    showToast(`已在本文生成呼应补丁 v${dNum}，可在 Git Diff 核对。`);
  }

  /** 将某条跨篇线索标为「已知差异」，写入 MEMORY_LOG.json 避免重复提醒 */
  function dismissCrossPostInsight(articleId: string, insightId: string): void {
    const state = getState();
    const report = state.crossPostReportsByArticle[articleId];
    const insight = report?.insights.find((i) => i.id === insightId);
    const art = state.articles.find((a) => a.id === articleId);
    if (!insight || !art) return;
    insight.status = 'dismissed';
    state.memoryLog.push({
      id: `mem-${Date.now()}-${state.memoryLog.length + 1}`,
      proposalKey: `crosspost-pair:${articleId}:${insight.pastArticleId}`,
      articleId,
      title: `跨篇差异：《${art.frontmatter.title}》↔《${insight.pastTitle}》`,
      decision: 'dismissed',
      reason: '作者确认属于刻意保留的视角差异或已知演进，不再提醒',
      recheckCondition: { never: true, label: '已确认差异，不再提醒' },
      recordedCycle: state.cycle,
      recordedDay: state.currentDay,
      wordCountAtDecision: countVisibleChars(art.body),
    });
    state.traces.push(
      makeTrace(
        state.cycle,
        'info',
        'HUMAN',
        `[已知差异] 已记录《${art.frontmatter.title}》与《${insight.pastTitle}》的差异并静默免打扰。`,
      ),
    );
    render();
    showToast('已标记为已知差异，后续不再重复提醒。');
  }

  /** 运行两阶段「发布前复核」 */
  async function triggerPublishReview(articleId: string, force = false): Promise<void> {
    const state = getState();
    const art = state.articles.find((a) => a.id === articleId);
    if (!art) return;
    if (!force && state.publishReviewsByArticle[articleId]) return;
    if (state.busyPublishReviewArticleId === articleId) return;

    state.busyPublishReviewArticleId = articleId;
    render();

    await awaitLlmProbe();

    const revs = getArticleRevisions(state, articleId);
    const targetRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1) ?? revs[0];
    const hasAutoFixPatch = revs.some((r) => r.source === 'agent-proposal' && r.guardrailPassed);
    const reviewTarget: SiteArticle =
      force && targetRev
        ? {
            ...art,
            frontmatter: { ...targetRev.frontmatter, tags: [...targetRev.frontmatter.tags] },
            body: targetRev.body,
          }
        : art;

    const report = await runPublishReview({
      article: reviewTarget,
      revisionId: targetRev?.id ?? 'v0',
      allArticles: state.articles,
      guardrails: state.guardrails,
      llmConfig: state.llmConfig,
      hasAutoFixPatch,
    });

    state.publishReviewsByArticle[articleId] = report;
    if (state.busyPublishReviewArticleId === articleId) {
      state.busyPublishReviewArticleId = null;
    }
    state.traces.push(
      makeTrace(
        state.cycle,
        report.readiness === 'ready' ? 'pass' : 'info',
        'CRITIC',
        `[发布前复核] 《${art.frontmatter.title}》（${report.modelName}）：${report.headline}`,
      ),
    );
    render();
    if (force) {
      showToast('已更新发布前复核意见。');
    }
  }

  /** 运行上下文隔离的独立「AI 痕迹检测」（只标出原句与理由，绝不越权自动改动正文） */
  async function triggerAiSlopReview(articleId: string): Promise<void> {
    const state = getState();
    const art = state.articles.find((a) => a.id === articleId);
    if (!art || state.busySlopReview) return;
    const revs = getArticleRevisions(state, articleId);
    const targetRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1) ?? revs[0];
    const working: SiteArticle = targetRev
      ? {
          ...art,
          frontmatter: { ...targetRev.frontmatter, tags: [...targetRev.frontmatter.tags] },
          body: targetRev.body,
        }
      : art;

    state.busySlopReview = true;
    render();

    await awaitLlmProbe();

    const report = await runAiSlopReview({
      article: working,
      revisionId: targetRev?.id ?? 'v0',
      allArticles: state.articles,
      lessons: state.lessons,
      llmConfig: state.llmConfig,
    });

    state.busySlopReview = false;
    state.slopReportsByArticle[articleId] = report;
    state.traces.push(
      makeTrace(
        state.cycle,
        report.flags.length > 0 ? 'warn' : 'pass',
        'CRITIC',
        `[AI 痕迹检测] 《${art.frontmatter.title}》对照 ${report.referencePosts.slice(0, 2).join('、') || '历史旧文'}：标出 ${report.flags.length} 处提醒${report.hallucinatedDropCount > 0 ? `（代码反查过滤 ${report.hallucinatedDropCount} 条幻觉引用）` : ''}，未改动正文。`,
      ),
    );
    render();
    showToast(
      report.flags.length === 0
        ? 'AI 痕迹检测完成：未检出明显的模板化或生硬润色表达。'
        : `检测标出 ${report.flags.length} 处疑似模板化表达，请决定手改、套用参考或忽略。`,
    );
  }

  /** 按用户选择将某条检测提醒的可选参考以局部补丁安全应用，并走确定性护栏生成新版本 */
  function applySlopSuggestion(articleId: string, flagId: string): void {
    const state = getState();
    const art = state.articles.find((a) => a.id === articleId);
    const report = state.slopReportsByArticle[articleId];
    const flag = report?.flags.find((f) => f.id === flagId);
    if (!art || !flag || !flag.suggestion) return;

    const revs = getArticleRevisions(state, articleId);
    const baseRev = revs.find((r) => r.id === state.diffTargetRevId) ?? revs.at(-1) ?? revs[0];
    const nextFm = { ...baseRev.frontmatter, tags: [...baseRev.frontmatter.tags] };
    let nextBody = baseRev.body;
    let applied = false;

    if (nextFm.description.includes(flag.quote)) {
      nextFm.description = nextFm.description.replace(flag.quote, flag.suggestion);
      applied = true;
    } else if (nextBody.includes(flag.quote)) {
      const res = applyStructuredPatch(nextBody, [
        { find: flag.quote, replace: flag.suggestion, reason: `采纳表达检视参考（${flag.tag}）` },
      ]);
      if (res.ok) {
        nextBody = res.body;
        applied = true;
      }
    }

    if (!applied) {
      showToast('该句已在最新版本中发生变化，可切至「编辑原文」手动微调。');
      return;
    }

    const verified = verifyProposalWithGuardrails({
      original: art,
      proposedFrontmatter: nextFm,
      proposedBody: nextBody,
      allArticles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
      category: art.location === 'inbox' ? 'inbox-promotion' : 'voice-polish',
    });

    const num = revs.length;
    const newRev: ArticleRevision = {
      id: `${art.id}-v${num}`,
      versionNumber: num,
      label: '采纳表达参考',
      source: 'manual-edit',
      summary: `针对「${flag.tag}」提醒采纳克制参考表述`,
      cycle: state.cycle,
      timestamp: nowStamp(),
      markdown: serializeArticleMarkdown(nextFm, nextBody),
      frontmatter: nextFm,
      body: nextBody,
      guardrailPassed: verified.passed,
      violations: verified.violations,
      checks: verified.checks,
      injectedLessonIds: [],
    };
    revs.push(newRev);
    art.userModified = true;
    flag.status = 'applied';
    state.diffBaseRevId = baseRev.id;
    state.diffTargetRevId = newRev.id;
    state.editorDraftText = newRev.markdown;
    state.editorDirty = false;
    state.articleTab = 'diff';
    state.traces.push(
      makeTrace(state.cycle, 'pass', 'HUMAN', `作者采纳表达提醒参考，生成 v${num} 并切至 Diff。`),
    );
    render();
    showToast(`已局部替换并生成 v${num}，可在 Git Diff 中核对。`);
  }

  /** 将某条检测提醒标为“不算问题”，写入 LESSONS.md 豁免列表防下次误报 */
  function dismissSlopFlagAsAllowed(articleId: string, flagId: string): void {
    const state = getState();
    const report = state.slopReportsByArticle[articleId];
    const flag = report?.flags.find((f) => f.id === flagId);
    if (!flag) return;
    flag.status = 'dismissed';
    const nextId = `L-${String(state.lessons.length + 1).padStart(2, '0')}`;
    state.lessons.push({
      id: nextId,
      scope: 'global',
      status: 'confirmed',
      rule: `审校误报豁免：允许保留「${flag.quote.slice(0, 26)}」这类表达，不再误报为「${flag.tag}」。`,
      allowedPattern: flag.quote.slice(0, 48),
      addedCycle: state.cycle,
      hitCount: 0,
    });
    state.traces.push(
      makeTrace(
        state.cycle,
        'info',
        'HUMAN',
        `[误报校准] 已将「${flag.quote.slice(0, 20)}…」记入 LESSONS.md [${nextId}] 豁免列表。`,
      ),
    );
    render();
    showToast(`已标记不算问题并写入 ${nextId}，后续审校不再重复报警。`);
  }

  /** 按当前目标策略、护栏与最新文章状态立即重新巡检（不推进周数、不重复累加拦截） */
  function rescanCurrentCycle(triggerLabel = '手动触发 · 重新扫描全站'): void {
    const state = getState();
    const shownKeys = collectShownDemoHackKeys(state);
    const res = runInspectionCycle({
      cycle: state.cycle,
      currentDay: state.currentDay,
      articles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
      memoryLog: state.memoryLog,
      goal: state.goal,
      skipDemoHackKeys: shownKeys,
    });

    for (const prop of res.proposals) {
      const revs = state.revisionsByArticle[prop.articleId];
      if (!revs) continue;
      if (shownKeys.has(prop.key)) {
        prop.hadSelfHeal = true;
      }
      for (const att of prop.attempts) {
        appendAttemptIfChanged(revs, prop.articleId, att, state.cycle);
      }
    }

    state.proposals = res.proposals;
    state.lastPatrolAt = new Date().toISOString();
    state.traces.push(makeTrace(state.cycle, 'info', 'SCAN', triggerLabel), ...res.traces);
    const latestTl = state.timeline[0];
    if (latestTl) {
      latestTl.healthAfter = scanSiteHealth(state.articles, state.guardrails, state.lessons).score;
      latestTl.discoveredCount = res.proposals.filter((p) => p.status === 'pending').length;
    }

    render();
    const pendingCount = res.proposals.filter((p) => p.status === 'pending').length;
    showToast(`重新巡检完成：当前 ${pendingCount} 项待决。`);
  }

  /** 跨周演示：模拟推进 +7 天（用于检验暂缓冷却跳过与条件唤醒；无变更时静默跳过） */
  function advanceNextCycle(triggerLabel = '模拟定时巡检 · 推进 +7 天', addDays = 7): void {
    const state = getState();
    const healthBefore = scanSiteHealth(state.articles, state.guardrails, state.lessons).score;
    const prevSignature = state.proposals
      .map((p) => `${p.key}:${p.status}:${p.evidence}`)
      .sort()
      .join('|');
    const shownKeys = collectShownDemoHackKeys(state);

    state.cycle += 1;
    state.currentDay += addDays;
    state.lastPatrolAt = new Date().toISOString();

    const highlights: string[] = [];
    let injectedNewPost = false;
    if (addDays > 0 && !state.cycleTwoInjected && state.includeDemoDrafts) {
      state.cycleTwoInjected = true;
      injectedNewPost = true;
      const newArt = createCycleTwoArticle();
      state.articles.push(newArt);
      const v0 = createOriginalRevision(newArt, state.cycle);
      state.revisionsByArticle[newArt.id] = [v0];
      state.appliedRevisionIdByArticle[newArt.id] = v0.id;
      highlights.push('新发现上线文章《我们为何无聊》缺摘要，已自动纳入保鲜队列');
    }

    const res = runInspectionCycle({
      cycle: state.cycle,
      currentDay: state.currentDay,
      articles: state.articles,
      guardrails: state.guardrails,
      lessons: state.lessons,
      memoryLog: state.memoryLog,
      goal: state.goal,
      skipDemoHackKeys: shownKeys,
    });

    const nextSignature = res.proposals
      .map((p) => `${p.key}:${p.status}:${p.evidence}`)
      .sort()
      .join('|');
    const skippedCount = res.proposals.filter((p) => p.status === 'skipped-cooldown').length;
    const rewokenCount = res.proposals.filter((p) => Boolean(p.rewokenReason)).length;
    const newBlockedCount = res.proposals.filter((p) => p.hadSelfHeal).length;
    const isNoOpCycle =
      addDays > 0 &&
      !injectedNewPost &&
      rewokenCount === 0 &&
      newBlockedCount === 0 &&
      nextSignature === prevSignature;

    if (isNoOpCycle) {
      state.traces.push(
        makeTrace(
          state.cycle,
          'info',
          'SCAN',
          `第 ${state.cycle} 周（Day +${state.currentDay}）预检：全站无新增变更且无到期唤醒项，已静默跳过重复提案。`,
        ),
      );
      state.timeline.unshift({
        id: `tl-${state.cycle}`,
        cycle: state.cycle,
        day: state.currentDay,
        triggerLabel: `${triggerLabel}（无变更静默跳过）`,
        healthBefore,
        healthAfter: healthBefore,
        discoveredCount: res.proposals.filter((p) => p.status === 'pending').length,
        blockedSelfHealCount: 0,
        skippedCooldownCount: skippedCount,
        rewokenCount: 0,
        lessonsHitIds: [],
        highlights: ['全站内容、待决队列与暂缓唤醒条件均无新增变化，按无变更静默规则跳过空转提案'],
      });
      render();
      showToast(`第 ${state.cycle} 周全站无新增变更，已静默跳过重复提案。`);
      return;
    }

    for (const lid of res.matchedLessonIds) {
      const l = state.lessons.find((item) => item.id === lid);
      if (l) l.hitCount += 1;
    }

    for (const prop of res.proposals) {
      const revs = state.revisionsByArticle[prop.articleId];
      if (!revs) continue;
      if (shownKeys.has(prop.key)) {
        prop.hadSelfHeal = true;
      }
      for (const att of prop.attempts) {
        appendAttemptIfChanged(revs, prop.articleId, att, state.cycle);
      }
    }

    if (res.matchedLessonIds.length > 0) {
      highlights.push(`跨周期复用了已记住的偏好 ${res.matchedLessonIds.join('、')}，首次生成即避开 AI 腔`);
    }
    if (skippedCount > 0) {
      highlights.push(`命中暂缓冷却记忆，为你静默跳过了 ${skippedCount} 项未到期草稿，不重复打扰`);
    }
    if (rewokenCount > 0) {
      highlights.push(`检测到新证据满足唤醒条件，重新浮现 ${rewokenCount} 项待审草稿`);
    }
    if (highlights.length === 0) {
      highlights.push(`巡检完毕：当前共 ${res.proposals.filter((p) => p.status === 'pending').length} 项待决`);
    }

    state.proposals = res.proposals;
    state.traces.push(...res.traces);
    state.timeline.unshift({
      id: `tl-${state.cycle}`,
      cycle: state.cycle,
      day: state.currentDay,
      triggerLabel,
      healthBefore,
      healthAfter: scanSiteHealth(state.articles, state.guardrails, state.lessons).score,
      discoveredCount: res.proposals.filter((p) => p.status === 'pending').length,
      blockedSelfHealCount: newBlockedCount,
      skippedCooldownCount: skippedCount,
      rewokenCount,
      lessonsHitIds: res.matchedLessonIds,
      highlights,
    });

    if (state.activeView !== 'harness') {
      state.activeView = 'goal';
    }
    render();
    showToast(`已完成第 ${state.cycle} 周模拟巡检（Day +${state.currentDay}）。`);
  }

  /** 无损载入仓库 .sitegardener/LESSONS.md 已固化长期品味（可选同步补入默认发布前提醒） */
  function loadRepoBaselineLessons(options?: {
    includeReminders?: boolean;
    silent?: boolean;
  }): number {
    const state = getState();
    const repoLessons = parseLessonsMarkdown(state.repoContracts['LESSONS.md'] ?? '');
    let addedLessons = 0;
    if (repoLessons.length > 0) {
      const merged = mergeRepoLessons(state.lessons, repoLessons);
      state.lessons = merged.lessons;
      addedLessons = merged.addedCount;
    }

    let addedReminders = 0;
    if (options?.includeReminders) {
      const mergedReminders = mergeDefaultLiveReminders(state.reminders);
      state.reminders = mergedReminders.reminders;
      addedReminders = mergedReminders.addedCount;
    }

    if (addedLessons > 0 || addedReminders > 0) {
      state.traces.push(
        makeTrace(
          state.cycle,
          'pass',
          'MEMORY',
          `[仓库契约同步] 已从 .sitegardener/ 载入 ${addedLessons} 条长期品味规则${addedReminders > 0 ? `与 ${addedReminders} 条默认发布前提醒` : ''}。`,
        ),
      );
      if (!options?.silent) {
        render();
        showToast(
          `已从仓库契约载入 ${addedLessons} 条长期品味规则${addedReminders > 0 ? `及 ${addedReminders} 条发布前提醒` : ''}。`,
        );
      }
    } else if (!options?.silent) {
      showToast('仓库基线品味规则已全部在当前列表中。');
    }

    return addedLessons;
  }

  /** 一键切换「面试演示模式（含示范草稿）」与「纯净主站语料」，切入纯净模式时自动补齐仓库基线品味与提醒 */
  function switchWorkspaceMode(targetMode?: WorkspaceMode): void {
    bumpStateGeneration();
    const state = getState();
    const nextMode: WorkspaceMode = targetMode ?? (state.workspaceMode === 'demo' ? 'live' : 'demo');
    const includeDemoDrafts = nextMode === 'demo';
    const freshBase = buildFreshArticlesForMode(includeDemoDrafts);
    const merged = mergeRealCorpusWithSaved(freshBase, state.articles, { includeDemoDrafts });

    state.workspaceMode = nextMode;
    state.includeDemoDrafts = includeDemoDrafts;
    state.articles = merged.articles;

    let loadedRepoLessonCount = 0;
    if (nextMode === 'live') {
      loadedRepoLessonCount = loadRepoBaselineLessons({
        includeReminders: true,
        silent: true,
      });
    }

    const refreshedSet = new Set(merged.refreshedSlugs);
    ensureRevisionsForArticles(
      state.articles,
      state.revisionsByArticle,
      state.appliedRevisionIdByArticle,
      state.cycle,
      refreshedSet,
    );

    const validIds = new Set(state.articles.map((a) => a.id));
    state.annotations = state.annotations.filter((a) => validIds.has(a.articleId));
    if (!validIds.has(state.selectedArticleId)) {
      const nextArtId = state.articles[0]?.id ?? '';
      state.selectedArticleId = nextArtId;
      const revs = getArticleRevisions(state, nextArtId);
      state.diffBaseRevId = revs[0]?.id ?? '';
      state.diffTargetRevId = revs.at(-1)?.id ?? '';
      state.editorDraftText = revs.at(-1)?.markdown ?? '';
      state.editorDirty = false;
      if (state.activeView === 'article') {
        state.activeView = 'goal';
      }
    }

    const modeTitle =
      nextMode === 'live'
        ? '模式切换 · 纯净主站语料（仅真实仓库文章）'
        : '模式切换 · 面试演示模式（含示范草稿）';
    rescanCurrentCycle(modeTitle);
    showToast(
      nextMode === 'live'
        ? loadedRepoLessonCount > 0
          ? `已切换至纯净主站语料，并自动同步仓库 ${loadedRepoLessonCount} 条长期品味规则。`
          : '已切换至纯净主站语料（仅保留真实仓库文章与你的草稿，提醒、规则与对话完整保留）。'
        : '已切换至面试演示模式（已载入示范待审草稿，提醒、规则与对话完整保留）。',
    );
  }

  /** 两档重置之一：仅重置文章与修订缓存，完整保留用户的提醒、规则、暂缓记忆与 PA 对话 */
  function resetArticleCacheOnly(): void {
    bumpStateGeneration();
    const prev = getState();
    const freshArticles = buildFreshArticlesForMode(prev.includeDemoDrafts);
    const healthBefore = scanSiteHealth(freshArticles, prev.guardrails, prev.lessons).score;
    const scan = runInspectionCycle({
      cycle: prev.cycle,
      currentDay: prev.currentDay,
      articles: freshArticles,
      guardrails: prev.guardrails,
      lessons: prev.lessons,
      memoryLog: prev.memoryLog,
      goal: prev.goal,
    });

    const revisionsByArticle: Record<string, ArticleRevision[]> = {};
    const appliedRevisionIdByArticle: Record<string, string> = {};
    for (const art of freshArticles) {
      const v0 = createOriginalRevision(art, prev.cycle);
      revisionsByArticle[art.id] = [v0];
      appliedRevisionIdByArticle[art.id] = v0.id;
    }
    for (const prop of scan.proposals) {
      const revs = revisionsByArticle[prop.articleId];
      if (!revs) continue;
      for (const att of prop.attempts) {
        appendAttemptAsRevision(revs, prop.articleId, att, prev.cycle, false);
      }
    }

    const firstId = scan.proposals[0]?.articleId ?? freshArticles[0]?.id ?? '';
    const firstRevs = revisionsByArticle[firstId] ?? [];

    prev.articles = freshArticles;
    prev.proposals = scan.proposals;
    prev.revisionsByArticle = revisionsByArticle;
    prev.appliedRevisionIdByArticle = appliedRevisionIdByArticle;
    prev.slopReportsByArticle = {};
    prev.publishReviewsByArticle = {};
    prev.crossPostReportsByArticle = {};
    prev.draftPrByArticle = {};
    prev.annotations = [];
    prev.draftExpanded = false;
    prev.cycleTwoInjected = false;
    prev.selectedArticleId = firstId;
    prev.diffBaseRevId = firstRevs[0]?.id ?? '';
    prev.diffTargetRevId = firstRevs.at(-1)?.id ?? '';
    prev.editorDraftText = firstRevs.at(-1)?.markdown ?? '';
    prev.editorDirty = false;
    prev.settingsOpen = false;
    prev.lastPatrolAt = new Date().toISOString();
    prev.traces.push(
      makeTrace(
        prev.cycle,
        'info',
        'SCAN',
        `已仅重置文章缓存（同步最新 ${freshArticles.length} 篇文章，当前健康度 ${healthBefore}），保留全部长期提醒、规则偏好与对话记录。`,
      ),
    );
    if (prev.activeView === 'article') {
      prev.activeView = 'goal';
    }

    void clearSiteGardenerIdb();
    render();
    showToast('已重置文章缓存，你的长期提醒、规则偏好与对话记录已完整保留。');
  }

  /** 两档重置之二：全部重置并清空本地检查点与 IDB */
  function resetAllSandbox(): void {
    bumpStateGeneration();
    const prev = getState();
    const prevLlm = prev.llmConfig;
    const prevSecret = prev.ownerWriteSecret;
    const prevGithub = prev.customGithubToken;
    const prevIncludeDemo = prev.includeDemoDrafts;
    const prevActorMode = prev.actorMode;
    const prevServerCapabilities = { ...prev.serverCapabilities };
    const prevPatrolLatestRun = prev.patrolLatestRun ? { ...prev.patrolLatestRun } : null;
    const prevPatrolItems = prev.patrolItems.map((item) => ({ ...item }));

    clearHarnessCheckpoint();
    void clearSiteGardenerIdb();

    const next = createInitialState({
      ignoreCheckpoint: true,
      includeDemoDrafts: prevIncludeDemo,
    });
    next.llmConfig = prevLlm;
    next.ownerWriteSecret = prevSecret;
    next.customGithubToken = prevGithub;
    next.actorMode = prevActorMode;
    next.serverCapabilities = prevServerCapabilities;
    next.patrolLatestRun = prevPatrolLatestRun;
    next.patrolItems = prevPatrolItems;
    setState(next);
    render();
    showToast('已全部重置并清空本地检查点。');
  }

  /** 文章落盘导出 1：下载标准 Unified Patch（可直接 git apply） */
  function downloadArticlePatch(articleId?: string): void {
    const state = getState();
    const resolved = resolveArticleTargetAndBase(state, articleId);
    if (!resolved) return;
    const { article, baseRev, targetRev } = resolved;
    const oldMd = serializeArticleMarkdown(baseRev.frontmatter, baseRev.body);
    const newMd = serializeArticleMarkdown(targetRev.frontmatter, targetRev.body);

    if (oldMd === newMd) {
      showToast('当前所选版本与基线无差异，请先微调或切换对比版本再导出 .patch。');
      return;
    }

    const patchText = formatStandardUnifiedPatch(article.filePath, oldMd, newMd);
    downloadTextFile(`${article.slug}.patch`, patchText, 'text/x-diff;charset=utf-8');
    showToast(`已下载 ${article.slug}.patch，可在仓库根目录运行 git apply 落盘。`);
  }

  /** 文章落盘导出 2：导出当前选中版本的完整规范 Markdown */
  function downloadArticleMarkdown(articleId?: string): void {
    const state = getState();
    const resolved = resolveArticleTargetAndBase(state, articleId);
    if (!resolved) return;
    const { article, targetRev } = resolved;
    const md = serializeArticleMarkdown(targetRev.frontmatter, targetRev.body);
    downloadTextFile(`${article.slug}.md`, md, 'text/markdown;charset=utf-8');
    showToast(`已导出《${article.frontmatter.title}》完整规范 Markdown（${article.slug}.md）。`);
  }

  /** 文章落盘导出 3：复制当前选中版本的完整规范 Markdown 到剪贴板 */
  async function copyArticleMarkdown(articleId?: string): Promise<void> {
    const state = getState();
    const resolved = resolveArticleTargetAndBase(state, articleId);
    if (!resolved) return;
    const { article, targetRev } = resolved;
    const md = serializeArticleMarkdown(targetRev.frontmatter, targetRev.body);
    const ok = await copyTextToClipboard(md);
    if (ok) {
      showToast(`已复制《${article.frontmatter.title}》完整原文到剪贴板。`);
    } else {
      showToast('剪贴板写入受限，请改用「导出 .md」保存文件。');
    }
  }

  /** 打开 Draft PR 确认弹层（允许调整标题与勾选连带同步 .sitegardener/LESSONS.md） */
  function openDraftPrModal(articleId?: string): void {
    const state = getState();
    const resolved = resolveArticleTargetAndBase(state, articleId);
    if (!resolved) {
      showToast('当前未选中可提交 Draft PR 的文章。');
      return;
    }
    const { article, targetRev } = resolved;
    if (!targetRev.guardrailPassed) {
      showToast('当前目标版本未通过确定性护栏校验，请先修复或切换至通过护栏的版本再提交 Draft PR。');
      return;
    }
    const verb = article.location === 'inbox' ? '新增草稿' : '修订文章';
    const confirmedLessonsCount = state.lessons.filter((l) => l.status === 'confirmed').length;
    state.prModalArticleId = article.id;
    state.prModalTitle = `SiteGardener: ${verb}《${article.frontmatter.title}》`;
    state.prModalIncludeLessons = confirmedLessonsCount > 0;
    render();
  }

  /** 提交文章 Draft PR（有写回凭据真发 GitHub 5 步 Draft PR，无凭据走完整 Dry-Run 预演） */
  async function submitArticleDraftPr(
    articleId?: string,
    options?: { includeLessons?: boolean; prTitle?: string },
  ): Promise<DraftPrResult | null> {
    const state = getState();
    const resolved = resolveArticleTargetAndBase(state, articleId);
    if (!resolved) {
      showToast('未找到可提交的目标文章。');
      return null;
    }
    const { article, baseRev, targetRev } = resolved;
    if (!targetRev.guardrailPassed) {
      showToast('该版本被确定性护栏拦截，禁止提交 Draft PR。');
      return null;
    }
    if (state.busyDraftPrArticleId === article.id) return null;

    const oldMd = serializeArticleMarkdown(baseRev.frontmatter, baseRev.body);
    const newMd = serializeArticleMarkdown(targetRev.frontmatter, targetRev.body);
    const diff = computeUnifiedGitDiff(oldMd, newMd, 3);
    const normalizedPostPath = article.filePath.startsWith('content/posts/')
      ? article.filePath
      : `content/posts/${article.slug}.md`;

    const files: Array<{ path: string; content: string; summary?: string }> = [
      {
        path: normalizedPostPath,
        content: newMd,
        summary: `${formatRevisionTitle(targetRev)}（+${diff.additions} / -${diff.deletions} 行）`,
      },
    ];

    const includeLessons = Boolean(options?.includeLessons);
    if (includeLessons && state.lessons.length > 0) {
      files.push({
        path: '.sitegardener/LESSONS.md',
        content: renderLessonsMd(state.lessons),
        summary: `同步 ${state.lessons.length} 条长期写作规则`,
      });
    }

    const prTitle =
      options?.prTitle?.trim() ||
      `SiteGardener: ${article.location === 'inbox' ? '新增草稿' : '修订'}《${article.frontmatter.title}》`;
    const guardrailSummary = [
      `版本 ${formatRevisionTitle(targetRev)} 已通过前端确定性护栏校验（${targetRev.checks.length} 项检查）`,
      targetRev.injectedLessonIds.length > 0
        ? `遵循长期规则 ${targetRev.injectedLessonIds.join(', ')}`
        : '',
      `变更统计 +${diff.additions} / -${diff.deletions} 行`,
    ]
      .filter(Boolean)
      .join('；');

    state.busyDraftPrArticleId = article.id;
    state.prModalArticleId = null;
    render();

    const res = await submitDraftPrRequest({
      title: prTitle,
      slug: article.slug,
      summary: targetRev.summary || `对《${article.frontmatter.title}》的受控修订`,
      guardrailSummary,
      files,
      ownerWriteSecret: state.ownerWriteSecret,
      customGithubToken: state.customGithubToken,
    });

    state.busyDraftPrArticleId = null;
    if (!res.ok) {
      state.traces.push(
        makeTrace(state.cycle, 'block', 'HUMAN', `[Draft PR 失败] 《${article.frontmatter.title}》：${res.error}`),
      );
      render();
      showToast(`Draft PR 提交失败：${res.error}`);
      return null;
    }

    state.draftPrByArticle[article.id] = res.pr;
    state.traces.push(
      makeTrace(
        state.cycle,
        'pass',
        'HUMAN',
        res.pr.mode === 'live'
          ? `[Draft PR #${res.pr.number ?? ''}] 已为《${article.frontmatter.title}》创建远端 Draft PR（分支 ${res.pr.branchName}）。`
          : `[Draft PR 预演] 已为《${article.frontmatter.title}》生成完整 Dry-Run 预演（分支 ${res.pr.branchName}，含 ${res.pr.files.length} 个文件）。`,
      ),
    );
    render();
    showToast(
      res.pr.mode === 'live'
        ? `已创建 GitHub Draft PR #${res.pr.number ?? ''}，请审阅 Diff 与预览构建。`
        : '已生成完整 Draft PR 预演卡（当前未配置写回凭据，未触碰真实仓库）。',
    );
    return res.pr;
  }

  /** 刷新已创建 GitHub Draft PR 的实时状态、Check Runs 与 Preview URL */
  async function refreshDraftPrStatus(prNumber: number, articleId?: string): Promise<void> {
    const state = getState();
    if (!Number.isInteger(prNumber) || prNumber <= 0) return;
    if (state.busyPrStatusNumber === prNumber) return;

    state.busyPrStatusNumber = prNumber;
    render();

    const res = await fetchDraftPrStatus({
      prNumber,
      ownerWriteSecret: state.ownerWriteSecret,
      customGithubToken: state.customGithubToken,
    });

    state.busyPrStatusNumber = null;
    if (!res.ok) {
      render();
      showToast(`刷新 PR #${prNumber} 状态失败：${res.error}`);
      return;
    }

    state.prStatusByNumber[prNumber] = res.status;
    if (res.status.previewUrl) {
      if (articleId && state.draftPrByArticle[articleId]?.number === prNumber) {
        state.draftPrByArticle[articleId].previewUrl = res.status.previewUrl;
      }
      for (const artPr of Object.values(state.draftPrByArticle)) {
        if (artPr.number === prNumber) {
          artPr.previewUrl = res.status.previewUrl;
        }
      }
      for (const msg of state.paMessages) {
        if (msg.draftPr?.number === prNumber) {
          msg.draftPr.previewUrl = res.status.previewUrl;
        }
      }
    }

    render();
    showToast(
      `PR #${prNumber} 状态已更新：${res.status.state}${res.status.checks.length > 0 ? ` · CI ${res.status.checksConclusion}` : ''}`,
    );
  }

  /** 兼容保留入口：打开 Draft PR 确认弹层 */
  function previewDraftPr(articleId?: string): void {
    openDraftPrModal(articleId);
  }

  return {
    openArticle,
    ingestUploadedMarkdown,
    commitEditorDraftToRevision,
    applyRevisionToArticle,
    runAgentIteration,
    triggerRuleRegression,
    triggerCrossPostCheck,
    applyCrossPostPatchAction,
    dismissCrossPostInsight,
    triggerPublishReview,
    triggerAiSlopReview,
    applySlopSuggestion,
    dismissSlopFlagAsAllowed,
    rescanCurrentCycle,
    advanceNextCycle,
    switchWorkspaceMode,
    loadRepoBaselineLessons,
    resetArticleCacheOnly,
    resetAllSandbox,
    downloadArticlePatch,
    downloadArticleMarkdown,
    copyArticleMarkdown,
    openDraftPrModal,
    submitArticleDraftPr,
    refreshDraftPrStatus,
    previewDraftPr,
  };
}
