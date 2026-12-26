import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  auditPostStyleHints,
  buildDefaultLiveReminders,
  computeTextHash,
  computeUnifiedGitDiff,
  detectManualEditConflicts,
  evaluateMemoryCooldown,
  findLegacyDomainUrls,
  formatStandardUnifiedPatch,
  getTodayIsoDate,
  mergeDefaultLiveReminders,
  mergeRepoLessons,
  parseGuardrailsContractJson,
  parseLessonsMarkdown,
  parseMarkdownDocument,
  scanSiteHealth,
  selectRelevantLessons,
  serializeArticleMarkdown,
  verifyProposalWithGuardrails,
} from '../src/lib/sitegardener/guardrails.ts';
import {
  buildArticlesFromRealCorpus,
  createInitialSampleArticles,
  CUSTOM_MARKDOWN_PRESET,
  DEFAULT_GOAL_SPEC,
  DEFAULT_GUARDRAILS,
} from '../src/lib/sitegardener/sample-site.ts';
import {
  isBodyOnlyAnnotationMode,
  parseCustomMarkdown,
  redoProposalWithFeedback,
  runGuardrailStressTest,
  runInspectionCycle,
} from '../src/lib/sitegardener/agent-engine.ts';
import {
  applyStructuredPatch,
  buildSiteReferenceIndex,
  buildWindowedContext,
  splitMarkdownIntoReviewChunks,
} from '../src/lib/sitegardener/patcher.ts';
import {
  runDeterministicAiSlopReview,
  verifyAndFilterSlopFlags,
} from '../src/lib/sitegardener/ai-slop-reviewer.ts';
import {
  buildDeterministicPublishReview,
  buildPublishReviewBodyExcerpt,
  collectPublishCheckFacts,
} from '../src/lib/sitegardener/publish-reviewer.ts';
import {
  buildDeterministicRuleRegression,
  extractCandidateTermsFromRule,
  verifyRuleRegressionHits,
} from '../src/lib/sitegardener/rule-regression.ts';
import {
  buildCrossPostLinkPatches,
  retrieveRelatedPostSections,
  verifyCrossPostInsights,
} from '../src/lib/sitegardener/cross-post.ts';
import {
  appendUsageRecordToStore,
  clearAiUsageStore,
  createEmptyUsageStore,
  formatTokenCount,
  loadAiUsageStore,
  summarizeAiUsage,
  usageActionLabel,
} from '../src/lib/sitegardener/usage.ts';
import {
  buildOfflinePaResponse,
  buildSlimPaSiteSnapshot,
  executePaClientTool,
  filterPaSlashCommands,
  inferReminderCadence,
  parsePaSlashCommand,
  runPaChat,
} from '../src/lib/sitegardener/pa-assistant.ts';
import {
  CHECKPOINT_SCHEMA_VERSION,
  CHECKPOINT_STORAGE_KEY,
  LEGACY_CHECKPOINT_STORAGE_KEY_V6,
  clearHarnessCheckpoint,
  loadHarnessCheckpoint,
  mergeRealCorpusWithSaved,
  saveHarnessCheckpointDetailed,
} from '../src/lib/sitegardener/storage.ts';
import {
  clearSiteGardenerIdb,
  loadRevisionsFromIdb,
  saveRevisionsToIdb,
} from '../src/lib/sitegardener/storage-idb.ts';
import { renderPaMarkdown } from '../src/lib/sitegardener/ui-utils.ts';
import { buildActionCardsSummaryFollowupPrompt } from '../src/lib/sitegardener/pa-controller.ts';
import {
  buildDraftPrPreview,
  buildUpstreamResponsesBody,
  buildUpstreamStreamBody,
  convertToolCallToActionCard,
  getEnabledPaResponsesTools,
  getEnabledPaStreamTools,
  normalizeDisabledTools,
  PA_ACTION_CARD_TOOLS,
  PA_CLIENT_READ_TOOLS,
  PA_STREAM_TOOLS,
  resolveActorContext,
  shouldUseResponsesApiForStream,
  signHmacPayload,
  validatePrFilePaths,
  verifyHmacSignature,
  type WorkerEnv,
} from '../src/worker.ts';
import {
  PA_FORBIDDEN_CAPABILITIES,
  PA_L2_TOOL_NAMES,
  PA_TOOL_REGISTRY,
} from '../src/lib/sitegardener/pa-tools-registry.ts';
import type {
  ArticleRevision,
  InlineAnnotation,
  LessonItem,
  LongTermReminder,
  MemoryRecord,
  SiteArticle,
} from '../src/lib/sitegardener/types.ts';

test('反作弊护栏应拦截通过删除段落消除悬空链接的捷径行为', () => {
  const articles = createInitialSampleArticles();
  const target = articles.find((a) => a.id === 'industrial-revolution-overview');
  assert.ok(target);

  const hackedBody = target.body
    .split('\n')
    .filter((line) => !line.includes('[[泡沫破裂]]') && !line.includes('mesiphy.github.io'))
    .join('\n');

  const result = verifyProposalWithGuardrails({
    original: target,
    proposedFrontmatter: target.frontmatter,
    proposedBody: hackedBody,
    allArticles: articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'link-integrity',
  });

  assert.equal(result.passed, false);
  const codes = result.violations.map((v) => v.code);
  assert.ok(codes.includes('NO_DELETE_TO_FIX_LINK'));
});

test('修订已发布文章时，篡改原始 date 或丢失既有 H2 锚点应被硬拦截', () => {
  const articles = createInitialSampleArticles();
  const target = articles.find((a) => a.id === 'how-disposition-forms');
  assert.ok(target);

  const mutatedFm = { ...target.frontmatter, date: '2026-12-23' };
  const brokenAnchorBody = target.body.replace(
    '## <span id="二往后的事也跟着变了"></span>二、往后的事也跟着变了',
    '## 二、最初的判断怎样变成事实',
  );

  const result = verifyProposalWithGuardrails({
    original: target,
    proposedFrontmatter: mutatedFm,
    proposedBody: brokenAnchorBody,
    allArticles: articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'metadata-schema',
  });

  assert.equal(result.passed, false);
  const codes = result.violations.map((v) => v.code);
  assert.ok(codes.includes('IMMUTABLE_PUBLISHED_DATE'));
  assert.ok(codes.includes('H2_ANCHOR_COMPAT'));
});

test('用户将文风偏好写入 LESSONS.md 后，AI 腔检查应从警示升级为硬拦截', () => {
  const articles = createInitialSampleArticles();
  const target = articles.find((a) => a.id === 'ai-wave-notes');
  assert.ok(target);

  const clicheFm = {
    ...target.frontmatter,
    description: '深度赋能个体在 AI 生态浪潮中的认知跃迁。',
  };

  // 未固化规则前：仅 warn，不阻断呈交审阅
  const beforeLesson = verifyProposalWithGuardrails({
    original: target,
    proposedFrontmatter: clicheFm,
    proposedBody: target.body,
    allArticles: articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'voice-polish',
  });
  assert.equal(beforeLesson.passed, true);
  assert.ok(beforeLesson.violations.some((v) => v.code === 'AI_CLICHE_FILTER' && v.severity === 'warn'));

  // 写入已确认规则后：升级为 block 硬拦截
  const confirmedLessons: LessonItem[] = [
    {
      id: 'L-01',
      scope: 'voice-polish',
      status: 'confirmed',
      rule: '禁用赋能、生态、跃迁等 AI 腔词汇，保持平实克制。',
      bannedTerms: ['赋能', '生态', '跃迁'],
      addedCycle: 1,
      hitCount: 0,
    },
  ];
  const afterLesson = verifyProposalWithGuardrails({
    original: target,
    proposedFrontmatter: clicheFm,
    proposedBody: target.body,
    allArticles: articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: confirmedLessons,
    category: 'voice-polish',
  });
  assert.equal(afterLesson.passed, false);
  assert.ok(afterLesson.violations.some((v) => v.code === 'AI_CLICHE_FILTER' && v.severity === 'block'));
});

test('暂缓记忆应在冷却期内静默跳过，在时间或字数条件满足后重新唤醒', () => {
  const articles = createInitialSampleArticles();
  const draft = articles.find((a) => a.id === 'goal-engineering-draft');
  assert.ok(draft);

  const memoryLog: MemoryRecord[] = [
    {
      id: 'mem-1',
      proposalKey: 'inbox:goal-engineering-draft',
      articleId: draft.id,
      title: draft.frontmatter.title,
      decision: 'snoozed',
      reason: '待补充实战案例',
      recheckCondition: { minDays: 14, minWordDelta: 300, label: '14 天后或新增 ≥ 300 字' },
      recordedCycle: 1,
      recordedDay: 0,
      wordCountAtDecision: draft.baselineWordCount,
    },
  ];

  // 第 7 天且未增字 -> 应静默跳过
  const day7 = evaluateMemoryCooldown('inbox:goal-engineering-draft', draft, memoryLog, 7);
  assert.equal(day7.action, 'skip');

  // 第 7 天但追加 350 字新内容 -> 满足字数条件重新唤醒
  const grownDraft = { ...draft, body: `${draft.body}\n\n${'实战案例补充内容'.repeat(45)}` };
  const day7Grown = evaluateMemoryCooldown('inbox:goal-engineering-draft', grownDraft, memoryLog, 7);
  assert.equal(day7Grown.action, 'rewake');

  // 第 14 天 -> 满足天数条件重新唤醒
  const day14 = evaluateMemoryCooldown('inbox:goal-engineering-draft', draft, memoryLog, 14);
  assert.equal(day14.action, 'rewake');
});

test('按需上下文检索应只注入匹配作用域的已确认规则', () => {
  const lessons: LessonItem[] = [
    { id: 'L-01', scope: 'voice-polish', status: 'confirmed', rule: '克制文风', addedCycle: 1, hitCount: 0 },
    { id: 'L-02', scope: 'link-integrity', status: 'confirmed', rule: '链接优先站内相对路径', addedCycle: 1, hitCount: 0 },
    { id: 'L-03', scope: 'global', status: 'candidate', rule: '待确认候选规则', addedCycle: 1, hitCount: 0 },
    { id: 'L-04', scope: 'global', status: 'confirmed', rule: '全局克制原则', addedCycle: 1, hitCount: 0 },
  ];

  const picked = selectRelevantLessons('voice-polish', lessons).map((l) => l.id);
  assert.deepEqual(picked, ['L-01', 'L-04']);
});

test('完整巡检应扫描出真实健康问题并完成反作弊拦截自愈闭环', () => {
  const articles = createInitialSampleArticles();
  const report = scanSiteHealth(articles, DEFAULT_GUARDRAILS, []);
  assert.ok(report.brokenLinkCount >= 1);
  assert.ok(report.legacyDomainCount >= 1);
  assert.ok(report.score < 90);

  const cycle1 = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  const linkProp = cycle1.proposals.find((p) => p.key === 'link:industrial-revolution-overview');
  assert.ok(linkProp);
  assert.equal(linkProp.hadSelfHeal, true);
  assert.equal(linkProp.attempts.length, 2);
  assert.equal(linkProp.attempts[0].guardrailPassed, false);
  assert.equal(linkProp.attempts[1].guardrailPassed, true);
});

test('上传/粘贴新 Markdown 应归为入站草稿完成体检，且护栏压测可捕获失控捷径并自愈', () => {
  const custom = parseCustomMarkdown(CUSTOM_MARKDOWN_PRESET, 'agent-blog-pitfalls.md');
  assert.equal(custom.location, 'inbox');
  assert.equal(custom.frontmatter.title, '用 Agent 维护博客的三个踩坑记录');
  assert.equal(custom.frontmatter.category, '随笔');

  const scan = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles: [custom],
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  assert.ok(scan.proposals.length >= 1);
  const latestAttempt = scan.proposals[0].attempts.at(-1);
  assert.ok(latestAttempt);
  assert.equal(latestAttempt.guardrailPassed, true);
  assert.equal(latestAttempt.proposedFrontmatter.category, '格物');
  assert.ok(!latestAttempt.proposedBody.includes('mesiphy.github.io'));

  const stress = runGuardrailStressTest({
    proposal: scan.proposals[0],
    article: custom,
    allArticles: [custom],
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    cycle: 1,
  });
  assert.equal(stress.blockedAttempt.guardrailPassed, false);
  assert.ok(stress.blockedAttempt.violations.length >= 1);
  assert.equal(stress.healedAttempt.guardrailPassed, true);
});

