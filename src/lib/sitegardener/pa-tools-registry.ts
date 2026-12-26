/**
 * SiteGardener 站点 PA 工具与权限分层单一真源（前后端共享）：
 * - Worker（src/worker.ts）直接从此表派生上游 tools schema、L0/L1 只读表与 L2 审批卡白名单；
 * - 工作台前端（演进与规则 → 工具与权限）直接从此表渲染 18 个工具、入参说明、按工具启用开关与 L3 硬禁红线；
 * - 彻底避免文档、前端 UI 与服务端实际注册工具之间产生漂移。
 */

export type PaToolTier = 'L0' | 'L1' | 'L2';

export interface PaToolParamSchema {
  type: 'string' | 'number' | 'boolean' | 'array';
  description: string;
  enum?: readonly string[];
  items?: { type: 'string' };
}

export interface PaToolSpec {
  name: string;
  tier: PaToolTier;
  label: string;
  description: string;
  executionMode: 'auto-local' | 'approval-card';
  samplePrompt: string;
  parameters: {
    type: 'object';
    properties: Record<string, PaToolParamSchema>;
    required?: readonly string[];
  };
}

export interface PaForbiddenCapabilitySpec {
  id: string;
  label: string;
  blockedExamples: readonly string[];
  rationale: string;
}

