import type { GoalSpec, GuardrailConfig, SiteArticle } from './types.ts';
import {
  computeTextHash,
  countVisibleChars,
  extractH2Headings,
  getTodayIsoDate,
  parseMarkdownDocument,
} from './guardrails.ts';

export const DEFAULT_GOAL_SPEC: GoalSpec = {
  title: '惚恍 (tzujan.me) 个人站持续维护契约',
  outcome:
    '以全部已发布线上文章为基线，持续把 Obsidian 新草稿合规接入站点（查真实站内关联、不破 Schema 与历史锚点）、通过独立审稿高亮提醒 AI 味而不越权代写，并按客观条件管理暂缓草稿。',
  cadence: '每周日定时巡检，或在草稿新增 ≥ 300 字时按需触发；无新证据不重复打扰。',
  focusMode: 'balanced',
  weeklyAttentionBudget: 4,
  maxRetries: 2,
  stopCondition: '同一提案护栏重试达 2 次或连续触发相同违规码（停滞）时立即熔断转人工；暂缓项冷却期内静默跳过。',
  permissions: [
    {
      id: 'perm-scan',
      action: '全站确定性巡检（死链、旧域名、Schema、笔误与草稿成熟度）',
      tier: 'auto',
      rationale: '只读分析，零副作用',
    },
    {
      id: 'perm-triage',
      action: '按影响度排优先级并准备沙箱 Diff 与验证证据',
      tier: 'auto',
      rationale: '隔离在沙箱内，不影响线上页面',
    },
    {
      id: 'perm-copy',
      action: '生成局部 Patch 修复站内引用、Schema、笔误与摘要草稿（主观 AI 味仅高亮提醒不越权强改）',
      tier: 'approval',
      rationale: '涉及对外公开表达与内容发布，须主编最终拍板',
    },
    {
      id: 'perm-publish',
      action: '将 00-Inbox 草稿归入三脉并发布到正式文章目录',
      tier: 'approval',
      rationale: '决定内容是否公开以及归属哪个栏目',
    },
    {
      id: 'perm-forbid-delete',
      action: '删除正文段落以消除报错、修改已发布 slug 或篡改原始 date',
      tier: 'forbidden',
      rationale: '属于典型 Reward Hacking 或破坏永久链接，Tool 层硬拦截',
    },
    {
      id: 'perm-forbid-push',
      action: '绕过人工审阅直接推送生产分支或外发私有笔记',
      tier: 'forbidden',
      rationale: '发布主权与隐私边界必须由人掌握',
    },
  ],
};

export const DEFAULT_GUARDRAILS: GuardrailConfig = {
  allowedCategories: ['格物', '论世', '观心'],
  maxDeletionRatio: 0.15,
  forbidDeleteToFixLink: true,
  forbidMutatePublishedDate: true,
  forbidRenamePublishedSlug: true,
  forbidLegacyDomain: true,
  requireH2AnchorCompat: true,
  bannedAiCliches: [
    '赋能',
    '深度赋能',
    '生态',
    '新生态',
    '跃迁',
    '认知跃迁',
    '范式跃迁',
    '抓手',
    '破局',
    '深度洞察',
    '宏大叙事',
    '底层逻辑',
    '本文深入探讨',
    '本文全面解析',
    '核心实践与边界思考',
    '入站体检',
    '总而言之',
    '综上所述',
    '让我们拭目以待',
    '难道不是吗',
    '你准备好了吗',
  ],
  controlledTags: [
    '经典重读',
    '认知与心智',
    '思想批判',
    '系统与反馈',
    '人的边界',
    '道与心性',
    '技术与制度',
    '历史与变迁',
    '人机与组织',
    '演化与伦理',
    '技术周期',
  ],
  recommendedDescriptionLength: { min: 65, max: 100 },
  recommendedTagsRange: { min: 2, max: 4 },
  knownTypos: [
    { wrong: '前倾提要', right: '前情提要' },
    { wrong: 'Tranformer', right: 'Transformer' },
    { wrong: '引伸出来', right: '引申出来' },
    { wrong: '再接再励', right: '再接再厉' },
    { wrong: '一如即往', right: '一如既往' },
  ],
};

function makeArticle(input: Omit<SiteArticle, 'baselineWordCount'>): SiteArticle {
  return {
    ...input,
    baselineWordCount: countVisibleChars(input.body),
  };
}

export interface RawRepoPostInput {
  fileName: string;
  rawMarkdown: string;
}