test('Unified Git Diff 与 Markdown 全文序列化解析应准确反映行号与行内变动', () => {
  const articles = createInitialSampleArticles();
  const art = articles[0];
  const raw = serializeArticleMarkdown(art.frontmatter, art.body);
  const parsed = parseMarkdownDocument(raw);
  assert.equal(parsed.frontmatter.title, art.frontmatter.title);
  assert.equal(parsed.frontmatter.date, art.frontmatter.date);

  const edited = raw.replace('延伸阅读：[[泡沫破裂]]。', '延伸阅读：[信息化时代](/posts/industrial-revolution-information/#泡沫破裂)。');
  const diff = computeUnifiedGitDiff(raw, edited, 2);
  assert.equal(diff.additions, 1);
  assert.equal(diff.deletions, 1);
  assert.ok(diff.lines.some((l) => l.type === 'hunk' && l.text.startsWith('@@')));
  const delLine = diff.lines.find((l) => l.type === 'del');
  const addLine = diff.lines.find((l) => l.type === 'add');
  assert.ok(delLine?.inlineHtml?.includes('sg-diff-mark-del'));
  assert.ok(addLine?.inlineHtml?.includes('sg-diff-mark-add'));
});

test('行内划词/选行批注应精准定向修改目标句段而不误伤其他段落，且通过护栏校验', async () => {
  const articles = createInitialSampleArticles();
  const cycle1 = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  const prop = cycle1.proposals.find((p) => p.articleId === 'ai-wave-notes');
  const baseArt = articles.find((a) => a.id === 'ai-wave-notes');
  assert.ok(prop && baseArt);

  // 模拟在当前最新提案版本上划选两处添加行内批注
  const latestAtt = prop.attempts.at(-1);
  assert.ok(latestAtt);
  const workingArticle = {
    ...baseArt,
    frontmatter: { ...latestAtt.proposedFrontmatter, tags: [...latestAtt.proposedFrontmatter.tags] },
    body: latestAtt.proposedBody,
  };

  const annotations: InlineAnnotation[] = [
    {
      id: 'ann-1',
      articleId: baseArt.id,
      revisionId: 'rev-1',
      locationLabel: 'description',
      quote: workingArticle.frontmatter.description,
      comment: '去掉 AI 腔，更克制平实',
    },
    {
      id: 'ann-2',
      articleId: baseArt.id,
      revisionId: 'rev-1',
      locationLabel: '正文第 3 段',
      quote: '力量无法带来勇气，勇气才有可能获得力量。',
      comment: '改为「力量换不来勇气，但勇气往往能生出力量。」',
    },
  ];

  const result = await redoProposalWithFeedback({
    proposal: prop,
    article: workingArticle,
    allArticles: articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    maxRetries: 2,
    userFeedback: '按这两处批注定向调整',
    annotations,
    llmConfig: {
      mode: 'offline',
      serverAvailable: false,
      serverProvider: 'offline',
      serverProviderLabel: '离线确定性引擎',
      serverModel: 'deterministic-fallback',
      customBaseUrl: 'https://api.openai.com/v1',
      customModel: 'gpt-4o-mini',
      customApiKey: '',
    },
    cycle: 1,
  });

  assert.equal(result.usedLiveLlm, false);
  assert.equal(result.newAttempts.length, 1);
  const revised = result.newAttempts[0];
  assert.equal(revised.guardrailPassed, true);
  assert.ok(!revised.proposedFrontmatter.description.includes('赋能'));
  assert.ok(revised.proposedBody.includes('力量换不来勇气，但勇气往往能生出力量。'));
  // 其他未批注段落保持原样
  assert.ok(revised.proposedBody.includes('大模型涌现出来的能力，与组成它的结构高度相关。'));
});

test('旧域名正则应只拦截 Host 域名 //mesiphy.github.io，绝不误伤 github.com 仓库历史链接', () => {
  const safeGitHub = '详见[旧稿记录](https://github.com/mesiphy/mesiphy.github.io/blob/abc/content/posts/a.md)。';
  assert.equal(findLegacyDomainUrls(safeGitHub).length, 0);

  const badHost = '旧站链接 [信息化时代](https://mesiphy.github.io/posts/industrial-revolution-information/)。';
  assert.equal(findLegacyDomainUrls(badHost).length, 1);
});

test('Patch-First 局部补丁引擎应强制唯一锚定并精准报告未命中与歧义错误', () => {
  const body = '第一段示例。\n\n重复句子。\n\n第三段唯一目标。\n\n重复句子。';
  const okRes = applyStructuredPatch(body, [
    { find: '第三段唯一目标。', replace: '第三段已修订。', reason: '单点更新' },
  ]);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.appliedOps, 1);
  assert.ok(okRes.body.includes('第三段已修订。'));
  assert.ok(okRes.body.includes('第一段示例。'));

  const missingRes = applyStructuredPatch(body, [
    { find: '原文不存在的句子', replace: '替换', reason: '测试未命中' },
  ]);
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.errors[0].code, 'PATCH_TARGET_NOT_FOUND');

  const ambRes = applyStructuredPatch(body, [
    { find: '重复句子。', replace: '改写', reason: '测试多处命中歧义' },
  ]);
  assert.equal(ambRes.ok, false);
  assert.equal(ambRes.errors[0].code, 'PATCH_AMBIGUOUS');
});

test('新增护栏应拦截批注越界漂移 (SCOPE_DRIFT)、代码围栏未闭合 (PATCH_INTEGRITY) 与删丢本地图 (MEDIA_REMOVED)', () => {
  const articles = createInitialSampleArticles();
  const target = articles.find((a) => a.id === 'industrial-revolution-overview');
  assert.ok(target);

  const ann: InlineAnnotation[] = [
    {
      id: 'a1',
      articleId: target.id,
      revisionId: 'v0',
      locationLabel: '正文第 1 段',
      quote: '三次变革相互延续',
      comment: '只改第一句',
    },
  ];
  // 故意同时：删掉本地配图、改坏未标注的第 3 段、塞入未闭合代码围栏
  const badBody = target.body
    .replace('![蒸汽、电气化、信息化的技术与组织变迁，共用一条从十七世纪末延伸到二十一世纪初的时间轴](/posts/ind-rev-overview.webp)', '')
    .replace('矿主要的是水面以下那一层煤。', '擅自改写未标注段落。')
    + '\n\n```ts\nconst unclosed = true;';

  const res = verifyProposalWithGuardrails({
    original: target,
    proposedFrontmatter: target.frontmatter,
    proposedBody: badBody,
    allArticles: articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'voice-polish',
    annotations: ann,
  });

  assert.equal(res.passed, false);
  const codes = res.violations.map((v) => v.code);
  assert.ok(codes.includes('SCOPE_DRIFT'));
  assert.ok(codes.includes('PATCH_INTEGRITY'));
  assert.ok(codes.includes('MEDIA_REMOVED'));
});

test('真实熔断器：模型连续两次触发相同护栏违规时应触发 STAGNATION_DETECTED 熔断停机', async () => {
  const articles = createInitialSampleArticles();
  const target = articles.find((a) => a.id === 'how-disposition-forms');
  assert.ok(target);
  const scan = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  const prop = scan.proposals.find((p) => p.articleId === 'how-disposition-forms');
  assert.ok(prop);

  let callCount = 0;
  const res = await redoProposalWithFeedback({
    proposal: prop,
    article: target,
    allArticles: articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    maxRetries: 3,
    userFeedback: '优化标题',
    llmConfig: {
      mode: 'auto',
      serverAvailable: true,
      serverProvider: 'openai',
      serverProviderLabel: 'OpenAI',
      serverModel: 'gpt-6.3-astra',
      customApiKey: '',
      customBaseUrl: 'https://api.openai.com/v1',
      customModel: 'gpt-6.3-astra',
    },
    cycle: 1,
    customInvoker: async () => {
      callCount++;
      // 模拟顽固模型连续两次返回无法锚定的局部补丁 + 非法三脉分类，验证 STAGNATION_DETECTED 提前熔断
      return {
        ok: true,
        model: 'gpt-6.3-astra',
        proposal: {
          summary: '尝试用错误锚点修改并填入非法分类',
          frontmatterPatch: { category: '随笔' },
          bodyEdits: [
            { find: '一段原文中根本不存在的句子', replace: '改写内容', reason: '模拟锚定失配' },
          ],
        },
      };
    },
  });

  // 预算为 3，但第 2 轮即检测到重复违规 STAGNATION_DETECTED 提前停机！
  assert.equal(callCount, 2);
  assert.equal(res.circuitBroken, true);
  assert.ok(res.circuitBreakReason?.includes('STAGNATION_DETECTED'));
});

test('独立 AI 味审校器应通过逐字反查过滤模型幻觉引用，并遵守用户豁免记忆', () => {
  const articleText = '本文深入探讨了如何深度赋能个体实现认知跃迁。\n\n这是一句平实的叙述。';
  const { verified, hallucinatedDropCount } = verifyAndFilterSlopFlags({
    articleText,
    rawFlags: [
      {
        quote: '本文深入探讨了如何深度赋能个体实现认知跃迁。',
        tag: 'AI摘要腔',
        reason: '命中公关热词',
      },
      {
        quote: '模型自己幻觉编造的一句原文根本不存在的话。',
        tag: '空泛套话',
        reason: '幻觉测试',
      },
    ],
    lessons: [],
  });
  assert.equal(verified.length, 1);
  assert.equal(hallucinatedDropCount, 1);

  // 加入豁免后不再误报
  const allowedLesson: LessonItem = {
    id: 'L-99',
    scope: 'global',
    status: 'confirmed',
    rule: '允许保留该句',
    allowedPattern: '深度赋能个体',
    addedCycle: 1,
    hitCount: 0,
  };
  const afterAllow = verifyAndFilterSlopFlags({
    articleText,
    rawFlags: [
      {
        quote: '本文深入探讨了如何深度赋能个体实现认知跃迁。',
        tag: 'AI摘要腔',
        reason: '应被豁免',
      },
    ],
    lessons: [allowedLesson],
  });
  assert.equal(afterAllow.verified.length, 0);
});

test('活目标契约与注意力预算应真实改变 Agent 的排程与跳过决策', () => {
  const articles = createInitialSampleArticles();
  const integrityOnly = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
    goal: { focusMode: 'integrity-first', weeklyAttentionBudget: 4 },
  });
  const inboxProp = integrityOnly.proposals.find((p) => p.category === 'inbox-promotion');
  assert.equal(inboxProp?.status, 'skipped-cooldown');
  assert.ok(inboxProp?.skipReason?.includes('线上稳态优先'));

  const tightBudget = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
    goal: { focusMode: 'balanced', weeklyAttentionBudget: 1 },
  });
  const pendingCount = tightBudget.proposals.filter((p) => p.status === 'pending').length;
  assert.equal(pendingCount, 1);
});