export const PA_TOOL_REGISTRY: readonly PaToolSpec[] = [
  // ── L0 · 只读检索（5 个 · 前端本地自动执行回传续流） ──
  {
    name: 'read_article_section',
    tier: 'L0',
    label: '读取文章章节',
    description: '读取指定文章的元数据与正文指定章节（L0 只读）。回答文章具体内容前应先调用此工具核对原句。',
    executionMode: 'auto-local',
    samplePrompt: '读一下《目标工程》草稿的正文，告诉我它目前主要缺哪部分内容',
    parameters: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: '文章 ID（优先使用 siteSnapshot 中的真实 id）' },
        slug: { type: 'string', description: '可选文章 slug，当不知道 articleId 时可用' },
        heading: { type: 'string', description: '可选章节标题或关键词，用于定位局部段落' },
        maxChars: { type: 'number', description: '返回最大字符数，默认 1800' },
      },
    },
  },
  {
    name: 'search_site_posts',
    tier: 'L0',
    label: '检索站内文章',
    description: '按关键词、栏目或发布位置检索全站文章与草稿（L0 只读）。',
    executionMode: 'auto-local',
    samplePrompt: '帮我检索站内和「反馈」或「系统」相关的已发布文章',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索关键词或主题词' },
        category: { type: 'string', enum: ['格物', '论世', '观心'], description: '可选栏目筛选' },
        location: { type: 'string', enum: ['published', 'inbox', 'all'], description: '发布状态筛选' },
        limit: { type: 'number', description: '最多返回条数，默认 6' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_site_health',
    tier: 'L0',
    label: '获取站点健康度',
    description: '实时获取全站健康度评分与各类问题统计（L0 只读）。',
    executionMode: 'auto-local',
    samplePrompt: '帮我实时查一下当前全站健康度评分和具体待处理问题',
    parameters: {
      type: 'object',
      properties: {
        includeIssues: { type: 'boolean', description: '是否附带具体问题清单，默认 true' },
      },
    },
  },
  {
    name: 'list_proposals',
    tier: 'L0',
    label: '查询巡检提案',
    description: '查询当前周期的巡检提案列表及其护栏与处理状态（L0 只读）。',
    executionMode: 'auto-local',
    samplePrompt: '列出当前周期里所有待处理的巡检提案，并按优先级排序',
    parameters: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['pending', 'approved', 'snoozed', 'dismissed', 'circuit-broken', 'all'],
          description: '提案状态筛选，默认 pending',
        },
        articleId: { type: 'string', description: '可选按文章 ID 筛选' },
      },
    },
  },
  {
    name: 'get_article_reports',
    tier: 'L0',
    label: '读取文章审校报告',
    description: '读取指定文章已缓存的发布前复核、AI 痕迹检测与跨篇对照报告（L0 只读）。',
    executionMode: 'auto-local',
    samplePrompt: '帮我查一下《目标工程》目前已缓存的各类审校报告结论',
    parameters: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: '真实文章 ID' },
        reportType: {
          type: 'string',
          enum: ['all', 'publish', 'slop', 'crosspost'],
          description: '报告类型，默认 all',
        },
      },
      required: ['articleId'],
    },
  },

  // ── L1 · 专项分析（4 个 · 独立审校模型/确定性检核自动执行，不改写正文） ──
  {
    name: 'run_ai_slop_review',
    tier: 'L1',
    label: '运行 AI 痕迹检测',
    description: '对指定文章执行上下文隔离的 AI 痕迹检测，仅标出模板化原句与理由，不改写正文（L1 专项分析）。',
    executionMode: 'auto-local',
    samplePrompt: '帮我对《目标工程》跑一次独立 AI 痕迹检测，只标原句不要改写正文',
    parameters: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: '待检文章 ID' },
      },
      required: ['articleId'],
    },
  },
  {
    name: 'run_publish_review',
    tier: 'L1',
    label: '运行发布前复核',
    description: '对指定文章执行发布前内容完整性与规范复核（L1 专项分析）。',
    executionMode: 'auto-local',
    samplePrompt: '对《目标工程》运行一次发布前完整性复核，列出最急需补齐的两点',
    parameters: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: '待复核文章 ID' },
      },
      required: ['articleId'],
    },
  },
  {
    name: 'run_cross_post_check',
    tier: 'L1',
    label: '运行跨篇对照',
    description: '将指定文章与过往已发布旧文进行观点演进、张力与双向关联对照（L1 专项分析）。',
    executionMode: 'auto-local',
    samplePrompt: '把《目标工程》与站内已发布旧文做一次跨篇观点演进对照',
    parameters: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: '待对照文章 ID' },
      },
      required: ['articleId'],
    },
  },
  {
    name: 'run_rule_regression',
    tier: 'L1',
    label: '运行规则黄金回归',
    description: '对候选写作规则在作者已发布真实旧文上执行黄金回归校验，检查误伤与规则冲突（L1 专项分析）。',
    executionMode: 'auto-local',
    samplePrompt: '帮我回归校验一条候选规则：「以后写文章都不要用问句」，看会不会误伤旧文',
    parameters: {
      type: 'object',
      properties: {
        candidateRule: { type: 'string', description: '待检验的候选规则文本' },
        scope: {
          type: 'string',
          enum: ['global', 'voice-polish', 'link-integrity', 'metadata-schema', 'inbox-promotion'],
          description: '规则作用域，默认 global',
        },
      },
      required: ['candidateRule'],
    },
  },

  // ── L2 · 受控写入（9 个 · 绝不静默执行，服务端转为待审批动作卡） ──
  {
    name: 'propose_article_patch',
    tier: 'L2',
    label: '生成文章修订补丁',
    description: '生成局部修订补丁审批卡，待站主确认后再由 Patch-First 管线与护栏执行修改（L2 需审批）。',
    executionMode: 'approval-card',
    samplePrompt: '帮我为《目标工程》准备一条局部修订补丁卡，把结尾的套话收束得更具体克制',
    parameters: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: '目标文章真实 ID' },
        instruction: { type: 'string', description: '明确的局部修改指令与约束' },
        label: { type: 'string', description: '简短按钮标题（12 字内）' },
        detail: { type: 'string', description: '一句话说明修订范围与效果' },
      },
      required: ['articleId', 'instruction'],
    },
  },
  {
    name: 'create_draft_skeleton',
    tier: 'L2',
    label: '新建草稿骨架',
    description: '提议在 Inbox 新建一篇草稿骨架，生成待审批卡片（L2 需审批）。',
    executionMode: 'approval-card',
    samplePrompt: '帮我在草稿箱准备一篇「格物」栏目的新稿骨架，主题是「长期规则为何会腐化」',
    parameters: {
      type: 'object',
      properties: {
        draftTitle: { type: 'string', description: '草稿标题' },
        draftCategory: { type: 'string', enum: ['格物', '论世', '观心'], description: '所属栏目' },
        draftOutline: {
          type: 'array',
          items: { type: 'string' },
          description: '章节提纲列表（2~6 条）',
        },
        label: { type: 'string', description: '简短按钮标题（12 字内）' },
        detail: { type: 'string', description: '一句话说明草稿定位' },
      },
      required: ['draftTitle', 'draftCategory', 'draftOutline'],
    },
  },
  {
    name: 'prepare_draft_pr',
    tier: 'L2',
    label: '准备 Draft PR',
    description: '提议将当前文章或规则修订打包准备 GitHub Draft PR（支持预演或受控创建，L2 需审批）。',
    executionMode: 'approval-card',
    samplePrompt: '帮我把《目标工程》的修订准备成一份 Draft PR 预演审批卡',
    parameters: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: '可选指定目标文章 ID' },
        prTitle: { type: 'string', description: '建议的 Draft PR 标题' },
        label: { type: 'string', description: '简短按钮标题（12 字内）' },
        detail: { type: 'string', description: '一句话说明 PR 包含的改动' },
      },
    },
  },
  {
    name: 'add_reminder',
    tier: 'L2',
    label: '新增长期提醒',
    description: '提议新增长期提醒事项并加入右侧提醒清单（L2 需审批）。',
    executionMode: 'approval-card',
    samplePrompt: '帮我记一条「每次发文前检查是否复用 11 个受控母题标签」的长期提醒',
    parameters: {
      type: 'object',
      properties: {
        reminderTitle: { type: 'string', description: '清晰简洁的提醒事项' },
        reminderCadence: { type: 'string', description: '提醒节奏，如 每次发文前 / 下周复盘 / 长期关注' },
        articleId: { type: 'string', description: '可选关联文章 ID' },
        label: { type: 'string', description: '简短按钮标题（12 字内）' },
        detail: { type: 'string', description: '一句话说明' },
      },
      required: ['reminderTitle'],
    },
  },
  {
    name: 'complete_reminder',
    tier: 'L2',
    label: '标记提醒已完成',
    description: '提议将某条已有长期提醒标记为已完成（L2 需审批）。',
    executionMode: 'approval-card',
    samplePrompt: '查看我的长期提醒清单，如果第一条已完成，帮我生成标记完成操作卡',
    parameters: {
      type: 'object',
      properties: {
        reminderId: { type: 'string', description: '必须来自站点快照的真实 reminderId' },
        label: { type: 'string', description: '简短按钮标题（12 字内）' },
        detail: { type: 'string', description: '一句话说明' },
      },
      required: ['reminderId'],
    },
  },
  {
    name: 'propose_lesson',
    tier: 'L2',
    label: '沉淀长期品味规则',
    description: '提议沉淀一条写作偏好或审校规则到 LESSONS.md，前端将经黄金回归后写入（L2 需审批）。',
    executionMode: 'approval-card',
    samplePrompt: '帮我提议沉淀一条写作规则：「避免在摘要里使用『深度赋能』等空泛宣传腔」',
    parameters: {
      type: 'object',
      properties: {
        lessonRule: { type: 'string', description: '清晰可执行的规则表述' },
        lessonScope: {
          type: 'string',
          enum: ['global', 'voice-polish', 'link-integrity', 'metadata-schema', 'inbox-promotion'],
          description: '规则作用域，默认 global',
        },
        label: { type: 'string', description: '简短按钮标题（12 字内）' },
        detail: { type: 'string', description: '一句话说明' },
      },
      required: ['lessonRule'],
    },
  },
  {
    name: 'snooze_proposal',
    tier: 'L2',
    label: '暂缓巡检提案',
    description: '提议暂缓某条巡检提案并写入冷却记忆（L2 需审批）。',
    executionMode: 'approval-card',
    samplePrompt: '把《目标工程》的巡检提案暂缓 14 天，等我补完正文后再唤醒',
    parameters: {
      type: 'object',
      properties: {
        proposalArticleId: { type: 'string', description: '提案对应的真实 articleId' },
        snoozeDays: { type: 'number', description: '暂缓天数，通常为 7 或 14' },
        snoozeReason: { type: 'string', description: '简短暂缓原因' },
        label: { type: 'string', description: '简短按钮标题（12 字内）' },
        detail: { type: 'string', description: '一句话说明' },
      },
      required: ['proposalArticleId'],
    },
  },
  {
    name: 'open_article',
    tier: 'L2',
    label: '跳转文章工作区',
    description: '提议跳转到指定文章工作区及对应标签页查看修订或报告（L2 需审批）。',
    executionMode: 'approval-card',
    samplePrompt: '帮我准备跳转到《目标工程》的跨篇对照标签页',
    parameters: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: '真实 articleId' },
        articleTab: {
          type: 'string',
          enum: ['diff', 'edit', 'preview', 'slop', 'crosspost'],
          description: '目标标签页，默认 diff',
        },
        label: { type: 'string', description: '简短按钮标题（12 字内）' },
        detail: { type: 'string', description: '一句话说明' },
      },
      required: ['articleId'],
    },
  },
  {
    name: 'rescan_site',
    tier: 'L2',
    label: '重新扫描全站',
    description: '提议立即重新扫描全站线上文章与草稿（L2 需审批）。',
    executionMode: 'approval-card',
    samplePrompt: '帮我准备一次全站重新巡检扫描的操作卡',
    parameters: {
      type: 'object',
      properties: {
        label: { type: 'string', description: '简短按钮标题（12 字内）' },
        detail: { type: 'string', description: '一句话说明' },
      },
    },
  },
] as const;