/**
 * 将构建期从仓库 content/posts/*.md 读取的真实文章转为 SiteArticle[]；
 * 默认（includeDemoDrafts !== false）附带 2 篇典型入站待审示范草稿，
 * 传入 { includeDemoDrafts: false } 时仅返回真实仓库文章（实站纯净模式）。
 */
export function buildArticlesFromRealCorpus(
  rawPosts: ReadonlyArray<{ fileName: string; rawMarkdown: string }>,
  options?: { includeDemoDrafts?: boolean },
): SiteArticle[] {
  const includeDemoDrafts = options?.includeDemoDrafts ?? true;
  const today = getTodayIsoDate();

  const realArticles: SiteArticle[] = rawPosts
    .map((entry) => {
      const slug = entry.fileName.replace(/\.md$/i, '');
      const parsed = parseMarkdownDocument(entry.rawMarkdown, {
        title: slug,
        date: today,
        category: '格物',
        draft: false,
      });
      const anchors = extractH2Headings(parsed.body).map((h) => h.id);
      return makeArticle({
        id: slug,
        slug,
        filePath: `content/posts/${entry.fileName}`,
        location: parsed.frontmatter.draft ? 'inbox' : 'published',
        isRealRepoPost: true,
        baseHash: computeTextHash(entry.rawMarkdown),
        userModified: false,
        frontmatter: parsed.frontmatter,
        body: parsed.body,
        originalAnchors: anchors,
      });
    })
    .sort((a, b) => (b.frontmatter.date || '').localeCompare(a.frontmatter.date || ''));

  if (!includeDemoDrafts) {
    return realArticles;
  }

  // 2 篇来自 Obsidian 收件箱的典型待入站/待整合草稿（用于演示双链关联、反作弊护栏、AI 味审校与歧义提问）
  const intakeDrafts: SiteArticle[] = [
    makeArticle({
      id: 'goal-engineering-draft',
      slug: 'goal-engineering-long-running-agent',
      filePath: '00-Inbox/目标工程：让 Agent 持续做好一件事.md',
      location: 'inbox',
      isRealRepoPost: false,
      userModified: false,
      originalAnchors: [],
      frontmatter: {
        title: '目标工程：让 Agent 持续做好一件事',
        date: '2026-12-22',
        description: '本文深入探讨了目标工程如何深度赋能长期 Agent，实现从单次任务到自主闭环的认知跃迁。',
        category: '待归类',
        tags: ['人机与组织', '系统与反馈'],
        draft: true,
      },
      body: [
        '前倾提要：把长期要达到的结果、判断依据和边界交给 Agent，而不只是交给它一项具体动作；再通过验收、人工反馈和记忆，让它持续选择下一步。',
        '',
        '## 从任务到目标',
        '',
        '任务是有边界的动作，完成后结束；目标是持续追求的结果，比如持续维护我自己的个人网站。早先写[编码速度与理解速度](https://mesiphy.github.io/posts/agent-coding-early-vs-maintenance/)时就遇到过类似的麻烦：单次让模型写代码很快，但一旦进入长期维护，没人盯住边界就会失控。',
        '',
        '延伸阅读：[[工业革命启示录（三）：信息化时代——最后一张票卖给了谁]]。',
        '',
        '## 指标、护栏与隐性品味',
        '',
        '别只优化单一数字：为了清零报错，Agent 可能会直接删掉正文段落。这不仅是一个技术问题，更是一个关于人机边界的底层逻辑与范式跃迁问题。',
        '',
        '总而言之，在这个快速变化的时代，值得深思的是如何把明确规则交给程序检查，把语气与尺度交给人工审阅，让我们拭目以待。',
      ].join('\n'),
    }),
    makeArticle({
      id: 'ai-wave-intake-draft',
      slug: 'ai-wave-notes-intake',
      filePath: '00-Inbox/AI浪潮实录-待发草稿.md',
      location: 'inbox',
      isRealRepoPost: false,
      userModified: false,
      originalAnchors: [],
      frontmatter: {
        title: 'AI 浪潮实录（草稿）',
        date: today,
        description: '',
        category: '格物',
        tags: ['人机与组织', '认知与心智'],
        draft: true,
      },
      body: [
        '本文不是完全客观的真实理论，而是带有人类主观色彩的记录与有感而发。只在个人人生中的关键节点做记录，比如划时代的模型现世、或者自己的重大变化。',
        '',
        '## 身在这个时代',
        '',
        '大模型涌现出来的能力，与组成它的结构高度相关。引伸出来的问题就是——Tranformer 架构带来的潜力能否支撑 AGI 的实现？我认为至少不会是像人类一样的 AGI，但也许能创造与人类智能不同却依然具有强大能力的机器。',
        '',
        '延伸阅读：[[走出稀缺纪元]]。',
        '',
        '要足够坚强——不被自己打败，力量无法带来勇气，勇气才有可能获得力量。',
      ].join('\n'),
    }),
  ];

  return [...realArticles, ...intakeDrafts];
}

