import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  computeUnifiedGitDiff,
  evaluateMemoryCooldown,
  findLegacyDomainUrls,
  formatStandardUnifiedPatch,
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
  DEFAULT_GUARDRAILS,
} from '../src/lib/sitegardener/sample-site.ts';
import {
  parseCustomMarkdown,
  redoProposalWithFeedback,
  runGuardrailStressTest,
  runInspectionCycle,
} from '../src/lib/sitegardener/agent-engine.ts';
import {
  applyStructuredPatch,
  buildSiteReferenceIndex,
  buildWindowedContext,
} from '../src/lib/sitegardener/patcher.ts';
import {
  runDeterministicAiSlopReview,
  verifyAndFilterSlopFlags,
} from '../src/lib/sitegardener/ai-slop-reviewer.ts';
import {
  buildDeterministicPublishReview,
  collectPublishCheckFacts,
} from '../src/lib/sitegardener/publish-reviewer.ts';
import {
  buildDeterministicRuleRegression,
  verifyRuleRegressionHits,
} from '../src/lib/sitegardener/rule-regression.ts';
import {
  buildCrossPostLinkPatches,
  retrieveRelatedPostSections,
  verifyCrossPostInsights,
} from '../src/lib/sitegardener/cross-post.ts';
import {
  appendUsageRecordToStore,
  createEmptyUsageStore,
  formatTokenCount,
  summarizeAiUsage,
  usageActionLabel,
} from '../src/lib/sitegardener/usage.ts';
import {
  buildOfflinePaResponse,
  filterPaSlashCommands,
  inferReminderCadence,
  parsePaSlashCommand,
} from '../src/lib/sitegardener/pa-assistant.ts';
import { DEFAULT_GOAL_SPEC } from '../src/lib/sitegardener/sample-site.ts';
import type { InlineAnnotation, LessonItem, MemoryRecord } from '../src/lib/sitegardener/types.ts';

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