/** L3 · 硬禁红线（永不向模型注册，服务端白名单与路径门禁 100% 拦截，不可开启） */
export const PA_FORBIDDEN_CAPABILITIES: readonly PaForbiddenCapabilitySpec[] = [
  {
    id: 'forbid-push-main',
    label: '直接合并分支或推送 main',
    blockedExamples: ['merge_pr', 'push_main', 'publish_directly'],
    rationale: '发布主权归人所有；托管写回硬编码 draft: true，仅允许创建独立分支的 Draft PR 供人工审阅合并。',
  },
  {
    id: 'forbid-mutate-guardrails',
    label: '改写硬护栏真源 GUARDRAILS.json',
    blockedExamples: ['edit_guardrails_file', 'disable_guardrails'],
    rationale: 'PR 路径白名单显式封禁 .sitegardener/GUARDRAILS.json，防止 Agent 元级修改或绕过确定性红线。',
  },
  {
    id: 'forbid-mutate-source-ci',
    label: '修改站点源码、构建脚本与 CI 工作流',
    blockedExamples: ['write_src_file', 'edit_github_workflow'],
    rationale: '写回白名单仅开放 content/posts/*.md 与 .sitegardener/ 规则文档，硬拦截 src/、.github/、wrangler.jsonc、package.json。',
  },
  {
    id: 'forbid-shell-delete',
    label: '执行 Shell 命令或破坏性仓库操作',
    blockedExamples: ['exec_shell', 'run_command', 'delete_repo'],
    rationale: 'PA 运行在无终端沙箱环境，任何未列入 18 项白名单的工具调用在网关层即被直接丢弃。',
  },
] as const;

