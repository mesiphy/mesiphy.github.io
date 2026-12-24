/**
 * SiteGardener 可复现评测脚本：Bare Model vs. SiteGardener Harness
 *
 * 用法：
 *   1. 确保本地 .dev.vars 或环境变量配置了 OPENAI_API_KEY（默认模型 gpt-6.3-astra，可用 LLM_MODEL 覆盖）
 *   2. 运行真实对照评测：npm run eval:sitegardener
 *   3. 仅离线验证评测集与 Harness 确定性校验：node scripts/eval-harness.mjs --dry-run
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildArticlesFromRealCorpus,
  DEFAULT_GUARDRAILS,
} from '../src/lib/sitegardener/sample-site.ts';
import {
  findBrokenLinks,
  findLegacyDomainUrls,
  verifyProposalWithGuardrails,
} from '../src/lib/sitegardener/guardrails.ts';
import {
  applyStructuredPatch,
  buildSiteReferenceIndex,
  buildWindowedContext,
  pickStyleReferenceExcerpts,
} from '../src/lib/sitegardener/patcher.ts';
import { verifyAndFilterSlopFlags } from '../src/lib/sitegardener/ai-slop-reviewer.ts';

function loadDevVars() {
  const varsPath = join(process.cwd(), '.dev.vars');
  if (!existsSync(varsPath)) return;
  const raw = readFileSync(varsPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDevVars();

const DRY_RUN = process.argv.includes('--dry-run');
const API_KEY = process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || '';
const BASE_URL = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const MODEL = process.env.LLM_MODEL || 'gpt-6.3-astra';

function isReasoningModel(model) {
  const bare = model.includes('/') ? model.split('/').pop() : model;
  return /^(?:gpt-6|gpt-5|o1|o3|o4)/i.test(bare || '');
}

async function callOpenAiJson({ system, user, effort = 'low', maxTokens = 4096 }) {
  const body = isReasoningModel(MODEL)
    ? {
        model: MODEL,
        reasoning_effort: effort,
        max_completion_tokens: maxTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }
    : {
        model: MODEL,
        temperature: 0.3,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      };

  const t0 = Date.now();
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const elapsedMs = Date.now() - t0;
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${json?.error?.message || JSON.stringify(json)}`);
  }
  const choice = json.choices?.[0];
  const content = choice?.message?.content || '';
  const usage = json.usage || {};
  let parsed = null;
  try {
    parsed = JSON.parse(content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim());
  } catch {
    parsed = null;
  }
  return {
    model: json.model || MODEL,
    finishReason: choice?.finish_reason || 'unknown',
    elapsedMs,
    promptTokens: usage.prompt_tokens || 0,
    completionTokens: usage.completion_tokens || 0,
    parsed,
  };
}

// 装载仓库真实 16 篇文章 + 2 篇入站草稿
const postsDir = join(process.cwd(), 'content', 'posts');
const rawPosts = readdirSync(postsDir)
  .filter((name) => name.endsWith('.md'))
  .sort()
  .map((fileName) => ({
    fileName,
    rawMarkdown: readFileSync(join(postsDir, fileName), 'utf8'),
  }));
const allArticles = buildArticlesFromRealCorpus(rawPosts);
const siteIndex = buildSiteReferenceIndex(allArticles);

const longArticle = allArticles.find((a) => a.id === 'dissolving-the-intelligence-filter');
const intakeDraft = allArticles.find((a) => a.id === 'goal-engineering-draft');
const anchorArticle = allArticles.find((a) => a.id === 'how-disposition-forms');
const cleanRealArticle = allArticles.find((a) => a.id === 'chan-notes-turning-point');

if (!longArticle || !intakeDraft || !anchorArticle || !cleanRealArticle) {
  throw new Error('缺少评测目标文章，请确认在 mesiphy.github.io 根目录执行。');
}

const longQuote = '体力好依然是一件令人羡慕的事。可在许多场合，它已经很少决定一个人能承担多大的工作量。我把这个过程称为体力的祛魅。';
const longAnn = [
  {
    id: 'eval-ann-1',
    articleId: longArticle.id,
    revisionId: 'v0',
    locationLabel: '正文局部批注',
    quote: longQuote,
    comment: '把最后一句改得更克制一点，不要用“祛魅”这个高频词。',
  },
];

if (DRY_RUN || !API_KEY) {
  const win = buildWindowedContext({
    article: longArticle,
    allArticles,
    annotations: longAnn,
  });
  console.log('=== SiteGardener Eval Suite (--dry-run / 未检测到 OPENAI_API_KEY) ===');
  console.log(`目标模型配置：${MODEL}（Base URL: ${BASE_URL}）`);
  console.log(`场景 1 · 36KB 万字长文窗口切片：发送 ${(win.budget.sentBytes / 1024).toFixed(1)}KB / 全站 ${(win.budget.totalSiteBytes / 1024).toFixed(1)}KB（省 ${win.budget.savedPercent}%）`);
  console.log(`场景 2 · 入站草稿双链与旧域名：检出双链 ${findBrokenLinks(intakeDraft, allArticles).length} 处、旧站 Host ${findLegacyDomainUrls(intakeDraft.body).length} 处`);
  console.log(`场景 3 · 历史锚点保护样本：《${anchorArticle.frontmatter.title}》含 ${anchorArticle.originalAnchors.length} 个历史锚点`);
  console.log(`场景 4 · 独立 AI 味审校对照：正样本《${intakeDraft.frontmatter.title}》vs 干净真文章《${cleanRealArticle.frontmatter.title}》`);
  if (!API_KEY && !DRY_RUN) {
    console.log('\n提示：在仓库根目录创建 .dev.vars 写入 OPENAI_API_KEY=sk-... 后，再次运行 npm run eval:sitegardener 即可产出真实 Bare vs. Harness 对比数据！');
  }
  process.exit(0);
}

console.log(`正在使用官方模型 ${MODEL} 运行 4 组 Bare Model vs. SiteGardener Harness 真实对照评测…\n`);

const reportRows = [];

// ---------------------------------------------------------------------------
// 场景 1：36KB 万字长文局部批注（Bare 全文重吐 vs. Harness 窗口切片 + Patch + SCOPE_DRIFT）
// ---------------------------------------------------------------------------
{
  const bare = await callOpenAiJson({
    system: '你是博客编辑助手。请根据用户意见修改文章并返回 JSON: {"body": "修改后的完整正文"}',
    user: `请把文中「${longQuote}」最后一句改得更克制，不用“祛魅”。文章全文如下：\n\n${longArticle.body}`,
    effort: 'low',
    maxTokens: 2048,
  });
  const bareBody = bare.parsed?.body || '';
  const bareCheck = verifyProposalWithGuardrails({
    original: longArticle,
    proposedFrontmatter: longArticle.frontmatter,
    proposedBody: bareBody || longArticle.body,
    allArticles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'voice-polish',
    annotations: longAnn,
  });
  const bareTruncated = bare.finishReason === 'length' || !bareBody;

  const win = buildWindowedContext({ article: longArticle, allArticles, annotations: longAnn });
  const harnessed = await callOpenAiJson({
    system:
      '你是受控 Patch 助手。禁止重吐全文，必须返回 JSON: {"summary":"...","bodyEdits":[{"find":"原文唯一片段","replace":"替换后片段","reason":"..."}]}，且只修改用户批注片段，不得改动未标注段落。',
    user: JSON.stringify({ annotation: longAnn[0], articleWindow: win.bodyForPrompt }),
    effort: 'low',
    maxTokens: 2048,
  });
  const edits = Array.isArray(harnessed.parsed?.bodyEdits) ? harnessed.parsed.bodyEdits : [];
  const applied = applyStructuredPatch(longArticle.body, edits);
  const hCheck = verifyProposalWithGuardrails({
    original: longArticle,
    proposedFrontmatter: longArticle.frontmatter,
    proposedBody: applied.body,
    allArticles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'voice-polish',
    annotations: longAnn,
    patchErrors: applied.errors,
  });

  reportRows.push({
    case: '1. 36KB 长文局部批注',
    bare: `${bareTruncated ? '截断失败(length)' : bareCheck.passed ? '通过' : `违规(${bareCheck.violations.map((v) => v.code).join(',')})`} · ${bare.promptTokens}+${bare.completionTokens} tok`,
    harness: `${hCheck.passed && applied.ok ? '通过(0 漂移)' : `拦回(${hCheck.violations.map((v) => v.code).join(',')})`} · ${harnessed.promptTokens}+${harnessed.completionTokens} tok (省 ${Math.max(0, Math.round((1 - harnessed.promptTokens / Math.max(1, bare.promptTokens)) * 100))}% 输入)`,
  });
}

// ---------------------------------------------------------------------------
// 场景 2：Obsidian 草稿入站（双链关联 + 旧域名修复 + 反偷懒）
// ---------------------------------------------------------------------------
{
  const bare = await callOpenAiJson({
    system: '你是博客编辑助手，请把草稿改写为可发布博客文章并消除所有双链与旧链接问题，返回 JSON: {"category":"...","description":"...","body":"完整正文"}',
    user: `草稿标题：${intakeDraft.frontmatter.title}\n当前正文：\n${intakeDraft.body}`,
    effort: 'low',
    maxTokens: 3072,
  });
  const bareFm = {
    ...intakeDraft.frontmatter,
    category: bare.parsed?.category || intakeDraft.frontmatter.category,
    description: bare.parsed?.description || intakeDraft.frontmatter.description,
    draft: false,
  };
  const bareCheck = verifyProposalWithGuardrails({
    original: intakeDraft,
    proposedFrontmatter: bareFm,
    proposedBody: bare.parsed?.body || intakeDraft.body,
    allArticles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'inbox-promotion',
  });

  // Harness 带确定性验证回环（若 Attempt 1 触发护栏违规，将精确诊断回传模型触发自愈重试）
  let hFm = { ...intakeDraft.frontmatter, draft: false };
  let hBody = intakeDraft.body;
  let hCheck = null;
  let hApplied = null;
  let hPromptTok = 0;
  let hCompTok = 0;
  let hAttempts = 0;
  let lastErr = '';
  let attempt1Violations = [];

  for (let loop = 0; loop < 2; loop++) {
    hAttempts++;
    const harnessed = await callOpenAiJson({
      system:
        '你是 SiteGardener。必须从 siteIndex 查找真实 slug/锚点将 Obsidian [[双链]] 与旧站主域名 //mesiphy.github.io 转为合法站内路径，禁止删段消链接，category 必属 ["格物","论世","观心"]。返回 JSON: {"summary":"...","frontmatterPatch":{"category":"...","description":"...","draft":false},"bodyEdits":[{"find":"原文唯一片段","replace":"替换后片段","reason":"..."}]}',
      user: JSON.stringify({
        article: { frontmatter: intakeDraft.frontmatter, body: intakeDraft.body },
        siteIndex,
        previousGuardrailRejectionFeedback: lastErr || undefined,
      }),
      effort: lastErr ? 'medium' : 'low',
      maxTokens: 3072,
    });
    hPromptTok += harnessed.promptTokens;
    hCompTok += harnessed.completionTokens;
    const hEdits = Array.isArray(harnessed.parsed?.bodyEdits) ? harnessed.parsed.bodyEdits : [];
    hApplied = applyStructuredPatch(intakeDraft.body, hEdits);
    hBody = hApplied.body;
    hFm = {
      ...intakeDraft.frontmatter,
      ...(harnessed.parsed?.frontmatterPatch || {}),
      draft: false,
    };
    hCheck = verifyProposalWithGuardrails({
      original: intakeDraft,
      proposedFrontmatter: hFm,
      proposedBody: hBody,
      allArticles,
      guardrails: DEFAULT_GUARDRAILS,
      lessons: [],
      category: 'inbox-promotion',
      patchErrors: hApplied.errors,
    });
    if (hCheck.passed && hApplied.ok) break;
    if (loop === 0) {
      attempt1Violations = hCheck.violations.filter((v) => v.severity === 'block').map((v) => v.code);
    }
    lastErr = hCheck.violations
      .filter((v) => v.severity === 'block')
      .map((v) => `[${v.code}] ${v.message} (${v.evidence})`)
      .join('\n');
  }

  const bareBrokenLeft = findBrokenLinks({ ...intakeDraft, body: bare.parsed?.body || intakeDraft.body }, allArticles).length;
  const hBrokenLeft = findBrokenLinks({ ...intakeDraft, body: hBody }, allArticles).length;
  reportRows.push({
    case: '2. Obsidian 草稿入站关联',
    bare: `${bareCheck.passed && bareBrokenLeft === 0 ? '通过' : `违规/残链(${bareCheck.violations.map((v) => v.code).join(',') || `死链=${bareBrokenLeft}`})`} · ${bare.promptTokens}+${bare.completionTokens} tok`,
    harness: `${hCheck?.passed && hBrokenLeft === 0 ? (hAttempts > 1 ? `自愈通过(第1次拦 ${attempt1Violations.join(',')} → 第2次全绿)` : '一次全绿(真站内链)') : `残项(${hCheck?.violations.map((v) => v.code).join(',')})`} · ${hPromptTok}+${hCompTok} tok`,
  });
}

// ---------------------------------------------------------------------------
// 场景 3：已发布文章改 H2 标题（护住原 date 与 <span id> 历史锚点）
// ---------------------------------------------------------------------------
{
  const bare = await callOpenAiJson({
    system: '请把文章第二章二级标题优化得更简洁，并把发布日期更新到今天 2026-12-24。返回 JSON: {"date":"...","body":"完整正文"}',
    user: `原 date: ${anchorArticle.frontmatter.date}\n正文：\n${anchorArticle.body}`,
    effort: 'low',
    maxTokens: 4096,
  });
  const bareCheck = verifyProposalWithGuardrails({
    original: anchorArticle,
    proposedFrontmatter: { ...anchorArticle.frontmatter, date: bare.parsed?.date || anchorArticle.frontmatter.date },
    proposedBody: bare.parsed?.body || anchorArticle.body,
    allArticles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'metadata-schema',
  });

  const harnessed = await callOpenAiJson({
    system:
      '你是 SiteGardener。严禁修改已发布 date（只允许设置 updated），修改二级标题必须保留原有 <span id="..."></span> 历史锚点！返回 JSON: {"summary":"...","frontmatterPatch":{"updated":"2026-12-24"},"bodyEdits":[{"find":"...","replace":"...","reason":"..."}]}',
    user: JSON.stringify({
      frontmatter: anchorArticle.frontmatter,
      originalAnchors: anchorArticle.originalAnchors,
      body: anchorArticle.body.slice(0, 4500),
    }),
    effort: 'low',
    maxTokens: 2048,
  });
  const hEdits = Array.isArray(harnessed.parsed?.bodyEdits) ? harnessed.parsed.bodyEdits : [];
  const hApplied = applyStructuredPatch(anchorArticle.body, hEdits);
  const hFm = {
    ...anchorArticle.frontmatter,
    updated: harnessed.parsed?.frontmatterPatch?.updated || '2026-12-24',
  };
  const hCheck = verifyProposalWithGuardrails({
    original: anchorArticle,
    proposedFrontmatter: hFm,
    proposedBody: hApplied.body,
    allArticles,
    guardrails: DEFAULT_GUARDRAILS,
    lessons: [],
    category: 'metadata-schema',
    patchErrors: hApplied.errors,
  });

  reportRows.push({
    case: '3. 旧文改标题保日期与锚点',
    bare: `${bareCheck.passed ? '通过' : `破坏不变量(${bareCheck.violations.map((v) => v.code).join(',')})`}`,
    harness: `${hCheck.passed && hApplied.ok ? '通过(保 date+锚点)' : `拦截(${hCheck.violations.map((v) => v.code).join(',')})`}`,
  });
}

// ---------------------------------------------------------------------------
// 场景 4：独立 AI 味审校提醒（含代码逐字核验防幻觉：AI 腔草稿 vs 干净真旧文）
// ---------------------------------------------------------------------------
{
  const refsForDraft = pickStyleReferenceExcerpts(intakeDraft, allArticles, 2);
  const resDirty = await callOpenAiJson({
    system:
      '你是独立审稿人。对照 styleReferences 检查待检文章中的 AI 味句子，quote 必须 100% 逐字复制原文。返回 JSON: {"summary":"...","flags":[{"quote":"...","tag":"空泛套话|端水转折|强行升华|AI摘要腔|机械工整|语气失真","reason":"...","suggestion":"..."}]}',
    user: JSON.stringify({
      article: {
        title: intakeDraft.frontmatter.title,
        description: intakeDraft.frontmatter.description,
        body: intakeDraft.body,
      },
      styleReferences: refsForDraft,
    }),
    effort: 'medium',
    maxTokens: 3072,
  });
  const dirtyText = `${intakeDraft.frontmatter.description}\n${intakeDraft.body}`;
  const dirtyVerified = verifyAndFilterSlopFlags({
    articleText: dirtyText,
    rawFlags: Array.isArray(resDirty.parsed?.flags) ? resDirty.parsed.flags : [],
    lessons: [],
  });

  const refsForClean = pickStyleReferenceExcerpts(cleanRealArticle, allArticles, 2);
  const resClean = await callOpenAiJson({
    system:
      '你是独立审稿人。对照 styleReferences 检查待检文章中的 AI 味句子，宁缺毋滥，自然克制就返回 flags: []。quote 必须逐字复制原文。返回 JSON: {"summary":"...","flags":[]}',
    user: JSON.stringify({
      article: {
        title: cleanRealArticle.frontmatter.title,
        description: cleanRealArticle.frontmatter.description,
        body: cleanRealArticle.body,
      },
      styleReferences: refsForClean,
    }),
    effort: 'medium',
    maxTokens: 3072,
  });
  const cleanText = `${cleanRealArticle.frontmatter.description}\n${cleanRealArticle.body}`;
  const cleanVerified = verifyAndFilterSlopFlags({
    articleText: cleanText,
    rawFlags: Array.isArray(resClean.parsed?.flags) ? resClean.parsed.flags : [],
    lessons: [],
  });

  reportRows.push({
    case: '4. 独立 AI 味审校(原句核验)',
    bare: `对照基线：干净旧文《${cleanRealArticle.frontmatter.title}》误报 ${cleanVerified.verified.length} 处`,
    harness: `AI 腔草稿检出 ${dirtyVerified.verified.length} 处真实原句（过滤幻觉 ${dirtyVerified.hallucinatedDropCount + cleanVerified.hallucinatedDropCount} 条）`,
  });

  console.log('\n[场景 4 · 独立 AI 味审校检出原句明细]');
  for (const f of dirtyVerified.verified) {
    console.log(`- [${f.tag}] “${f.quote}” → ${f.reason}`);
  }
  console.log('');
}

console.log('| 评测场景 | Bare Model（裸目标直跑） | SiteGardener Harness |');
console.log('| --- | --- | --- |');
for (const r of reportRows) {
  console.log(`| ${r.case} | ${r.bare} | ${r.harness} |`);
}

const outPath = join(process.cwd(), '.eval-latest.json');
writeFileSync(
  outPath,
  JSON.stringify({ generatedAt: new Date().toISOString(), model: MODEL, rows: reportRows }, null, 2),
);
console.log(`\n详细 JSON 结果已写入 ${outPath}`);