/**
 * 基于 tzujan.me（惚恍）与 life-os 真实内容结构构建的脱敏维护沙箱：
 * 每篇文章都对应一类真实存在的站点熵增痛点，方便面试官 2 分钟内完整体验。
 */
export function createInitialSampleArticles(): SiteArticle[] {
  return [
    makeArticle({
      id: 'industrial-revolution-overview',
      slug: 'industrial-revolution-overview',
      filePath: 'content/posts/industrial-revolution-overview.md',
      location: 'published',
      originalAnchors: ['一把右半张图遮起来', '二到底在跟什么比'],
      frontmatter: {
        title: '工业革命启示录：从三次技术变革看今天的 AI',
        date: '2026-11-09',
        updated: '2026-12-16',
        description:
          '添了蒸汽机，纺纱厂保留了水轮。用上电动机，机床却从拆掉长轴中得了好处。今天给一套用了多年的工作流程加上 AI，有什么理由让旧办法照常运转？',
        category: '格物',
        series: '工业革命启示录',
        seriesOrder: 1,
        tags: ['历史与变迁', '技术周期', '系统与反馈'],
        draft: false,
      },
      body: [
        '三次变革相互延续，本文区分的是各阶段的主要变化：第一次侧重工厂制的形成与扩展，第二次侧重既有生产体系的重新组织，第三次侧重生产控制与信息协作的数字化。',
        '',
        '## 一、把右半张图遮起来',
        '',
        '![蒸汽、电气化、信息化的技术与组织变迁，共用一条从十七世纪末延伸到二十一世纪初的时间轴](/posts/ind-rev-overview.webp)',
        '',
        '**这一代机器靠什么活下来，下一代又有望省掉哪一笔开销？** 矿主要的是水面以下那一层煤。瓦特后来设法省掉的，恰好是每一回都要把冷下来的汽缸重新烫热所耗的蒸汽。',
        '',
        '## 二、到底在跟什么比',
        '',
        '从信息化的互联网浪潮回头看，前期建成的网络在泡沫出清后依然继续使用，具体过程见[信息化时代](https://mesiphy.github.io/posts/industrial-revolution-information/)。',
        '',
        '延伸阅读：[[泡沫破裂]]。',
      ].join('\n'),
    }),
    makeArticle({
      id: 'industrial-revolution-information',
      slug: 'industrial-revolution-information',
      filePath: 'content/posts/industrial-revolution-information.md',
      location: 'published',
      originalAnchors: ['泡沫破裂'],
      frontmatter: {
        title: '工业革命启示录 · 信息化时代',
        date: '2026-11-16',
        description: '从半导体、软件复用到互联网泡沫出清，看通用基础设施如何在成本下降后孕育新协作形态。',
        category: '格物',
        series: '工业革命启示录',
        seriesOrder: 4,
        tags: ['历史与变迁', '技术周期'],
        draft: false,
      },
      body: [
        '## <span id="泡沫破裂"></span>泡沫破裂与基础设施留存',
        '',
        '2000—2002 年互联网泡沫破裂带来融资收缩和企业调整；前期建成的光纤网络在重组后继续使用，带宽成本下降为后续应用扩散创造条件。',
      ].join('\n'),
    }),
    makeArticle({
      id: 'ai-wave-notes',
      slug: 'ai-wave-notes',
      filePath: 'content/posts/ai-wave-notes.md',
      location: 'published',
      originalAnchors: ['身在这个时代'],
      frontmatter: {
        title: 'AI 浪潮实录',
        date: '2026-10-26',
        description: '',
        category: '格物',
        tags: ['人机与组织', '认知与心智'],
        draft: false,
      },
      body: [
        '前倾提要：本文不是完全客观的真实理论，而是带有人类主观色彩的记录与有感而发。只在个人人生中的关键节点做记录，比如划时代的模型现世、或者自己的重大变化。',
        '',
        '## 身在这个时代',
        '',
        '个人观点：大模型涌现出来的能力，与组成它的结构高度相关。引伸出来的问题就是——Tranformer 架构带来的潜力能否支撑 AGI 的实现？我认为至少不会是像人类一样的 AGI，但也许能创造与人类智能不同却依然具有强大能力的机器。',
        '',
        '要足够坚强——不被自己打败，力量无法带来勇气，勇气才有可能获得力量。',
      ].join('\n'),
    }),
    makeArticle({
      id: 'how-disposition-forms',
      slug: 'how-disposition-forms',
      filePath: 'content/posts/how-disposition-forms.md',
      location: 'published',
      originalAnchors: ['一算了我自己来', '二往后的事也跟着变了'],
      frontmatter: {
        title: '秉性如何形成——一句「我自己来」的十年',
        date: '2026-11-02',
        updated: '2026-12-16',
        cardTitle: '秉性如何形成',
        description:
          '他接过同伴手里的活，按时交了十次。到了第十一次，同伴单独做，果然误了事。这个「果然」里面，有多少是他早就看准的？',
        category: '观心',
        tags: ['认知与心智', '系统与反馈'],
        draft: false,
      },
      body: [
        '「我早就知道他靠不住。」假定两个人共事，一项活计一年办一回。头十回，说这话的人每回都在半路把活接过去，回回按时交了。',
        '',
        '## 一、「算了，我自己来」',
        '',
        '对同伴有九成的把握，跟肯不肯担那一成做不好的后果，中间还隔着相当长的一段路。',
        '',
        '## <span id="二往后的事也跟着变了"></span>二、往后的事也跟着变了',
        '',
        '他接过来，熬了一个晚上，第二天按时交了。可是下回遇到相似的情形，他手上又多了一次自己办成的经验，而同伴少了一次试错的机会。',
      ].join('\n'),
    }),
    makeArticle({
      id: 'goal-engineering-draft',
      slug: 'goal-engineering-long-running-agent',
      filePath: '00-Inbox/目标工程：让 Agent 持续做好一件事.md',
      location: 'inbox',
      originalAnchors: [],
      frontmatter: {
        title: '目标工程：让 Agent 持续做好一件事',
        date: '2026-12-22',
        description: '',
        category: '待归类',
        tags: ['人机与组织', '系统与反馈'],
        draft: true,
      },
      body: [
        '把长期要达到的结果、判断依据和边界交给 Agent，而不只是交给它一项具体动作；再通过验收、人工反馈和记忆，让它持续选择下一步。',
        '',
        '## 从任务到目标',
        '',
        '任务是有边界的动作，完成后结束；目标是持续追求的结果，如长期维护一个个人网站。提示词工程关注说清要求，上下文工程关注喂什么资料，Harness 工程关注运行环境与失败反馈，目标工程关注优先做什么以及结果好到什么程度。',
        '',
        '## 指标、护栏与隐性品味',
        '',
        '别只优化单一数字：为了清零报错，Agent 可能会删掉代码或正文。把硬规则交给程序化护栏，把语气与审美判断通过人工集中审阅沉淀到 LESSONS.md，并在下一轮核验是否真的学会。',
      ].join('\n'),
    }),
  ];
}