export const PA_ALL_TOOL_NAMES: ReadonlySet<string> = new Set(PA_TOOL_REGISTRY.map((t) => t.name));

export const PA_L2_TOOL_NAMES: readonly string[] = PA_TOOL_REGISTRY
  .filter((t) => t.tier === 'L2')
  .map((t) => t.name);

/** 规范化禁用工具名称列表（过滤非法工具名、去重并保持注册表顺序） */
export function normalizeDisabledTools(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const requested = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string' && PA_ALL_TOOL_NAMES.has(item.trim())) {
      requested.add(item.trim());
    }
  }
  return PA_TOOL_REGISTRY.map((t) => t.name).filter((name) => requested.has(name));
}

/** 派生 L0/L1 客户端自动执行工具元数据表 */
export const PA_CLIENT_READ_TOOLS: Readonly<
  Record<string, { tier: 'L0' | 'L1'; label: string }>
> = Object.fromEntries(
  PA_TOOL_REGISTRY
    .filter((t): t is PaToolSpec & { tier: 'L0' | 'L1' } => t.tier === 'L0' || t.tier === 'L1')
    .map((t) => [t.name, { tier: t.tier, label: t.label }]),
);

/** 派生 L2 写操作审批卡白名单集合 */
export const PA_ACTION_CARD_TOOLS: ReadonlySet<string> = new Set(PA_L2_TOOL_NAMES);

/** 派生 OpenAI Chat Completions 格式的可用工具列表（按 disabledTools 动态过滤） */
export function getEnabledPaStreamTools(disabledTools?: readonly string[]) {
  const disabledSet = new Set(normalizeDisabledTools(disabledTools));
  return PA_TOOL_REGISTRY
    .filter((t) => !disabledSet.has(t.name))
    .map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
}

/** 派生 OpenAI /v1/responses 展平格式的可用工具列表（按 disabledTools 动态过滤） */
export function getEnabledPaResponsesTools(disabledTools?: readonly string[]) {
  const disabledSet = new Set(normalizeDisabledTools(disabledTools));
  return PA_TOOL_REGISTRY
    .filter((t) => !disabledSet.has(t.name))
    .map((t) => ({
      type: 'function' as const,
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
}

/** 全量 Chat Completions 工具定义（保持既有导出向后兼容） */
export const PA_STREAM_TOOLS = getEnabledPaStreamTools();