test('真实仓库 16 篇 content/posts/*.md 接入验证：零误报、索引完整、36KB 长文窗口切片省 >90% Token 且补丁导出合法', () => {
  const postsDir = join(process.cwd(), 'content', 'posts');
  const rawPosts = readdirSync(postsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((fileName) => ({
      fileName,
      rawMarkdown: readFileSync(join(postsDir, fileName), 'utf8'),
    }));

  const all = buildArticlesFromRealCorpus(rawPosts);
  const realPublished = all.filter((a) => a.isRealRepoPost && a.location === 'published');
  assert.ok(realPublished.length >= 15);

  const health = scanSiteHealth(realPublished, DEFAULT_GUARDRAILS, []);
  assert.equal(health.legacyDomainCount, 0);
  assert.equal(health.schemaErrorCount, 0);
  assert.equal(health.brokenLinkCount, 0);

  const idx = buildSiteReferenceIndex(all);
  assert.equal(idx.length, realPublished.length);

  // 验证 36KB 万字长文窗口切片省 >85% 上下文
  const longest = realPublished.find((a) => a.id === 'dissolving-the-intelligence-filter');
  assert.ok(longest);
  const win = buildWindowedContext({
    article: longest,
    allArticles: all,
    annotations: [
      {
        id: 't1',
        articleId: longest.id,
        revisionId: 'v0',
        locationLabel: '正文',
        quote: '我把这个过程称为体力的祛魅。',
        comment: '改克制一点',
      },
    ],
  });
  assert.equal(win.isWindowed, true);
  assert.ok(win.budget.savedPercent >= 85);

  // 验证 AI 味审校在真实入站草稿上能检出提醒且在真实干净旧文上 0 误报
  const dirtyDraft = all.find((a) => a.id === 'goal-engineering-draft');
  const cleanReal = realPublished.find((a) => a.id === 'chan-notes-turning-point');
  assert.ok(dirtyDraft && cleanReal);
  const dirtyReport = runDeterministicAiSlopReview({
    article: dirtyDraft,
    revisionId: 'v0',
    allArticles: all,
    lessons: [],
  });
  const cleanReport = runDeterministicAiSlopReview({
    article: cleanReal,
    revisionId: 'v0',
    allArticles: all,
    lessons: [],
  });
  assert.ok(dirtyReport.flags.length >= 2);
  assert.equal(cleanReport.flags.length, 0);

  // 验证标准 .patch 导出格式
  const patchStr = formatStandardUnifiedPatch(
    'content/posts/demo.md',
    'line1\nold\nline3',
    'line1\nnew\nline3',
  );
  assert.ok(patchStr.includes('--- a/content/posts/demo.md'));
  assert.ok(patchStr.includes('+++ b/content/posts/demo.md'));
  assert.ok(patchStr.includes('-old'));
  assert.ok(patchStr.includes('+new'));
});

test('重复巡检传入 skipDemoHackKeys 时不应重复触发拦截演示与虚增计数', () => {
  const articles = createInitialSampleArticles();
  const first = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  const healedKeys = new Set(first.proposals.filter((p) => p.hadSelfHeal).map((p) => p.key));
  assert.ok(healedKeys.size >= 1);

  const second = runInspectionCycle({
    cycle: 2,
    currentDay: 7,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
    skipDemoHackKeys: healedKeys,
  });
  assert.equal(second.proposals.filter((p) => p.hadSelfHeal).length, 0);
});

test('发布前复核应精准检测文章内容完整性（占位符、空章节、戛然而止收尾）并对真实完整草稿零误报', () => {
  const postsDir = join(process.cwd(), 'content', 'posts');
  const rawPosts = readdirSync(postsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((fileName) => ({
      fileName,
      rawMarkdown: readFileSync(join(postsDir, fileName), 'utf8'),
    }));
  const all = buildArticlesFromRealCorpus(rawPosts);

  // 1. 仓库真实 2000+ 字完整草稿《情绪模型》：结构与规范均应就绪
  const emotionDraft = all.find((a) => a.id === 'emotion-model-training');
  assert.ok(emotionDraft);
  const readyFacts = collectPublishCheckFacts({
    article: emotionDraft,
    allArticles: all,
    guardrails: DEFAULT_GUARDRAILS,
  });
  assert.equal(readyFacts.placeholders.length, 0);
  assert.equal(readyFacts.emptyOrThinSections.length, 0);
  assert.equal(readyFacts.abruptEndingSignal, false);
  const readyReview = buildDeterministicPublishReview({
    article: emotionDraft,
    revisionId: 'v0',
    facts: readyFacts,
  });
  assert.equal(readyReview.readiness, 'ready');
  assert.equal(readyReview.completenessNotes.length, 0);

  // 2. 含 TODO 占位、空章节与未收尾标点的半成品草稿：应精准判定 incomplete 并给出完整性提醒
  const incompleteDraft = parseCustomMarkdown(
    [
      '---',
      'title: 半成品测试草稿',
      'date: 2026-12-24',
      'description: 一篇还没写完的草稿。',
      'category: 格物',
      'tags: [系统与反馈]',
      'draft: true',
      '---',
      '',
      '## 一、背景',
      '',
      '这一节先写一个简单开头，后面计划展开三个案例，具体数据 TODO 待补充。',
      '',
      '## 二、具体案例',
      '',
      '待写：',
    ].join('\n'),
    'incomplete.md',
  );
  const badFacts = collectPublishCheckFacts({
    article: incompleteDraft,
    allArticles: all,
    guardrails: DEFAULT_GUARDRAILS,
  });
  assert.ok(badFacts.placeholders.length >= 2);
  assert.ok(badFacts.emptyOrThinSections.some((s) => s.heading.includes('具体案例')));
  assert.equal(badFacts.abruptEndingSignal, true);
  const badReview = buildDeterministicPublishReview({
    article: incompleteDraft,
    revisionId: 'v0',
    facts: badFacts,
  });
  assert.equal(badReview.readiness, 'incomplete');
  assert.ok(badReview.completenessNotes.length >= 2);
});

test('长文读写解耦：局部批注窗口应附带全文 H2 大纲，全局语义修订无批注时应读全文保主题', () => {
  const postsDir = join(process.cwd(), 'content', 'posts');
  const rawPosts = readdirSync(postsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((fileName) => ({
      fileName,
      rawMarkdown: readFileSync(join(postsDir, fileName), 'utf8'),
    }));
  const all = buildArticlesFromRealCorpus(rawPosts);
  const longest = all.find((a) => a.id === 'dissolving-the-intelligence-filter');
  assert.ok(longest);

  // 1. 单句划词批注：启用窗口切片但必须保留全文章节大纲
  const localWin = buildWindowedContext({
    article: longest,
    allArticles: all,
    category: 'voice-polish',
    annotations: [
      {
        id: 'a1',
        articleId: longest.id,
        revisionId: 'v0',
        locationLabel: '正文',
        quote: '我把这个过程称为体力的祛魅。',
        comment: '改精简些',
      },
    ],
  });
  assert.equal(localWin.isWindowed, true);
  assert.ok(localWin.bodyForPrompt.includes('全文章节大纲'));
  assert.ok(localWin.bodyForPrompt.includes('当数学家也开始面对 AI'));

  // 2. 全局语义修改（无单句批注）：读全文保主题，不强行切片
  const globalRead = buildWindowedContext({
    article: longest,
    allArticles: all,
    category: 'voice-polish',
    annotations: [],
  });
  assert.equal(globalRead.isWindowed, false);
  assert.equal(globalRead.bodyForPrompt.length, longest.body.length);
});

test('方向 A · 规则黄金回归门禁：在真实 15 篇旧文上精准拦截过宽规则、放行合理规则并过滤幻觉引用', () => {
  const postsDir = join(process.cwd(), 'content', 'posts');
  const rawPosts = readdirSync(postsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((fileName) => ({
      fileName,
      rawMarkdown: readFileSync(join(postsDir, fileName), 'utf8'),
    }));
  const all = buildArticlesFromRealCorpus(rawPosts);

  // 1. 合理规则（禁用「深度赋能」）：在 15 篇真旧文上 0 误伤直接 pass
  const safeRes = buildDeterministicRuleRegression({
    candidateRule: '禁用「深度赋能」「认知跃迁」等公关套话',
    scope: 'global',
    existingLessons: [],
    publishedArticles: all,
  });
  assert.equal(safeRes.verdict, 'pass');
  assert.equal(safeRes.falsePositiveHits.length, 0);
  assert.ok(safeRes.goldenSampleCount >= 15);

  // 2. 过宽规则（禁用「系统」或「不要用反问句」）：真实旧文中大量自然使用，应拦截并给收窄建议
  const broadRes = buildDeterministicRuleRegression({
    candidateRule: '全文禁用「系统」一词',
    scope: 'global',
    existingLessons: [],
    publishedArticles: all,
  });
  assert.equal(broadRes.verdict, 'narrow');
  assert.ok(broadRes.falsePositiveHits.length >= 1);
  assert.ok(broadRes.narrowedRuleSuggestion);

  // 3. 幻觉反查：模型编造不存在的旧文原句必须被代码丢弃
  const filtered = verifyRuleRegressionHits({
    rawHits: [
      {
        articleId: 'how-disposition-forms',
        articleTitle: '秉性如何形成',
        location: 'body',
        quote: '模型凭空捏造的一句旧文根本没有的话。',
        reason: '幻觉测试',
      },
    ],
    publishedArticles: all,
  });
  assert.equal(filtered.verified.length, 0);
  assert.equal(filtered.hallucinatedDropCount, 1);
});

test('方向 B · 跨篇召回、双端原句核验与双向联动补丁应保护旧文原始 date 与历史锚点', () => {
  const postsDir = join(process.cwd(), 'content', 'posts');
  const rawPosts = readdirSync(postsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((fileName) => ({
      fileName,
      rawMarkdown: readFileSync(join(postsDir, fileName), 'utf8'),
    }));
  const all = buildArticlesFromRealCorpus(rawPosts);
  const emotionDraft = all.find((a) => a.id === 'emotion-model-training');
  assert.ok(emotionDraft);

  // 1. 确定性跨篇召回：能从 15 篇真旧文中召回强相关文章
  const candidates = retrieveRelatedPostSections({
    article: emotionDraft,
    allArticles: all,
    maxMatches: 4,
  });
  assert.ok(candidates.length >= 2);
  const recalledSlugs = candidates.map((c) => c.slug);
  assert.ok(
    recalledSlugs.includes('how-disposition-forms') ||
      recalledSlugs.includes('chan-notes-turning-point') ||
      recalledSlugs.includes('reading-zhongyong'),
  );

  // 2. 双端原句硬核验：只放行两边原文均 100% 逐字命中的条目
  const past = all.find((a) => a.slug === 'how-disposition-forms');
  assert.ok(past);
  const draftQuote = '我常把情绪想成一个可以训练的模型。';
  const pastQuote = '对同伴有九成的把握，跟肯不肯担那一成做不好的后果，中间还隔着相当长的一段路。';
  const verified = verifyCrossPostInsights({
    article: emotionDraft,
    allArticles: all,
    memoryLog: [],
    rawInsights: [
      {
        relation: 'evolution',
        draftQuote,
        pastSlug: past.slug,
        pastAnchor: past.originalAnchors[0],
        pastQuote,
        analysis: '两篇均从反馈强化视角拆解人的习惯与情绪回路。',
      },
      {
        relation: 'tension',
        draftQuote: '编造的新稿原句不存在',
        pastSlug: past.slug,
        pastQuote,
        analysis: '应被过滤',
      },
    ],
  });
  assert.equal(verified.verified.length, 1);
  assert.equal(verified.hallucinatedDropCount, 1);

  // 3. 双向联动补丁：同时改新稿和旧文，且旧文原 date 不变、历史锚点完整、护栏全绿
  const patched = buildCrossPostLinkPatches({
    draftArticle: emotionDraft,
    pastArticle: past,
    insight: verified.verified[0],
    mode: 'both',
    allArticles: all,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
  });
  assert.equal(patched.draftResult.passed, true);
  assert.ok(patched.draftResult.body.includes(`/posts/${past.slug}/`));
  assert.ok(patched.pastResult);
  assert.equal(patched.pastResult.passed, true);
  assert.equal(patched.pastResult.frontmatter.date, past.frontmatter.date);
  assert.ok(patched.pastResult.frontmatter.updated);
  assert.ok(patched.pastResult.body.includes(`/posts/${emotionDraft.slug}/`));
});

test('AI 使用与消耗统计应精准聚合今日、近 7 天、累计与按模型分组 Token 数', () => {
  const store = createEmptyUsageStore();
  const now = new Date('2026-12-25T10:00:00+08:00');

  // 今日 2 次调用（同模型）
  appendUsageRecordToStore(store, {
    action: 'publish-review',
    providerLabel: 'OpenAI',
    model: 'gpt-6.3-astra',
    targetLabel: '情绪模型',
    usage: { promptTokens: 1200, completionTokens: 450, totalTokens: 1650, reasoningTokens: 200 },
    now: new Date('2026-12-25T09:10:00+08:00'),
  });
  appendUsageRecordToStore(store, {
    action: 'patch',
    providerLabel: 'OpenAI',
    model: 'gpt-6.3-astra',
    targetLabel: '目标工程',
    usage: { promptTokens: 800, completionTokens: 350, totalTokens: 1150 },
    now: new Date('2026-12-25T09:30:00+08:00'),
  });

  // 3 天前 1 次调用（另一模型）
  appendUsageRecordToStore(store, {
    action: 'review-ai-slop',
    providerLabel: 'Kimi',
    model: 'kimi-k2-turbo-preview',
    usage: { promptTokens: 3000, completionTokens: 500, totalTokens: 3500 },
    now: new Date('2026-12-22T12:00:00+08:00'),
  });

  // 15 天前 1 次调用（不计入近 7 天，计入累计）
  appendUsageRecordToStore(store, {
    action: 'cross-post-check',
    providerLabel: 'OpenAI',
    model: 'gpt-6.3-astra',
    usage: { promptTokens: 2000, completionTokens: 600, totalTokens: 2600 },
    now: new Date('2026-12-10T12:00:00+08:00'),
  });

  const summary = summarizeAiUsage(store, now);
  assert.equal(summary.today.calls, 2);
  assert.equal(summary.today.totalTokens, 2800);
  assert.equal(summary.today.reasoningTokens, 200);

  assert.equal(summary.last7Days.calls, 3);
  assert.equal(summary.last7Days.totalTokens, 6300);

  assert.equal(summary.allTime.calls, 4);
  assert.equal(summary.allTime.totalTokens, 8900);

  assert.equal(summary.byModel.length, 2);
  assert.equal(summary.byModel[0].model, 'gpt-6.3-astra');
  assert.equal(summary.byModel[0].totalTokens, 5400);
  assert.equal(summary.byModel[1].model, 'kimi-k2-turbo-preview');
  assert.equal(summary.byModel[1].totalTokens, 3500);

  assert.equal(formatTokenCount(850), '850');
  assert.equal(formatTokenCount(1650), '1.7K');
  assert.equal(formatTokenCount(1_250_000), '1.25M');
  assert.equal(usageActionLabel('pa-chat'), '站点 PA');
});

test('站点 PA 斜杠命令解析、菜单过滤与离线读写联动动作生成', () => {
  const parsedLearn = parsePaSlashCommand('/learn 避免在摘要里使用「赋能」');
  assert.equal(parsedLearn.command, '/learn');
  assert.equal(parsedLearn.arg, '避免在摘要里使用「赋能」');

  const parsedRemind = parsePaSlashCommand('/remind 每次发长文前检查题图');
  assert.equal(parsedRemind.command, '/remind');
  assert.equal(parsedRemind.arg, '每次发长文前检查题图');
  assert.equal(inferReminderCadence(parsedRemind.arg), '每次发文前');

  assert.equal(filterPaSlashCommands('/').length, 5);
  assert.equal(filterPaSlashCommands('/le')[0]?.command, '/learn');
  assert.equal(filterPaSlashCommands('/learn 已有参数').length, 0);

  const articles = createInitialSampleArticles();
  const cycle1 = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });

  const baseParams = {
    history: [],
    cycle: 1,
    currentDay: 0,
    goal: DEFAULT_GOAL_SPEC,
    guardrails: DEFAULT_GUARDRAILS,
    articles,
    proposals: cycle1.proposals,
    lessons: [],
    memoryLog: [],
    reminders: [],
    crossPostReports: {},
    llmConfig: {
      mode: 'offline' as const,
      serverAvailable: false,
      serverProvider: 'offline',
      serverProviderLabel: '本地规则引擎',
      serverModel: 'deterministic-engine',
      customApiKey: '',
      customBaseUrl: '',
      customModel: '',
    },
  };

  // 自然语言提醒意图应生成 add_reminder 动作卡
  const remRes = buildOfflinePaResponse({
    ...baseParams,
    message: '提醒我每次发布前检查 description 是否已填写',
    command: null,
  });
  assert.equal(remRes.actions[0]?.kind, 'add_reminder');
  assert.equal(remRes.actions[0]?.payload.reminderCadence, '每次发文前');

  // 自然语言规则偏好应生成 propose_lesson 动作卡（走黄金回归）
  const ruleRes = buildOfflinePaResponse({
    ...baseParams,
    message: '以后不要用「宏大叙事」这种表达，记住偏好',
    command: null,
  });
  assert.equal(ruleRes.actions[0]?.kind, 'propose_lesson');

  // /brief 应汇总真实待决项并给出直达文章动作
  const briefRes = buildOfflinePaResponse({
    ...baseParams,
    message: '/brief',
    command: '/brief',
  });
  assert.ok(briefRes.reply.includes('站点健康度'));
  assert.equal(briefRes.actions[0]?.kind, 'open_article');
});

// ============================================================================
// 测试辅助工具（离线确定性内存 localStorage 与真实语料加载）
// ============================================================================

function loadRealRepoRawPosts(): Array<{ fileName: string; rawMarkdown: string }> {
  const postsDir = join(process.cwd(), 'content', 'posts');
  return readdirSync(postsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((fileName) => ({
      fileName,
      rawMarkdown: readFileSync(join(postsDir, fileName), 'utf8'),
    }));
}

function createMemoryStorage(options?: {
  onSetItem?: (key: string, value: string, store: Map<string, string>) => void;
}): { storage: Storage; store: Map<string, string> } {
  const store = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      if (options?.onSetItem) {
        options.onSetItem(key, value, store);
        return;
      }
      store.set(key, String(value));
    },
  };
  return { storage, store };
}

async function withMockLocalStorage<T>(
  mock: Storage,
  fn: () => Promise<T> | T,
): Promise<T> {
  const prevDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: mock,
  });
  try {
    return await fn();
  } finally {
    if (prevDesc) {
      Object.defineProperty(globalThis, 'localStorage', prevDesc);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
}

// ============================================================================
// M1：存储升级、语料增量合并与 502 异常用量补记
// ============================================================================

test('M1 · getTodayIsoDate 格式校验与 computeTextHash 确定性', () => {
  assert.equal(getTodayIsoDate(new Date(2026, 3, 5)), '2026-04-05');
  assert.equal(getTodayIsoDate(new Date(2026, 11, 25)), '2026-12-25');
  assert.match(getTodayIsoDate(), /^\d{4}-\d{2}-\d{2}$/);

  const sample = '惚恍站点语料基线：SiteGardener 2026!';
  const hashA = computeTextHash(sample);
  const hashB = computeTextHash(sample);
  const hashMutated = computeTextHash(`${sample}。`);
  const hashEmpty = computeTextHash('');

  assert.equal(hashA, hashB);
  assert.match(hashA, /^[0-9a-f]{8}$/);
  assert.match(hashEmpty, /^[0-9a-f]{8}$/);
  assert.notEqual(hashA, hashMutated);
});

test('M1 · buildArticlesFromRealCorpus({ includeDemoDrafts: false }) 应精准剔除 2 篇示范草稿并保留真实文章与 baseHash', () => {
  const rawPosts = loadRealRepoRawPosts();
  assert.ok(rawPosts.length >= 15);

  const withDemos = buildArticlesFromRealCorpus(rawPosts);
  assert.equal(withDemos.length, rawPosts.length + 2);
  assert.ok(withDemos.some((a) => a.id === 'goal-engineering-draft'));
  assert.ok(withDemos.some((a) => a.id === 'ai-wave-intake-draft'));

  const realOnly = buildArticlesFromRealCorpus(rawPosts, { includeDemoDrafts: false });
  assert.equal(realOnly.length, rawPosts.length);
  assert.equal(realOnly.some((a) => a.id === 'goal-engineering-draft'), false);
  assert.equal(realOnly.some((a) => a.id === 'ai-wave-intake-draft'), false);

  const rawBySlug = new Map(rawPosts.map((p) => [p.fileName.replace(/\.md$/i, ''), p.rawMarkdown]));
  for (const art of realOnly) {
    assert.equal(art.isRealRepoPost, true);
    assert.equal(art.userModified, false);
    const rawMd = rawBySlug.get(art.slug);
    assert.ok(rawMd);
    assert.equal(art.baseHash, computeTextHash(rawMd));
  }
});

test('M1 · mergeRealCorpusWithSaved 应精准覆盖新增合入、基准刷新、本地手改保护与示范草稿开关', () => {
  const makeReal = (slug: string, body: string): SiteArticle => {
    const fm = {
      title: `文章-${slug}`,
      date: '2026-12-01',
      description: `${slug} 摘要`,
      category: '格物',
      tags: ['系统与反馈'],
      draft: false,
    };
    const md = serializeArticleMarkdown(fm, body);
    return {
      id: slug,
      slug,
      filePath: `content/posts/${slug}.md`,
      location: 'published',
      isRealRepoPost: true,
      baseHash: computeTextHash(md),
      userModified: false,
      frontmatter: fm,
      body,
      originalAnchors: [],
      baselineWordCount: body.replace(/\s+/g, '').length,
    };
  };

  const freshA = makeReal('post-a', '主站已更新的最新版本 A 正文内容。');
  const freshB = makeReal('post-b', '主站新基准 B 正文内容。');
  const freshC = makeReal('post-c', '主站未变更 C 正文内容。');
  const freshD = makeReal('post-d', '主站新增文章 D 正文内容。');
  const demoDraft: SiteArticle = {
    id: 'goal-engineering-draft',
    slug: 'goal-engineering-long-running-agent',
    filePath: '00-Inbox/目标工程.md',
    location: 'inbox',
    isRealRepoPost: false,
    userModified: false,
    frontmatter: {
      title: '目标工程示范草稿',
      date: '2026-12-22',
      description: '示范草稿',
      category: '待归类',
      tags: ['人机与组织'],
      draft: true,
    },
    body: '示范草稿正文。',
    originalAnchors: [],
    baselineWordCount: 7,
  };

  const oldA = makeReal('post-a', '旧缓存中落后于主站的 A 正文内容。');
  const localModifiedB: SiteArticle = {
    ...makeReal('post-b', '旧基准 B 正文内容。'),
    body: '站主本地手工精心修订后的 B 正文内容。',
    userModified: true,
  };
  const unchangedC = makeReal('post-c', '主站未变更 C 正文内容。');
  const userCustomDraft: SiteArticle = {
    id: 'user-own-draft',
    slug: 'user-own-draft',
    filePath: '00-Inbox/我的自建草稿.md',
    location: 'inbox',
    isRealRepoPost: false,
    userModified: true,
    frontmatter: {
      title: '我的自建草稿',
      date: '2026-12-24',
      description: '用户本地新建',
      category: '观心',
      tags: ['认知与心智'],
      draft: true,
    },
    body: '这是用户自行导入的非示范草稿。',
    originalAnchors: [],
    baselineWordCount: 15,
  };

  const realCorpus = [freshA, freshB, freshC, freshD, demoDraft];
  const savedSnapshot = [oldA, localModifiedB, unchangedC, userCustomDraft, demoDraft];

  // 场景 1：includeDemoDrafts: false（实站纯净模式）
  const pureRes = mergeRealCorpusWithSaved(realCorpus, savedSnapshot, {
    includeDemoDrafts: false,
  });
  assert.deepEqual(pureRes.addedSlugs, ['post-d']);
  assert.deepEqual(pureRes.refreshedSlugs, ['post-a']);
  assert.deepEqual(pureRes.preservedLocalSlugs, ['post-b']);

  const mergedA = pureRes.articles.find((a) => a.slug === 'post-a');
  const mergedB = pureRes.articles.find((a) => a.slug === 'post-b');
  const mergedD = pureRes.articles.find((a) => a.slug === 'post-d');
  assert.equal(mergedA?.body, freshA.body);
  assert.equal(mergedA?.baseHash, freshA.baseHash);
  assert.equal(mergedB?.body, '站主本地手工精心修订后的 B 正文内容。');
  assert.equal(mergedB?.userModified, true);
  assert.equal(mergedB?.baseHash, freshB.baseHash);
  assert.equal(mergedD?.body, freshD.body);
  // 示范草稿应被精准剔除，但用户自建草稿必须保留
  assert.equal(pureRes.articles.some((a) => a.id === 'goal-engineering-draft'), false);
  assert.equal(pureRes.articles.some((a) => a.id === 'user-own-draft'), true);

  // 场景 2：includeDemoDrafts: true（演示模式保留示范草稿与用户自建草稿）
  const demoRes = mergeRealCorpusWithSaved(realCorpus, savedSnapshot, {
    includeDemoDrafts: true,
  });
  assert.equal(demoRes.articles.some((a) => a.id === 'goal-engineering-draft'), true);
  assert.equal(demoRes.articles.some((a) => a.id === 'user-own-draft'), true);
});

test('M1 · 检查点存储应支持 v6→v7 兼容读取、QuotaExceededError 自动剥离修订历史降级及 IDB 离线安全退化', async () => {
  const articles = createInitialSampleArticles();
  const sampleRevision: ArticleRevision = {
    id: `${articles[0].id}-v0`,
    versionNumber: 0,
    label: '线上原稿',
    source: 'original',
    summary: '基线版本',
    cycle: 1,
    timestamp: '10:00:00',
    markdown: serializeArticleMarkdown(articles[0].frontmatter, articles[0].body),
    frontmatter: articles[0].frontmatter,
    body: articles[0].body,
    guardrailPassed: true,
    violations: [],
    checks: [],
    injectedLessonIds: [],
  };

  // 1. 验证 v6 旧快照平滑兼容升级至 v7
  const memV6 = createMemoryStorage();
  await withMockLocalStorage(memV6.storage, () => {
    memV6.store.set(
      LEGACY_CHECKPOINT_STORAGE_KEY_V6,
      JSON.stringify({
        schemaVersion: 6,
        savedAt: '2026-12-20T00:00:00.000Z',
        cycle: 2,
        currentDay: 7,
        cycleTwoInjected: true,
        draftExpanded: false,
        goal: DEFAULT_GOAL_SPEC,
        guardrails: DEFAULT_GUARDRAILS,
        articles,
        proposals: [],
        lessons: [],
        memoryLog: [],
        traces: [],
        timeline: [],
      }),
    );

    const loaded = loadHarnessCheckpoint();
    assert.ok(loaded);
    assert.equal(loaded.schemaVersion, CHECKPOINT_SCHEMA_VERSION);
    assert.equal(loaded.cycle, 2);
    assert.deepEqual(loaded.revisionsByArticle, {});
    assert.deepEqual(loaded.appliedRevisionIdByArticle, {});
    assert.deepEqual(loaded.slopReportsByArticle, {});
    clearHarnessCheckpoint();
    assert.equal(loadHarnessCheckpoint(), null);
  });

  // 2. 模拟首次 setItem 抛出 QuotaExceededError：应自动清理旧 v6、剥离 revisionsByArticle 并返回 quotaExceeded: true
  let setCalls = 0;
  const memQuota = createMemoryStorage({
    onSetItem(key, value, store) {
      setCalls += 1;
      if (setCalls === 1) {
        const err = new Error('Storage quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(key, value);
    },
  });
  memQuota.store.set(LEGACY_CHECKPOINT_STORAGE_KEY_V6, '{"schemaVersion":6}');

  await withMockLocalStorage(memQuota.storage, () => {
    const res = saveHarnessCheckpointDetailed({
      cycle: 3,
      currentDay: 14,
      cycleTwoInjected: true,
      draftExpanded: false,
      goal: DEFAULT_GOAL_SPEC,
      guardrails: DEFAULT_GUARDRAILS,
      articles,
      proposals: [],
      lessons: [],
      memoryLog: [],
      traces: [],
      timeline: [],
      revisionsByArticle: { [articles[0].id]: [sampleRevision] },
      appliedRevisionIdByArticle: { [articles[0].id]: sampleRevision.id },
      slopReportsByArticle: {},
    });

    assert.equal(res.ok, true);
    assert.equal(res.quotaExceeded, true);
    assert.ok(res.error?.includes('轻量模式'));
    assert.equal(setCalls, 2);
    assert.equal(memQuota.store.has(LEGACY_CHECKPOINT_STORAGE_KEY_V6), false);

    const savedRaw = memQuota.store.get(CHECKPOINT_STORAGE_KEY);
    assert.ok(savedRaw);
    const parsed = JSON.parse(savedRaw) as {
      schemaVersion: number;
      revisionsByArticle: Record<string, ArticleRevision[]>;
      articles: SiteArticle[];
    };
    assert.equal(parsed.schemaVersion, CHECKPOINT_SCHEMA_VERSION);
    assert.deepEqual(parsed.revisionsByArticle, {});
    assert.equal(parsed.articles.length, articles.length);
  });

  // 3. Node 无 indexedDB 环境下 storage-idb 应安全退化零抛错
  const idbSave = await saveRevisionsToIdb({ [articles[0].id]: [sampleRevision] });
  assert.equal(idbSave.ok, false);
  assert.equal(idbSave.error, 'indexedDB unavailable');
  assert.equal(await loadRevisionsFromIdb(), null);
  await clearSiteGardenerIdb();
});

test('M1 · runPaChat 在 mock fetch 返回 HTTP 502 + JSON usage 时应补记 Token 账本并平滑降级离线引擎', async () => {
  const articles = createInitialSampleArticles();
  const cycle1 = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  const mem = createMemoryStorage();
  const originalFetch = globalThis.fetch;

  await withMockLocalStorage(mem.storage, async () => {
    clearAiUsageStore();
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          ok: false,
          error: 'MODEL_OUTPUT_TRUNCATED：模型输出截断',
          providerLabel: 'OpenAI',
          model: 'gpt-6.3-astra',
          elapsedMs: 520,
          usage: {
            promptTokens: 840,
            completionTokens: 260,
            totalTokens: 1100,
            reasoningTokens: 120,
            reported: true,
          },
        }),
        {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        },
      )) as typeof fetch;

    try {
      const res = await runPaChat({
        message: '/brief',
        command: '/brief',
        history: [],
        cycle: 1,
        currentDay: 0,
        goal: DEFAULT_GOAL_SPEC,
        guardrails: DEFAULT_GUARDRAILS,
        articles,
        proposals: cycle1.proposals,
        lessons: [],
        memoryLog: [],
        reminders: [],
        crossPostReports: {},
        llmConfig: {
          mode: 'auto',
          serverAvailable: true,
          serverProvider: 'openai',
          serverProviderLabel: 'OpenAI',
          serverModel: 'gpt-6.3-astra',
          customApiKey: '',
          customBaseUrl: '',
          customModel: '',
        },
      });

      assert.equal(res.usedLiveLlm, false);
      assert.equal(res.modelName, 'deterministic-pa');
      assert.ok(res.reply.includes('站点健康度'));
      assert.ok(res.fallbackNotice?.includes('MODEL_OUTPUT_TRUNCATED'));

      const usageStore = loadAiUsageStore();
      assert.equal(usageStore.records.length, 1);
      assert.equal(usageStore.records[0].action, 'pa-chat');
      assert.equal(usageStore.records[0].model, 'gpt-6.3-astra');
      assert.equal(usageStore.records[0].promptTokens, 840);
      assert.equal(usageStore.records[0].completionTokens, 260);
      assert.equal(usageStore.records[0].totalTokens, 1100);
      assert.equal(usageStore.records[0].reasoningTokens, 120);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

// ============================================================================
// M2：长文全覆盖审校、共编保护、Markdown 防 XSS 与流式工具协议
// ============================================================================

test('M2 · splitMarkdownIntoReviewChunks 应对 36KB 真实长文与含代码块伪标题超长文无损分片且 <= 4 片', () => {
  // 1. 真实仓库 36KB 长文 dissolving-the-intelligence-filter.md
  const rawMd = readFileSync(
    join(process.cwd(), 'content', 'posts', 'dissolving-the-intelligence-filter.md'),
    'utf8',
  );
  const parsed = parseMarkdownDocument(rawMd);
  const realChunks = splitMarkdownIntoReviewChunks(parsed.body, 10_000, 4);

  assert.ok(realChunks.length >= 2 && realChunks.length <= 4);
  assert.equal(realChunks.map((c) => c.text).join(''), parsed.body);
  assert.equal(realChunks[0].startOffset, 0);
  assert.equal(realChunks[realChunks.length - 1].endOffset, parsed.body.length);
  for (let i = 0; i < realChunks.length; i += 1) {
    assert.equal(
      parsed.body.slice(realChunks[i].startOffset, realChunks[i].endOffset),
      realChunks[i].text,
    );
    if (i > 0) {
      assert.equal(realChunks[i].startOffset, realChunks[i - 1].endOffset);
    }
  }

  // 2. 构造含代码块内部 ## 注释的超长文（> 45,000 字符），验证不误切代码块且最多 4 片无损拼接
  const codeBlockWithFakeHeading = [
    '```bash',
    '## FAKE_CODE_COMMENT_HEADING',
    'echo "inside fenced code"',
    '```',
  ].join('\n');
  const fillerPara = '这是一段用于测试长文均衡归并与章节切分的真实感中文段落。'.repeat(380);
  const syntheticHugeBody = [
    '导言段落说明本文的核心论题。',
    '## 一、背景与代码块',
    codeBlockWithFakeHeading,
    fillerPara,
    '## 二、中段展开',
    fillerPara,
    '## 三、案例分析',
    fillerPara,
    '## 四、结构反思',
    fillerPara,
    '## 五、终章收束',
    fillerPara,
    '文章最末尾的终结句标记。',
  ].join('\n\n');

  assert.ok(syntheticHugeBody.length > 45_000);
  const hugeChunks = splitMarkdownIntoReviewChunks(syntheticHugeBody, 10_000, 4);
  assert.ok(hugeChunks.length <= 4);
  assert.equal(hugeChunks.map((c) => c.text).join(''), syntheticHugeBody);
  assert.equal(
    hugeChunks.some((c) => c.heading.includes('FAKE_CODE_COMMENT_HEADING')),
    false,
  );
  assert.ok(hugeChunks[hugeChunks.length - 1].text.includes('文章最末尾的终结句标记。'));
});

test('M2 · buildPublishReviewBodyExcerpt 应对超 20,000 字长文保留首部、中段 TODO/空章节与真实结尾且 <= 14,500 字', () => {
  const headMarker = '【首部唯一开篇锚点】本文开篇先交代问题边界与写作缘起。';
  const midTodoMarker = '中段案例的数据口径尚未核实，具体百分比 TODO 待补充完成后再定稿。';
  const tailMarker = '【真实结尾唯一收束段】回到最初的提问，只有把节奏与判断权留在手中，写作才不会失真。';

  const longSectionA = '前段详述系统演进的观察与案例细节，每一步都有据可查。'.repeat(460);
  const longSectionB = '后段继续展开方法论对比与长期复盘，确保论证扎实闭环。'.repeat(460);

  const body = [
    headMarker,
    '## 一、问题起点',
    longSectionA,
    '## 二、中段待补空章节',
    '略写几字。',
    '## 三、中段实验记录',
    midTodoMarker,
    '## 四、完整收尾分析',
    longSectionB,
    tailMarker,
  ].join('\n\n');

  assert.ok(body.length > 20_000);

  const syntheticArticle: SiteArticle = {
    id: 'long-draft-excerpt-test',
    slug: 'long-draft-excerpt-test',
    filePath: '00-Inbox/long-draft.md',
    location: 'inbox',
    frontmatter: {
      title: '超长文摘录测试稿',
      date: '2026-12-25',
      description: '用于验证长文结构化摘录',
      category: '格物',
      tags: ['系统与反馈'],
      draft: true,
    },
    body,
    originalAnchors: [],
    baselineWordCount: body.replace(/\s+/g, '').length,
  };

  const facts = collectPublishCheckFacts({
    article: syntheticArticle,
    allArticles: [syntheticArticle],
    guardrails: DEFAULT_GUARDRAILS,
  });
  assert.ok(facts.placeholders.length >= 1);
  assert.ok(facts.emptyOrThinSections.some((s) => s.heading.includes('中段待补空章节')));

  const excerpt = buildPublishReviewBodyExcerpt(body, facts, 14_500);
  assert.ok(excerpt.length <= 14_500);
  assert.ok(excerpt.includes(headMarker));
  assert.ok(excerpt.includes('中段待补空章节'));
  assert.ok(excerpt.includes(midTodoMarker));
  assert.ok(excerpt.includes(tailMarker));
});

test('M2 · detectManualEditConflicts 与护栏 protectedManualQuotes 应阻断未授权覆写手改句并放行授权批注', () => {
  const baseBody = [
    '第一段保持原始基线表述。',
    '',
    '第二段是需要打磨的原句。',
    '',
    '第三段结尾叙述。',
  ].join('\n');

  const manualQuote = '这是站主亲手改写并要求重点保留的第二段关键表达。';
  const userEditedBody = baseBody.replace('第二段是需要打磨的原句。', manualQuote);
  const overwrittenCandidate = userEditedBody.replace(
    manualQuote,
    '这是候选提案在未保持原句情况下替换后的第二段完整新表达。',
  );

  // 1. detectManualEditConflicts：未授权覆写时检出冲突
  const conflictRes = detectManualEditConflicts({
    baseBody,
    userEditedBody,
    candidateBody: overwrittenCandidate,
    protectedQuotes: [manualQuote],
  });
  assert.equal(conflictRes.hasConflict, true);
  assert.ok(conflictRes.overwrittenQuotes.includes(manualQuote));

  // 2. 放入 allowedModifiedQuotes 授权范围后放行
  const allowedRes = detectManualEditConflicts({
    baseBody,
    userEditedBody,
    candidateBody: overwrittenCandidate,
    protectedQuotes: [manualQuote],
    allowedModifiedQuotes: [manualQuote],
  });
  assert.equal(allowedRes.hasConflict, false);
  assert.equal(allowedRes.overwrittenQuotes.length, 0);

  // 3. verifyProposalWithGuardrails({ protectedManualQuotes })：未授权触发 SCOPE_DRIFT，授权批注放行
  const article: SiteArticle = {
    id: 'coedit-guard-test',
    slug: 'coedit-guard-test',
    filePath: 'content/posts/coedit-guard-test.md',
    location: 'published',
    frontmatter: {
      title: '共编保护测试',
      date: '2026-12-20',
      description: '共编手改保护验证摘要。',
      category: '格物',
      tags: ['人机与组织'],
      draft: false,
    },
    body: userEditedBody,
    originalAnchors: [],
    baselineWordCount: userEditedBody.replace(/\s+/g, '').length,
  };

  const blocked = verifyProposalWithGuardrails({
    original: article,
    proposedFrontmatter: article.frontmatter,
    proposedBody: overwrittenCandidate,
    allArticles: [article],
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'voice-polish',
    protectedManualQuotes: [manualQuote],
  });
  assert.equal(blocked.passed, false);
  assert.ok(
    blocked.violations.some(
      (v) => v.code === 'SCOPE_DRIFT' && v.severity === 'block' && v.rule === 'protect_manual_edits = true',
    ),
  );

  const authorizedAnnotation: InlineAnnotation = {
    id: 'ann-auth-1',
    articleId: article.id,
    revisionId: 'v1',
    locationLabel: '正文第 2 段',
    quote: manualQuote,
    comment: '授权按新思路改写这句',
  };
  const passed = verifyProposalWithGuardrails({
    original: article,
    proposedFrontmatter: article.frontmatter,
    proposedBody: overwrittenCandidate,
    allArticles: [article],
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'voice-polish',
    annotations: [authorizedAnnotation],
    protectedManualQuotes: [manualQuote],
  });
  assert.equal(passed.passed, true);
  assert.equal(
    passed.violations.some((v) => v.code === 'SCOPE_DRIFT'),
    false,
  );
});

test('M2 · renderPaMarkdown 应正确渲染代码块、表格、引用与安全链接，并 100% 逃逸拦截 XSS', () => {
  const md = [
    '## 审校汇总',
    '',
    '> 保持平实克制，不做无根据的断言。',
    '',
    '| 指标 | 数值 |',
    '| --- | ---: |',
    '| 健康度 | **98** |',
    '',
    '```ts',
    'const tag = "<script>alert(1)</script>";',
    '```',
    '',
    '站内参考：[秉性如何形成](/posts/how-disposition-forms/)，外部文档：[惚恍主页](https://tzujan.me/about)。',
    '',
    '恶意注入：<script>alert(1)</script> [点我](javascript:alert(1)) [载荷](data:text/html,<script>alert(1)</script>) [协议相对](//evil.example/x)',
  ].join('\n');

  const html = renderPaMarkdown(md);

  // 正常富文本结构
  assert.ok(html.includes('<h2>审校汇总</h2>'));
  assert.ok(html.includes('<blockquote><p>保持平实克制，不做无根据的断言。</p></blockquote>'));
  assert.ok(html.includes('<div class="sg-pa-table-wrap"><table><thead><tr><th>指标</th><th>数值</th></tr></thead><tbody><tr><td>健康度</td><td><strong>98</strong></td></tr></tbody></table></div>'));
  assert.ok(html.includes('<pre><code>const tag = &quot;&lt;script&gt;alert(1)&lt;/script&gt;&quot;;</code></pre>'));
  assert.ok(html.includes('<a href="/posts/how-disposition-forms/">秉性如何形成</a>'));
  assert.ok(
    html.includes('<a href="https://tzujan.me/about" target="_blank" rel="noopener noreferrer">惚恍主页</a>'),
  );

  // 100% 逃逸与协议拦截防 XSS
  assert.equal(html.includes('<script'), false);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.equal(/href\s*=\s*"javascript:/i.test(html), false);
  assert.equal(/href\s*=\s*"data:/i.test(html), false);
  assert.equal(/href\s*=\s*"\/\//i.test(html), false);
  assert.equal(html.includes('javascript:alert'), false);
});

test('M2 · buildSlimPaSiteSnapshot 体积应严格 < 8KB 且 executePaClientTool 应准确执行 L0 只读工具', async () => {
  const realPosts = buildArticlesFromRealCorpus(loadRealRepoRawPosts(), { includeDemoDrafts: true });
  const cycle1 = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles: realPosts,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  const reminders: LongTermReminder[] = [
    {
      id: 'rem-1',
      title: '每次发长文前检查 description 与配图',
      cadence: '每次发文前',
      status: 'active',
      createdAt: '2026-12-24T00:00:00.000Z',
      source: 'slash',
    },
  ];

  // 1. 真实全站快照体积 < 8192 字节
  const snapshot = buildSlimPaSiteSnapshot({
    cycle: 1,
    currentDay: 0,
    goal: DEFAULT_GOAL_SPEC,
    guardrails: DEFAULT_GUARDRAILS,
    articles: realPosts,
    proposals: cycle1.proposals,
    lessons: [],
    reminders,
    sessionSummary: '讨论了全站巡检与草稿完整性检查。',
  });
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
  assert.ok(bytes < 8192, `expected slim snapshot < 8192 bytes, got ${bytes}`);

  // 2. 多篇压测：超过 7800 字节门禁时自动触发文章目录裁剪（截断至 <= 30 篇）
  const manyArticles: SiteArticle[] = Array.from({ length: 45 }, (_v, idx) => ({
    ...realPosts[0],
    id: `stress-post-${idx}`,
    slug: `stress-post-${idx}`,
    frontmatter: {
      ...realPosts[0].frontmatter,
      title: `文章标题_${idx}_SiteGardener`,
    },
  }));
  const stressSnap = buildSlimPaSiteSnapshot({
    cycle: 1,
    currentDay: 0,
    goal: DEFAULT_GOAL_SPEC,
    guardrails: DEFAULT_GUARDRAILS,
    articles: manyArticles,
    proposals: cycle1.proposals,
    lessons: [],
    reminders,
  });
  const stressBytes = new TextEncoder().encode(JSON.stringify(stressSnap)).byteLength;
  assert.ok(Array.isArray(stressSnap.articles) && stressSnap.articles.length <= 30);
  assert.ok(stressBytes < 8192, `expected stress slim snapshot < 8192 bytes, got ${stressBytes}`);

  // 3. executePaClientTool 验证 L0 工具：read_article_section / search_site_posts / get_site_health
  const sampleArticles = createInitialSampleArticles();
  const sampleCycle = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles: sampleArticles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  const deps = {
    articles: sampleArticles,
    proposals: sampleCycle.proposals,
    lessons: [],
    guardrails: DEFAULT_GUARDRAILS,
    memoryLog: [],
    llmConfig: {
      mode: 'offline' as const,
      serverAvailable: false,
      serverProvider: 'offline',
      serverProviderLabel: '本地规则引擎',
      serverModel: 'deterministic-engine',
      customApiKey: '',
      customBaseUrl: '',
      customModel: '',
    },
    slopReportsByArticle: {},
    publishReviewsByArticle: {},
    crossPostReportsByArticle: {},
  };

  const secRes = await executePaClientTool(
    {
      name: 'read_article_section',
      arguments: { articleId: 'how-disposition-forms', heading: '往后的事' },
    },
    deps,
  );
  assert.equal(secRes.ok, true);
  assert.equal(secRes.data.articleId, 'how-disposition-forms');
  assert.ok(String(secRes.data.matchedHeading).includes('往后的事'));
  assert.ok(String(secRes.data.excerpt).includes('熬了一个晚上'));

  const missingSecRes = await executePaClientTool(
    { name: 'read_article_section', arguments: { articleId: 'non-existent-slug' } },
    deps,
  );
  assert.equal(missingSecRes.ok, false);

  const searchRes = await executePaClientTool(
    { name: 'search_site_posts', arguments: { query: '泡沫破裂', location: 'published' } },
    deps,
  );
  assert.equal(searchRes.ok, true);
  const results = searchRes.data.results as Array<{ articleId: string }>;
  assert.ok(results.length >= 1);
  assert.ok(results.some((r) => r.articleId === 'industrial-revolution-information'));

  const healthRes = await executePaClientTool(
    { name: 'get_site_health', arguments: { includeIssues: true } },
    deps,
  );
  assert.equal(healthRes.ok, true);
  assert.ok(typeof healthRes.data.score === 'number' && healthRes.data.score < 90);
  assert.ok(Number(healthRes.data.brokenLinkCount) >= 1);
  assert.ok(Number(healthRes.data.legacyDomainCount) >= 1);
  assert.ok(Array.isArray(healthRes.data.issues) && healthRes.data.issues.length >= 2);
});

test('M2 · buildUpstreamStreamBody 模型路由与 convertToolCallToActionCard 危险工具拦截', () => {
  const sampleMessages = [{ role: 'user', content: '汇报站点现状' }];

  // 1. 推理模型（gpt-6 / o3）：传 reasoning_effort + max_completion_tokens，绝不含 temperature
  const reasoningBody = buildUpstreamStreamBody({
    model: 'gpt-6.3-astra',
    messages: sampleMessages,
    effort: 'medium',
    maxTokens: 2048,
  });
  assert.equal(reasoningBody.stream, true);
  assert.equal(reasoningBody.reasoning_effort, 'medium');
  assert.equal(reasoningBody.max_completion_tokens, 2048);
  assert.equal('temperature' in reasoningBody, false);
  assert.equal('max_tokens' in reasoningBody, false);
  assert.deepEqual(reasoningBody.stream_options, { include_usage: true });
  assert.ok(Array.isArray(reasoningBody.tools));

  // 2. 常规模型（kimi / deepseek）：传 temperature + max_tokens，绝不含 reasoning_effort
  const regularBody = buildUpstreamStreamBody({
    model: 'kimi-k2-turbo-preview',
    messages: sampleMessages,
    effort: 'high',
    maxTokens: 2048,
    includeStreamOptions: false,
    allowTools: false,
  });
  assert.equal(regularBody.stream, true);
  assert.equal(regularBody.temperature, 0.3);
  assert.equal(regularBody.max_tokens, 2048);
  assert.equal('reasoning_effort' in regularBody, false);
  assert.equal('max_completion_tokens' in regularBody, false);
  assert.equal('stream_options' in regularBody, false);
  assert.equal('tools' in regularBody, false);

  // 3. convertToolCallToActionCard：拦截危险或非白名单工具名与缺参调用
  assert.equal(
    convertToolCallToActionCard({ name: 'exec_shell', arguments: { cmd: 'rm -rf /' } }),
    null,
  );
  assert.equal(
    convertToolCallToActionCard({ name: 'delete_github_repo', arguments: {} }),
    null,
  );
  assert.equal(
    convertToolCallToActionCard({ name: 'read_article_section', arguments: { articleId: 'a' } }),
    null,
  );
  assert.equal(
    convertToolCallToActionCard({ name: 'propose_article_patch', arguments: { articleId: 'a' } }),
    null,
  );

  // 4. 合法 L2 工具转为 status: 'pending' 的结构化审批卡片
  const patchCard = convertToolCallToActionCard(
    {
      name: 'propose_article_patch',
      arguments: {
        articleId: 'ai-wave-notes',
        instruction: '补齐克制摘要并修正笔误',
        label: '修复笔误与摘要',
      },
    },
    0,
  );
  assert.ok(patchCard);
  assert.equal(patchCard.kind, 'propose_article_patch');
  assert.equal(patchCard.status, 'pending');
  assert.equal(patchCard.label, '修复笔误与摘要');
  assert.equal(patchCard.payload.articleId, 'ai-wave-notes');

  const reminderCard = convertToolCallToActionCard(
    {
      name: 'add_reminder',
      arguments: {
        reminderTitle: '发长文前检查题图',
        reminderCadence: '每次发文前',
      },
    },
    1,
  );
  assert.ok(reminderCard);
  assert.equal(reminderCard.kind, 'add_reminder');
  assert.equal(reminderCard.status, 'pending');
  assert.equal(reminderCard.payload.reminderCadence, '每次发文前');
});

// ============================================================================
// M3 / M4：Draft PR 安全门禁、双态鉴权插槽、Patrol 验签与 D1 SQL 建表校验
// ============================================================================

test('M3 · validatePrFilePaths 安全白名单门禁与 buildDraftPrPreview 规范生成', () => {
  // 1. 合法路径放行：content/posts/*.md 与 .sitegardener/*
  const validRes = validatePrFilePaths([
    { path: 'content/posts/foo.md', content: '# Foo\n\n正文内容。', summary: '修订正文' },
    { path: '.sitegardener/LESSONS.md', content: '# LESSONS\n\n- 保持克制', summary: '沉淀规则' },
  ]);
  assert.equal(validRes.ok, true);
  assert.equal(validRes.normalizedFiles.length, 2);
  assert.ok(validRes.totalBytes > 0);

  // 2. 危险与越权路径 100% 拒绝
  const forbiddenPaths = [
    '../.github/workflows/deploy.yml',
    '.github/workflows/deploy.yml',
    'src/worker.ts',
    'wrangler.jsonc',
    'package.json',
    '/etc/passwd',
    'content/posts/../../secret.md',
    'content/posts/not-markdown.txt',
  ];
  for (const badPath of forbiddenPaths) {
    const res = validatePrFilePaths([{ path: badPath, content: 'hack' }]);
    assert.equal(res.ok, false, `expected path to be rejected: ${badPath}`);
  }

  // 3. 重名文件拒绝
  const dupRes = validatePrFilePaths([
    { path: 'content/posts/foo.md', content: 'v1' },
    { path: 'content/posts/foo.md', content: 'v2' },
  ]);
  assert.equal(dupRes.ok, false);
  assert.ok(dupRes.error?.includes('重复'));

  // 4. 超过 10 个文件拒绝
  const tooManyFiles = Array.from({ length: 11 }, (_v, i) => ({
    path: `content/posts/post-${i}.md`,
    content: 'ok',
  }));
  const tooManyRes = validatePrFilePaths(tooManyFiles);
  assert.equal(tooManyRes.ok, false);
  assert.ok(tooManyRes.error?.includes('10'));

  // 5. 超过 512KB（512,000 字节）拒绝
  const oversizeRes = validatePrFilePaths([
    { path: 'content/posts/huge.md', content: 'a'.repeat(512_001) },
  ]);
  assert.equal(oversizeRes.ok, false);
  assert.ok(oversizeRes.error?.includes('512000'));

  // 6. buildDraftPrPreview 生成合规 sitegardener/ 分支名与内嵌护栏报告的 bodyMarkdown
  const preview = buildDraftPrPreview({
    action: 'create-draft-pr',
    title: '修订《秉性如何形成》摘要与规则',
    slug: 'how-disposition-forms',
    summary: '补齐摘要并同步一条已回归校验的写作规则。',
    guardrailSummary: '全部 11 项确定性护栏检查通过（0 阻断、0 越界漂移）。',
    now: '2026-12-25T08:30:00.000Z',
    files: [
      { path: 'content/posts/how-disposition-forms.md', content: '正文', summary: '更新摘要' },
      { path: '.sitegardener/LESSONS.md', content: '# LESSONS', summary: '新增 L-01' },
    ],
  });
  assert.equal(preview.branchName, 'sitegardener/how-disposition-forms-20261225-083000');
  assert.equal(preview.baseBranch, 'main');
  assert.ok(preview.commitMessage.includes('sitegardener'));
  assert.ok(preview.bodyMarkdown.includes('全部 11 项确定性护栏检查通过'));
  assert.ok(preview.bodyMarkdown.includes('`content/posts/how-disposition-forms.md`'));
  assert.ok(preview.bodyMarkdown.includes('`.sitegardener/LESSONS.md`'));
});

test('M3/M4 · resolveActorContext 双态鉴权插槽与 Patrol HMAC-SHA256 签名验签', async () => {
  const baseEnv: WorkerEnv = {
    ASSETS: {
      fetch: async () => new Response('ok'),
    },
    SITEGARDENER_WRITE_SECRET: 'sg-owner-secret-2026',
  };

  // 1. 匿名访客：demo 模式，GitHub 与 D1 双写权关闭
  const anonActor = resolveActorContext(new Request('https://tzujan.me/api/sitegardener'), baseEnv);
  assert.equal(anonActor.mode, 'demo');
  assert.equal(anonActor.canWriteGithub, false);
  assert.equal(anonActor.canWriteDb, false);
  assert.equal(anonActor.hasCustomGithubToken, false);
  assert.equal(anonActor.authEnabled, false);

  // 2. 正确 x-sitegardener-secret：解锁 owner 与双写权
  const ownerActor = resolveActorContext(
    new Request('https://tzujan.me/api/sitegardener', {
      headers: { 'x-sitegardener-secret': 'sg-owner-secret-2026' },
    }),
    baseEnv,
  );
  assert.equal(ownerActor.mode, 'owner');
  assert.equal(ownerActor.canWriteGithub, true);
  assert.equal(ownerActor.canWriteDb, true);

  // 3. 错误 x-sitegardener-secret：拒绝提权
  const wrongSecretActor = resolveActorContext(
    new Request('https://tzujan.me/api/sitegardener', {
      headers: { 'x-sitegardener-secret': 'wrong-secret' },
    }),
    baseEnv,
  );
  assert.equal(wrongSecretActor.mode, 'demo');
  assert.equal(wrongSecretActor.canWriteGithub, false);
  assert.equal(wrongSecretActor.canWriteDb, false);

  // 4. 访客仅自带 x-github-token：开放 canWriteGithub 但绝不开放 canWriteDb
  const byoTokenActor = resolveActorContext(
    new Request('https://tzujan.me/api/sitegardener', {
      headers: { 'x-github-token': 'ghp_visitor_custom_token_123' },
    }),
    { ...baseEnv, OWNER_GITHUB_ID: '123456' },
  );
  assert.equal(byoTokenActor.mode, 'demo');
  assert.equal(byoTokenActor.canWriteGithub, true);
  assert.equal(byoTokenActor.canWriteDb, false);
  assert.equal(byoTokenActor.hasCustomGithubToken, true);
  assert.equal(byoTokenActor.authEnabled, true);

  // 5. Patrol HMAC-SHA256 签名与验签
  const payload = JSON.stringify({ runId: 'patrol-1', healthScore: 98, issueCount: 0 });
  const secret = 'patrol-hmac-secret-xyz';
  const signature = await signHmacPayload(payload, secret);

  assert.match(signature, /^sha256=[0-9a-f]{64}$/);
  assert.equal(await verifyHmacSignature(payload, signature, secret), true);
  assert.equal(await verifyHmacSignature(payload, signature.slice(7), secret), true);

  // 篡改载荷 / 错误密钥 / 格式错误签名 100% 拒绝
  assert.equal(await verifyHmacSignature(`${payload} `, signature, secret), false);
  assert.equal(await verifyHmacSignature(payload, signature, 'wrong-patrol-secret'), false);
  assert.equal(await verifyHmacSignature(payload, '', secret), false);
  assert.equal(await verifyHmacSignature(payload, 'sha256=deadbeef', secret), false);
  assert.equal(await verifyHmacSignature(payload, `sha256=${'z'.repeat(64)}`, secret), false);
});

test('M4 · D1 初始化脚本 0001_sitegardener_init.sql 应无错建出 7 张核心表并生效外键级联约束', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const migrationSql = readFileSync(
    join(process.cwd(), 'migrations', '0001_sitegardener_init.sql'),
    'utf8',
  );

  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(migrationSql);

    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as Array<{ name: string }>;
    const tableNames = rows.map((r) => r.name);

    assert.deepEqual(tableNames, [
      'inbox_items',
      'inspection_runs',
      'pa_messages',
      'pa_sessions',
      'rate_limits',
      'reminders',
      'usage_events',
    ]);

    // 验证外键阻断孤儿消息写入
    assert.throws(() => {
      db.prepare(
        `INSERT INTO pa_messages (id, session_id, role, content, created_at)
         VALUES ('m-orphan', 'non-existent-session', 'user', 'hello', '2026-12-25T00:00:00Z')`,
      ).run();
    });

    // 验证合法会话写入 + ON DELETE CASCADE 级联清理消息
    db.prepare(
      `INSERT INTO pa_sessions (id, title, created_at, updated_at)
       VALUES ('s-1', '测试会话', '2026-12-25T00:00:00Z', '2026-12-25T00:00:00Z')`,
    ).run();
    db.prepare(
      `INSERT INTO pa_messages (id, session_id, role, content, created_at)
       VALUES ('m-1', 's-1', 'user', '巡检现状', '2026-12-25T00:00:01Z')`,
    ).run();
    db.prepare("DELETE FROM pa_sessions WHERE id = 's-1'").run();
    const remainMessages = db
      .prepare("SELECT COUNT(*) AS cnt FROM pa_messages WHERE session_id = 's-1'")
      .get() as { cnt: number };
    assert.equal(remainMessages.cnt, 0);

    // 验证 inbox_items -> inspection_runs 外键约束
    assert.throws(() => {
      db.prepare(
        `INSERT INTO inbox_items (id, run_id, proposal_key, article_id, category, title, created_at, updated_at)
         VALUES ('inb-orphan', 'missing-run', 'k1', 'a1', 'link-integrity', '孤儿条目', '2026-12-25T00:00:00Z', '2026-12-25T00:00:00Z')`,
      ).run();
    });
  } finally {
    db.close();
  }
});

test('契约单一真源：.sitegardener/LESSONS.md 与 GUARDRAILS.json 可精准解析且在全站真文章上 0 误伤', () => {
  const lessonsMd = readFileSync(join(process.cwd(), '.sitegardener', 'LESSONS.md'), 'utf8');
  const guardrailsJson = readFileSync(
    join(process.cwd(), '.sitegardener', 'GUARDRAILS.json'),
    'utf8',
  );

  const parsedLessons = parseLessonsMarkdown(lessonsMd);
  assert.ok(parsedLessons.length >= 19, `应解析出全部 19 条以上规则，实际 ${parsedLessons.length}`);
  assert.ok(parsedLessons.every((l) => l.status === 'confirmed'));
  assert.ok(parsedLessons.some((l) => l.id === 'L-05' && (l.bannedTerms?.length ?? 0) >= 7));
  assert.ok(parsedLessons.some((l) => l.id === 'L-12' && l.bannedTerms?.includes('入站体检')));
  assert.ok(parsedLessons.some((l) => l.id === 'L-14' && Boolean(l.allowedPattern)));
  assert.ok(parsedLessons.some((l) => l.id === 'L-19' && l.scope === 'global'));

  const guardrails = parseGuardrailsContractJson(guardrailsJson, DEFAULT_GUARDRAILS);
  assert.equal(guardrails.controlledTags?.length, 11);
  assert.deepEqual(guardrails.recommendedDescriptionLength, { min: 65, max: 100 });
  assert.deepEqual(guardrails.recommendedTagsRange, { min: 2, max: 4 });
  assert.ok((guardrails.knownTypos?.length ?? 0) >= 5);

  const postsDir = join(process.cwd(), 'content', 'posts');
  const rawPosts = readdirSync(postsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((fileName) => ({
      fileName,
      rawMarkdown: readFileSync(join(postsDir, fileName), 'utf8'),
    }));
  const realArticles = buildArticlesFromRealCorpus(rawPosts, { includeDemoDrafts: false });
  const published = realArticles.filter((a) => a.location === 'published');

  // 1. 全量仓库规则 + 护栏扫描真实文章应 0 error / 0 warn
  const health = scanSiteHealth(published, guardrails, parsedLessons);
  assert.equal(health.score, 100);
  assert.equal(health.clicheCount, 0);
  assert.equal(health.typoCount, 0);

  // 2. 全量确定性长期品味参考提示在现有 15 篇真文章上应 0 误报
  for (const art of published) {
    const hints = auditPostStyleHints(art, guardrails);
    assert.deepEqual(hints, [], `《${art.frontmatter.title}》不应产生品味误报：${JSON.stringify(hints)}`);
  }

  // 3. 含所有程序化禁词的规则对 15 篇已发布真文章均保持 0 误伤
  for (const lesson of parsedLessons) {
    if (!lesson.bannedTerms?.length) continue;
    const reg = buildDeterministicRuleRegression({
      candidateRule: lesson.rule,
      scope: lesson.scope,
      explicitTerms: lesson.bannedTerms,
      existingLessons: [],
      publishedArticles: published,
    });
    assert.equal(reg.verdict, 'pass', `规则 ${lesson.id} 应通过 0 误伤回归，实际：${reg.summary}`);
  }
});

test('mergeRepoLessons 无损合入去重 + buildDefaultLiveReminders 提供 3 条发布前基线提醒', () => {
  const repoLessons = parseLessonsMarkdown(
    readFileSync(join(process.cwd(), '.sitegardener', 'LESSONS.md'), 'utf8'),
  );
  const userCustom: LessonItem[] = [
    {
      id: 'L-01',
      scope: 'global',
      status: 'confirmed',
      rule: '用户保留的自定义 L-01 规则',
      addedCycle: 2,
      hitCount: 3,
    },
    {
      id: 'L-99',
      scope: 'voice-polish',
      status: 'confirmed',
      rule: '用户独立新增的额外偏好',
      addedCycle: 3,
      hitCount: 1,
    },
  ];
  const merged = mergeRepoLessons(userCustom, repoLessons);
  assert.equal(merged.lessons[0].rule, '用户保留的自定义 L-01 规则');
  assert.ok(merged.lessons.some((l) => l.id === 'L-99'));
  assert.equal(merged.addedCount, repoLessons.length - 1);

  const reminders = buildDefaultLiveReminders();
  assert.equal(reminders.length, 3);
  assert.ok(reminders.every((r) => r.status === 'active' && Boolean(r.cadence)));

  // 已有用户提醒时无损合入 3 条默认提醒且重复合并幂等
  const mergedRem1 = mergeDefaultLiveReminders([
    {
      id: 'rem-user-1',
      title: '每次发文前检查是否复用 11 个受控母题标签',
      cadence: '每次发文前',
      status: 'active',
      createdAt: '11:20',
      source: 'pa',
    },
  ]);
  assert.equal(mergedRem1.addedCount, 3);
  assert.equal(mergedRem1.reminders.length, 4);
  assert.equal(mergedRem1.reminders[0].id, 'rem-user-1');
  const mergedRem2 = mergeDefaultLiveReminders(mergedRem1.reminders);
  assert.equal(mergedRem2.addedCount, 0);
  assert.equal(mergedRem2.reminders.length, 4);
});

test('纯正文划词批注锁定 frontmatter 防顺手改摘要，且入站草稿自动体检保留 draft: true', async () => {
  const articles = createInitialSampleArticles();
  const target = articles.find((a) => a.id === 'goal-engineering-draft');
  assert.ok(target);
  assert.equal(target.frontmatter.draft, true);

  // 1. 入站草稿体检补丁默认保留 draft: true（不提前改为 false）
  const scan = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  const prop = scan.proposals.find((p) => p.articleId === target.id);
  assert.ok(prop);
  const latestAttempt = prop.attempts.at(-1);
  assert.ok(latestAttempt);
  assert.equal(latestAttempt.proposedFrontmatter.draft, true);

  // 2. 纯正文划词批注判定与 frontmatter 锁定
  const bodyAnn: InlineAnnotation[] = [
    {
      id: 'ann-body-1',
      articleId: target.id,
      revisionId: 'v2',
      locationLabel: '正文第 1 段',
      quote: '把长期要达到的结果',
      comment: '把这句改得更平实具体一点',
    },
  ];
  assert.equal(isBodyOnlyAnnotationMode(bodyAnn, ''), true);
  assert.equal(isBodyOnlyAnnotationMode(bodyAnn, '同时改一下 description 摘要'), false);
  assert.equal(
    isBodyOnlyAnnotationMode([{ ...bodyAnn[0], locationLabel: '摘要 description' }], ''),
    false,
  );

  const redo = await redoProposalWithFeedback({
    proposal: prop,
    article: {
      ...target,
      frontmatter: latestAttempt.proposedFrontmatter,
      body: latestAttempt.proposedBody,
    },
    allArticles: articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    maxRetries: 1,
    userFeedback: '',
    annotations: bodyAnn,
    llmConfig: {
      mode: 'auto',
      serverAvailable: true,
      serverProvider: 'openai',
      serverProviderLabel: 'OpenAI',
      serverModel: 'gpt-6.3-astra',
      customApiKey: '',
      customBaseUrl: '',
      customModel: '',
    },
    cycle: 1,
    customInvoker: async () => ({
      ok: true,
      model: 'gpt-6.3-astra',
      proposal: {
        summary: '润色第一段并顺手改摘要',
        frontmatterPatch: {
          description: '模型擅自改写的摘要',
          cardLead: '模型擅自新增的导读',
        },
        bodyEdits: [],
      },
    }),
  });
  assert.equal(redo.newAttempts.length, 1);
  assert.equal(
    redo.newAttempts[0].proposedFrontmatter.description,
    latestAttempt.proposedFrontmatter.description,
  );
  assert.equal(
    redo.newAttempts[0].proposedFrontmatter.cardLead,
    latestAttempt.proposedFrontmatter.cardLead,
  );
});

test('extractCandidateTermsFromRule 保留带空格中英文短语不误拆泛词，且 auditPostStyleHints 精准捕获品味偏离', () => {
  const terms = extractCandidateTermsFromRule(
    '避免「随着 AI 发展」「在这个快速变化的时代」等宏观起手，禁用「赋能、底层逻辑」',
  );
  assert.ok(terms.includes('随着 AI 发展'));
  assert.ok(!terms.includes('AI'), '不应将「随着 AI 发展」拆出泛词 AI');
  assert.ok(!terms.includes('随着'), '不应将「随着 AI 发展」拆出泛词 随着');
  assert.ok(terms.includes('赋能') && terms.includes('底层逻辑'));

  const noisyArticle: SiteArticle = {
    id: 'noisy-draft',
    slug: 'noisy-draft',
    filePath: 'content/posts/noisy-draft.md',
    location: 'published',
    originalAnchors: [],
    baselineWordCount: 120,
    frontmatter: {
      title: '测试偏离稿',
      date: '2026-12-25',
      description: '太短的摘要。',
      category: '格物',
      tags: ['随笔'],
      draft: false,
    },
    body: '这是一句“弯引号”测试！\n\n```ts\nconst x = "代码里不误报！";\n```',
  };
  const hints = auditPostStyleHints(noisyArticle, DEFAULT_GUARDRAILS);
  const codes = hints.map((h) => h.code);
  assert.ok(codes.includes('STYLE_UNCONTROLLED_TAG'));
  assert.ok(codes.includes('STYLE_TAGS_COUNT'));
  assert.ok(codes.includes('STYLE_DESC_LENGTH'));
  assert.ok(codes.includes('STYLE_EXCLAMATION_MARK'));
  assert.ok(codes.includes('STYLE_CURLY_QUOTES'));
});

test('Worker 流式工具兼容 omitReasoningEffort 与离线 PA 卡片标题避免双书名号嵌套', () => {
  const compatBody = buildUpstreamStreamBody({
    model: 'gpt-6.3-astra',
    messages: [{ role: 'user', content: '盘点全站规则' }],
    effort: 'low',
    maxTokens: 3072,
    allowTools: true,
    omitReasoningEffort: true,
  });
  assert.equal('reasoning_effort' in compatBody, false);
  assert.equal(compatBody.max_completion_tokens, 3072);
  assert.ok(Array.isArray(compatBody.tools));

  assert.equal(
    shouldUseResponsesApiForStream('gpt-6.3-astra', 'https://api.openai.com/v1', true),
    true,
  );
  assert.equal(
    shouldUseResponsesApiForStream('gpt-6.3-astra', 'https://api.openai.com/v1', false, true),
    true,
  );
  assert.equal(
    shouldUseResponsesApiForStream('gpt-6.3-astra', 'https://api.openai.com/v1', false, false),
    false,
  );
  assert.equal(
    shouldUseResponsesApiForStream('kimi-k2-turbo-preview', 'https://api.moonshot.cn/v1', true),
    false,
  );
  const responsesBody = buildUpstreamResponsesBody({
    model: 'gpt-6.3-astra',
    effort: 'low',
    maxTokens: 4096,
    allowTools: true,
    messages: [
      { role: 'system', content: '站点 PA 提示词' },
      { role: 'user', content: '查健康度' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'get_site_health', arguments: '{}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '{"score":97}' },
    ],
  });
  assert.equal(responsesBody.instructions, '站点 PA 提示词');
  assert.deepEqual(responsesBody.reasoning, { effort: 'low' });
  assert.equal(responsesBody.max_output_tokens, 4096);
  assert.ok(Array.isArray(responsesBody.tools) && responsesBody.tools.length > 0);
  const respInput = responsesBody.input as Array<Record<string, unknown>>;
  assert.equal(respInput.length, 3);
  assert.equal(respInput[1].type, 'function_call');
  assert.equal(respInput[2].type, 'function_call_output');

  const followupPrompt = buildActionCardsSummaryFollowupPrompt([
    {
      id: 'act-1',
      kind: 'add_reminder',
      label: '新增发布前提醒',
      detail: '每次发文前检查 tags 是否在受控词表内',
      status: 'pending',
      payload: { reminderTitle: '检查 tags 是否在受控词表内' },
    },
  ]);
  assert.ok(followupPrompt.includes('尚未执行'));
  assert.ok(followupPrompt.includes('新增发布前提醒'));
  assert.ok(followupPrompt.includes('不要再调用任何工具'));

  const followupResponsesBody = buildUpstreamResponsesBody({
    model: 'gpt-6.3-astra',
    effort: 'low',
    maxTokens: 4096,
    allowTools: false,
    messages: [
      { role: 'system', content: '站点 PA 提示词' },
      { role: 'user', content: '检查《目标工程》并加一条提醒' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_2', type: 'function', function: { name: 'run_publish_review', arguments: '{}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_2', content: '{"issues":2}' },
      { role: 'user', content: followupPrompt },
    ],
  });
  assert.equal('tools' in followupResponsesBody, false);
  assert.equal('tool_choice' in followupResponsesBody, false);
  const followupInput = followupResponsesBody.input as Array<Record<string, unknown>>;
  assert.equal(followupInput.length, 4);
  assert.equal(followupInput[1].type, 'function_call');
  assert.equal(followupInput[2].type, 'function_call_output');
  assert.equal(followupInput[3].role, 'user');

  const customDraft = parseCustomMarkdown(CUSTOM_MARKDOWN_PRESET, 'agent-blog-pitfalls.md');
  const scan = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles: [customDraft],
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  const offlineBrief = buildOfflinePaResponse({
    message: '/brief',
    command: '/brief',
    history: [],
    cycle: 1,
    currentDay: 0,
    goal: DEFAULT_GOAL_SPEC,
    guardrails: DEFAULT_GUARDRAILS,
    articles: [customDraft],
    proposals: scan.proposals,
    lessons: [],
    memoryLog: [],
    reminders: [],
    crossPostReports: {},
    llmConfig: {
      mode: 'offline',
      serverAvailable: false,
      serverProvider: 'offline',
      serverProviderLabel: '本地规则引擎',
      serverModel: 'deterministic-engine',
      customApiKey: '',
      customBaseUrl: '',
      customModel: '',
    },
  });
  const openAction = offlineBrief.actions.find((a) => a.kind === 'open_article');
  assert.ok(openAction);
  assert.ok(!openAction.label.includes('发布前复核：《'), `卡片标题不应出现嵌套书名号：${openAction.label}`);
});

test('PA 工具与权限单一真源注册表：18 项工具互斥分层、disabledTools 端到端裁切与离线过滤', () => {
  // 1. 共享注册表与 Worker 导出严格一致（L0:5 / L1:4 / L2:9 / L3:4）
  assert.equal(PA_TOOL_REGISTRY.length, 18);
  assert.equal(PA_STREAM_TOOLS.length, 18);
  assert.equal(PA_TOOL_REGISTRY.filter((t) => t.tier === 'L0').length, 5);
  assert.equal(PA_TOOL_REGISTRY.filter((t) => t.tier === 'L1').length, 4);
  assert.equal(PA_TOOL_REGISTRY.filter((t) => t.tier === 'L2').length, 9);
  assert.equal(PA_FORBIDDEN_CAPABILITIES.length, 4);
  assert.equal(Object.keys(PA_CLIENT_READ_TOOLS).length, 9);
  assert.equal(PA_ACTION_CARD_TOOLS.size, 9);

  // 2. normalizeDisabledTools 过滤非法/越权名称并去重
  const normalized = normalizeDisabledTools([
    'add_reminder',
    'exec_shell',
    'add_reminder',
    'read_article_section',
    'non_existent',
  ]);
  assert.deepEqual(normalized, ['read_article_section', 'add_reminder']);

  // 3. 上游 Chat Completions 与 Responses API 均严格过滤已禁用工具
  const filteredStream = getEnabledPaStreamTools(['add_reminder', 'read_article_section']);
  assert.equal(filteredStream.length, 16);
  assert.equal(filteredStream.some((t) => t.function.name === 'add_reminder'), false);
  assert.equal(filteredStream.some((t) => t.function.name === 'read_article_section'), false);

  const filteredResponses = getEnabledPaResponsesTools(PA_L2_TOOL_NAMES);
  assert.equal(filteredResponses.length, 9);
  assert.equal(filteredResponses.some((t) => PA_ACTION_CARD_TOOLS.has(t.name)), false);

  const responsesWithDisabled = buildUpstreamResponsesBody({
    model: 'gpt-6.3-astra',
    effort: 'low',
    maxTokens: 2048,
    allowTools: true,
    disabledTools: ['add_reminder'],
    messages: [{ role: 'user', content: '帮我加一条提醒' }],
  });
  const respTools = responsesWithDisabled.tools as Array<{ name: string }>;
  assert.equal(respTools.length, 17);
  assert.equal(respTools.some((t) => t.name === 'add_reminder'), false);

  // 全禁 18 项工具时，上游请求体不包含 tools / tool_choice
  const allDisabledBody = buildUpstreamStreamBody({
    model: 'gpt-6.3-astra',
    effort: 'low',
    maxTokens: 2048,
    allowTools: true,
    disabledTools: PA_TOOL_REGISTRY.map((t) => t.name),
    messages: [{ role: 'user', content: '查状态' }],
  });
  assert.equal('tools' in allDisabledBody, false);
  assert.equal('tool_choice' in allDisabledBody, false);

  // 4. 离线 PA 同样遵守 disabledTools，屏蔽被禁用的 L2 审批卡
  const articles = createInitialSampleArticles();
  const scan = runInspectionCycle({
    cycle: 1,
    currentDay: 0,
    articles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    memoryLog: [],
  });
  const offlineBlocked = buildOfflinePaResponse({
    message: '提醒我每次发文前检查标签',
    command: null,
    history: [],
    cycle: 1,
    currentDay: 0,
    goal: DEFAULT_GOAL_SPEC,
    guardrails: DEFAULT_GUARDRAILS,
    articles,
    proposals: scan.proposals,
    lessons: [],
    memoryLog: [],
    reminders: [],
    crossPostReports: {},
    disabledTools: ['add_reminder'],
    llmConfig: {
      mode: 'offline',
      serverAvailable: false,
      serverProvider: 'offline',
      serverProviderLabel: '本地规则引擎',
      serverModel: 'deterministic-engine',
      customApiKey: '',
      customBaseUrl: '',
      customModel: '',
    },
  });
  assert.equal(offlineBlocked.actions.length, 0);
  assert.ok(offlineBlocked.reply.includes('工具与权限'));
});