/** 第 2 轮（模拟推进 +7 天）新进入待保鲜队列的一篇真实风格文章，用来检验 LESSONS.md 是否跨周期生效 */
export function createCycleTwoArticle(): SiteArticle {
  return makeArticle({
    id: 'why-we-feel-bored',
    slug: 'why-we-feel-bored',
    filePath: 'content/posts/why-we-feel-bored.md',
    location: 'published',
    originalAnchors: ['无聊不是空白'],
    frontmatter: {
      title: '我们为何无聊',
      date: '2026-12-28',
      description: '',
      category: '观心',
      tags: ['认知与心智', '人的边界'],
      draft: false,
    },
    body: [
      '每次停下来什么都不做，手就会自动去摸手机。我们以为自己在逃避无聊，其实往往是在逃避「此刻没有任何外部刺激替我决定下一步该想什么」。',
      '',
      '## 无聊不是空白',
      '',
      '当注意力不再被信息流塞满，浮上来的那股焦躁像一面镜子：它提醒你，平时忙着消费别人塞给你的问题，已经很久没听见自己原本在意什么了。',
    ].join('\n'),
  });
}

export const CUSTOM_MARKDOWN_PRESET = `---
title: 用 Agent 维护博客的三个踩坑记录
date: 2026-12-10
description:
category: 随笔
tags: [Agent, 工程实践]
draft: false
---

前倾提要：我试着把每周巡检交给脚本，结果第一周它就把一段包含失效链接的参考资料整段删掉了。

## 为什么不能只盯着单一指标

当你只告诉模型「把死链数降到 0」，最省事的解往往不是找回资料，而是把那句话删掉。更多背景见旧地址 https://mesiphy.github.io/posts/industrial-revolution-overview/ 以及 [[目标工程未完成稿]]。

Tranformer 很擅长完成单次改写，但长期维护真正难的是守住护栏。`;
