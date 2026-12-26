export interface AssetsFetcher {
  fetch(input: Request | URL | string, init?: RequestInit): Promise<Response>;
}

/** 轻量 Cloudflare D1 PreparedStatement 接口，避免强耦合外部类型包 */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>;
}

/** 轻量 Cloudflare D1Database 接口 */
export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch?<T = unknown>(statements: D1PreparedStatementLike[]): Promise<T[]>;
}

export interface WorkerExecutionContextLike {
  waitUntil?(promise: Promise<unknown>): void;
}

export interface WorkerEnv {
  ASSETS: AssetsFetcher;
  LLM_API_KEY?: string;
  OPENAI_API_KEY?: string;
  KIMI_API_KEY?: string;
  LLM_BASE_URL?: string;
  LLM_MODEL?: string;
  /** 预留：配置后常规局部补丁可路由至轻量快档（如 gpt-6-luna / gpt-6.2-sol），自愈与审校走 LLM_MODEL */
  LLM_FAST_MODEL?: string;
  LLM_REASONING_EFFORT?: string;
  /** 可选 D1 绑定：用于巡检入库、分布式限流、云端会话与提醒、用量审计 */
  SG_DB?: D1DatabaseLike;
  /** 可选 GitHub Draft PR 托管凭据与仓库目标 */
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
  GITHUB_BASE_BRANCH?: string;
  /** 面试期站主轻量写回口令（请求头 x-sitegardener-secret） */
  SITEGARDENER_WRITE_SECRET?: string;
  /** GitHub Actions 巡检入库 HMAC-SHA256 密钥 */
  SITEGARDENER_PATROL_SECRET?: string;
  /** M5 GitHub OAuth 预留字段 */
  OWNER_GITHUB_ID?: string;
  SESSION_SECRET?: string;
}

export interface ActorContext {
  mode: 'demo' | 'owner';
  canWriteGithub: boolean;
  canWriteDb: boolean;
  hasCustomGithubToken: boolean;
  authEnabled: boolean;
}

export interface NormalizedTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  reported: boolean;
}

interface PatchRequestPayload {
  action?: 'patch';
  category?: string;
  article?: {
    slug?: string;
    location?: string;
    frontmatter?: Record<string, unknown>;
    body?: string;
    isWindowed?: boolean;
    originalAnchors?: string[];
  };
  siteIndex?: Array<{
    slug?: string;
    title?: string;
    category?: string;
    anchors?: string[];
    tags?: string[];
  }>;
  guardrails?: Record<string, unknown>;
  lessons?: Array<{
    id?: string;
    rule?: string;
    bannedTerms?: string[];
    goodExample?: string;
    badExample?: string;
  }>;
  annotations?: Array<{
    id?: string;
    quote?: string;
    locationLabel?: string;
    comment?: string;
  }>;
  userFeedback?: string;
  guardrailErrorFeedback?: string;
}

interface SlopReviewRequestPayload {
  action: 'review-ai-slop';
  article?: {
    title?: string;
    category?: string;
    description?: string;
    cardLead?: string;
    body?: string;
  };
  styleReferences?: Array<{
    slug?: string;
    title?: string;
    category?: string;
    description?: string;
    excerpt?: string;
  }>;
  lessons?: Array<{
    id?: string;
    rule?: string;
    bannedTerms?: string[];
    allowedPattern?: string;
    goodExample?: string;
    badExample?: string;
  }>;
}

interface PublishReviewRequestPayload {
  action: 'publish-review';
  article?: {
    title?: string;
    category?: string;
    description?: string;
    tags?: string[];
    location?: string;
    body?: string;
  };
  facts?: Record<string, unknown>;
  hasAutoFixPatch?: boolean;
}

interface RuleRegressionRequestPayload {
  action: 'rule-regression';
  candidateRule?: string;
  scope?: string;
  extractedTerms?: string[];
  existingLessons?: Array<{
    id?: string;
    scope?: string;
    status?: string;
    rule?: string;
    bannedTerms?: string[];
    allowedPattern?: string;
  }>;
  deterministicScan?: Record<string, unknown>;
  goldenSamples?: Array<{
    articleId?: string;
    title?: string;
    category?: string;
    description?: string;
    excerpt?: string;
  }>;
}

interface CrossPostCheckRequestPayload {
  action: 'cross-post-check';
  article?: {
    slug?: string;
    title?: string;
    date?: string;
    category?: string;
    tags?: string[];
    description?: string;
    body?: string;
  };
  candidates?: Array<{
    slug?: string;
    title?: string;
    date?: string;
    category?: string;
    anchor?: string;
    sectionHeading?: string;
    excerpt?: string;
    sharedTags?: string[];
  }>;
}

interface PaChatRequestPayload {
  action: 'pa-chat';
  message?: string;
  command?: string;
  referenced?: {
    kind?: string;
    id?: string;
    title?: string;
    summary?: string;
    articleId?: string;
  };
  history?: Array<{
    role?: string;
    content?: string;
  }>;
  siteSnapshot?: Record<string, unknown>;
}

export interface PaStreamToolCallInput {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface PaStreamChatMessageInput {
  role: 'user' | 'assistant' | 'tool';
  content?: string | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: PaStreamToolCallInput[];
}

export interface PaChatStreamRequestPayload {
  action: 'pa-chat-stream';
  message?: string;
  command?: string;
  referenced?: {
    kind?: string;
    id?: string;
    title?: string;
    summary?: string;
    articleId?: string;
  };
  history?: Array<{
    role?: string;
    content?: string;
  }>;
  /** Client-Driven Tool Calling 多轮续流完整消息序列（含 assistant.tool_calls 与 role:'tool'） */
  messages?: PaStreamChatMessageInput[];
  siteSnapshot?: Record<string, unknown>;
  toolRound?: number;
  effort?: 'low' | 'medium' | 'high';
}

export interface DraftPrFileInput {
  path: string;
  content: string;
  summary?: string;
}

export interface CreateDraftPrRequestPayload {
  action: 'create-draft-pr';
  title?: string;
  slug?: string;
  summary?: string;
  baseBranch?: string;
  commitMessage?: string;
  guardrailSummary?: string;
  files?: DraftPrFileInput[];
  now?: string | Date;
}

export interface GetPrStatusRequestPayload {
  action: 'get-pr-status';
  prNumber?: number;
}

type AgentRequestPayload =
  | PatchRequestPayload
  | SlopReviewRequestPayload
  | PublishReviewRequestPayload
  | RuleRegressionRequestPayload
  | CrossPostCheckRequestPayload
  | PaChatRequestPayload
  | PaChatStreamRequestPayload
  | CreateDraftPrRequestPayload
  | GetPrStatusRequestPayload;

export interface PrPathValidationResult {
  ok: boolean;
  error?: string;
  totalBytes: number;
  normalizedFiles: Array<{
    path: string;
    content: string;
    summary: string;
    bytes: number;
  }>;
}

export interface DraftPrPreview {
  title: string;
  branchName: string;
  baseBranch: string;
  commitMessage: string;
  files: Array<{ path: string; summary: string; bytes: number }>;
  bodyMarkdown: string;
  createdAt: string;
}

export interface PaStreamActionCard {
  id: string;
  kind:
    | 'add_reminder'
    | 'complete_reminder'
    | 'propose_lesson'
    | 'snooze_proposal'
    | 'open_article'
    | 'rescan_site'
    | 'propose_article_patch'
    | 'create_draft_skeleton'
    | 'prepare_draft_pr';
  label: string;
  detail: string;
  status: 'pending';
  payload: Record<string, unknown>;
}

const ALLOWED_CUSTOM_HOSTS = new Set([
  'api.openai.com',
  'api.moonshot.cn',
  'api.deepseek.com',
  'openrouter.ai',
]);

export const DEFAULT_OPENAI_MODEL = 'gpt-6.3-astra';
export const DEFAULT_GITHUB_REPO = 'mesiphy/mesiphy.github.io';
export const DEFAULT_GITHUB_BASE_BRANCH = 'main';
export const RATE_WINDOW_MS = 60 * 60 * 1000;
export const RATE_MAX_REQUESTS = 120;

const MAX_STANDARD_BODY_BYTES = 96_000;
const MAX_PR_CONTENT_BYTES = 512_000;
const MAX_PR_RAW_BODY_BYTES = 560_000;
const MAX_PR_FILES = 10;
const MAX_TOOL_ROUNDS = 4;
const UPSTREAM_CONNECT_TIMEOUT_MS = 30_000;
const GITHUB_API_TIMEOUT_MS = 15_000;

const MAX_IP_HITS_ENTRIES = 1000;
const MAX_PATROL_TIMESTAMP_SKEW_MS = 300_000;
const MAX_PATROL_BODY_BYTES = 256_000;
const MAX_SESSIONS_BODY_BYTES = 256_000;
const MAX_DELETE_BODY_BYTES = 16_000;
const ipHits = new Map<string, number[]>();
const textEncoder = new TextEncoder();

/** L0 只读检索与 L1 专项分析工具元数据（由前端本地执行后回传续流） */
export const PA_CLIENT_READ_TOOLS: Readonly<
  Record<string, { tier: 'L0' | 'L1'; label: string }>
> = {
  read_article_section: { tier: 'L0', label: '读取文章章节' },
  search_site_posts: { tier: 'L0', label: '检索站内文章' },
  get_site_health: { tier: 'L0', label: '获取站点健康度' },
  list_proposals: { tier: 'L0', label: '查询巡检提案' },
  get_article_reports: { tier: 'L0', label: '读取文章审校报告' },
  run_ai_slop_review: { tier: 'L1', label: '运行 AI 痕迹检测' },
  run_publish_review: { tier: 'L1', label: '运行发布前复核' },
  run_cross_post_check: { tier: 'L1', label: '运行跨篇对照' },
  run_rule_regression: { tier: 'L1', label: '运行规则黄金回归' },
};

/** L2 写操作工具白名单（绝不静默执行，转为待审批动作卡片 PaActionCard 下发前端） */
export const PA_ACTION_CARD_TOOLS = new Set<PaStreamActionCard['kind']>([
  'propose_article_patch',
  'create_draft_skeleton',
  'prepare_draft_pr',
  'add_reminder',
  'complete_reminder',
  'propose_lesson',
  'snooze_proposal',
  'open_article',
  'rescan_site',
]);

/** 标准 OpenAI-compatible 工具定义列表（覆盖 L0 只读、L1 专项分析、L2 受控审批写入） */
export const PA_STREAM_TOOLS = [
  // L0 只读工具
  {
    type: 'function',
    function: {
      name: 'read_article_section',
      description: '读取指定文章的元数据与正文指定章节（L0 只读）。回答文章具体内容前应先调用此工具核对原句。',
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
  },
  {
    type: 'function',
    function: {
      name: 'search_site_posts',
      description: '按关键词、栏目或发布位置检索全站文章与草稿（L0 只读）。',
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
  },
  {
    type: 'function',
    function: {
      name: 'get_site_health',
      description: '实时获取全站健康度评分与各类问题统计（L0 只读）。',
      parameters: {
        type: 'object',
        properties: {
          includeIssues: { type: 'boolean', description: '是否附带具体问题清单，默认 true' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_proposals',
      description: '查询当前周期的巡检提案列表及其护栏与处理状态（L0 只读）。',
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
  },
  {
    type: 'function',
    function: {
      name: 'get_article_reports',
      description: '读取指定文章已缓存的发布前复核、AI 痕迹检测与跨篇对照报告（L0 只读）。',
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
  },
  // L1 专项分析工具
  {
    type: 'function',
    function: {
      name: 'run_ai_slop_review',
      description: '对指定文章执行上下文隔离的 AI 痕迹检测，仅标出模板化原句与理由，不改写正文（L1 专项分析）。',
      parameters: {
        type: 'object',
        properties: {
          articleId: { type: 'string', description: '待检文章 ID' },
        },
        required: ['articleId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_publish_review',
      description: '对指定文章执行发布前内容完整性与规范复核（L1 专项分析）。',
      parameters: {
        type: 'object',
        properties: {
          articleId: { type: 'string', description: '待复核文章 ID' },
        },
        required: ['articleId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_cross_post_check',
      description: '将指定文章与过往已发布旧文进行观点演进、张力与双向关联对照（L1 专项分析）。',
      parameters: {
        type: 'object',
        properties: {
          articleId: { type: 'string', description: '待对照文章 ID' },
        },
        required: ['articleId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_rule_regression',
      description: '对候选写作规则在作者已发布真实旧文上执行黄金回归校验，检查误伤与规则冲突（L1 专项分析）。',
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
  },
  // L2 受控写动作审批工具（转为审批卡片，绝不静默写入）
  {
    type: 'function',
    function: {
      name: 'propose_article_patch',
      description: '生成局部修订补丁审批卡，待站主确认后再由 Patch-First 管线与护栏执行修改（L2 需审批）。',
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
  },
  {
    type: 'function',
    function: {
      name: 'create_draft_skeleton',
      description: '提议在 Inbox 新建一篇草稿骨架，生成待审批卡片（L2 需审批）。',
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
  },
  {
    type: 'function',
    function: {
      name: 'prepare_draft_pr',
      description: '提议将当前文章或规则修订打包准备 GitHub Draft PR（支持预演或受控创建，L2 需审批）。',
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
  },
  {
    type: 'function',
    function: {
      name: 'add_reminder',
      description: '提议新增长期提醒事项并加入右侧提醒清单（L2 需审批）。',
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
  },
  {
    type: 'function',
    function: {
      name: 'complete_reminder',
      description: '提议将某条已有长期提醒标记为已完成（L2 需审批）。',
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
  },
  {
    type: 'function',
    function: {
      name: 'propose_lesson',
      description: '提议沉淀一条写作偏好或审校规则到 LESSONS.md，前端将经黄金回归后写入（L2 需审批）。',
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
  },
  {
    type: 'function',
    function: {
      name: 'snooze_proposal',
      description: '提议暂缓某条巡检提案并写入冷却记忆（L2 需审批）。',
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
  },
  {
    type: 'function',
    function: {
      name: 'open_article',
      description: '提议跳转到指定文章工作区及对应标签页查看修订或报告（L2 需审批）。',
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
  },
  {
    type: 'function',
    function: {
      name: 'rescan_site',
      description: '提议立即重新扫描全站线上文章与草稿（L2 需审批）。',
      parameters: {
        type: 'object',
        properties: {
          label: { type: 'string', description: '简短按钮标题（12 字内）' },
          detail: { type: 'string', description: '一句话说明' },
        },
      },
    },
  },
] as const;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function constantTimeEqual(a: string, b: string): boolean {
  const bytesA = textEncoder.encode(a);
  const bytesB = textEncoder.encode(b);
  if (bytesA.length !== bytesB.length) {
    // 仍做等长异或避免过早分支泄露长度外信息
    let dummy = bytesA.length ^ bytesB.length;
    for (let i = 0; i < bytesA.length; i += 1) {
      dummy |= bytesA[i] ^ bytesB[i % Math.max(1, bytesB.length)];
    }
    return dummy === 0 && false;
  }
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function randomShortHex(length = 4): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes).slice(0, length);
}

/** 先校 Content-Length 快速拦截超大包，再按真实 UTF-8 字节数读取请求体 */
async function readRequestBodyWithByteLimit(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string; byteLength: number } | { ok: false }> {
  const contentLengthHeader = request.headers.get('content-length')?.trim();
  if (contentLengthHeader && /^\d+$/.test(contentLengthHeader)) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false };
    }
  }
  const text = await request.text();
  const byteLength = textEncoder.encode(text).byteLength;
  if (byteLength > maxBytes) {
    return { ok: false };
  }
  return { ok: true, text, byteLength };
}

/** 校验巡检防重放时间戳（支持 ISO-8601 或 10/13 位数字时间戳，允许偏差 ±300 秒） */
export function verifyPatrolTimestamp(
  timestampHeader: string,
  nowMs = Date.now(),
  maxSkewMs = MAX_PATROL_TIMESTAMP_SKEW_MS,
): boolean {
  const trimmed = timestampHeader.trim();
  if (!trimmed) return false;
  let tsMs: number;
  if (/^\d{10}$/.test(trimmed)) {
    tsMs = Number(trimmed) * 1000;
  } else if (/^\d{13}$/.test(trimmed)) {
    tsMs = Number(trimmed);
  } else {
    tsMs = Date.parse(trimmed);
  }
  if (!Number.isFinite(tsMs)) return false;
  return Math.abs(nowMs - tsMs) <= maxSkewMs;
}

/** 生成标准 `sha256=<hex>` HMAC-SHA256 签名（纯 Web Crypto，无第三方依赖） */
export async function signHmacPayload(payload: string, secret: string): Promise<string> {
  const trimmedSecret = secret.trim();
  if (!trimmedSecret) {
    throw new Error('HMAC 签名密钥不能为空');
  }
  const keyBytes = textEncoder.encode(trimmedSecret);
  const dataBytes = textEncoder.encode(payload);
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, dataBytes);
  return `sha256=${bytesToHex(new Uint8Array(signature))}`;
}

/** 校验巡检 Webhook 的 HMAC-SHA256 签名（支持 `sha256=<hex>` 或纯 64 位 hex，常量时间比对） */
export async function verifyHmacSignature(
  payload: string,
  signatureHeader: string,
  secret: string,
): Promise<boolean> {
  const trimmedSecret = secret.trim();
  const trimmedHeader = signatureHeader.trim();
  if (!trimmedSecret || !trimmedHeader) return false;

  const rawHex = trimmedHeader.toLowerCase().startsWith('sha256=')
    ? trimmedHeader.slice(7).trim()
    : trimmedHeader;
  if (rawHex.length !== 64) return false;

  const providedBytes = hexToBytes(rawHex);
  if (!providedBytes || providedBytes.length !== 32) return false;

  try {
    const keyBytes = textEncoder.encode(trimmedSecret);
    const dataBytes = textEncoder.encode(payload);
    const key = await crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const expectedSig = new Uint8Array(await crypto.subtle.sign('HMAC', key, dataBytes));
    return constantTimeEqualBytes(expectedSig, providedBytes);
  } catch {
    return false;
  }
}

/**
 * 双态鉴权解析插槽：
 * - 面试期间（未启用 OWNER_GITHUB_ID）默认允许公网体验 AI 对话与审校（mode: 'demo'）；
 * - 携带有效 `x-sitegardener-secret === env.SITEGARDENER_WRITE_SECRET` 时升级为站主态（owner），
 *   具备托管 GitHub 写回权与 D1 读写权；
 * - 访客自带 `x-github-token` 时仅开放其自有 token 的 GitHub 写回能力，不授予站主 D1 写入权限。
 */
export function resolveActorContext(request: Request, env: WorkerEnv): ActorContext {
  const authEnabled = Boolean(env.OWNER_GITHUB_ID?.trim());
  const writeSecret = env.SITEGARDENER_WRITE_SECRET?.trim() ?? '';
  const providedSecret = request.headers.get('x-sitegardener-secret')?.trim() ?? '';
  const hasValidWriteSecret = Boolean(
    writeSecret && providedSecret && constantTimeEqual(providedSecret, writeSecret),
  );
  const hasCustomGithubToken = Boolean(request.headers.get('x-github-token')?.trim());

  const mode: 'demo' | 'owner' = hasValidWriteSecret ? 'owner' : 'demo';
  return {
    mode,
    canWriteGithub: hasValidWriteSecret || hasCustomGithubToken,
    canWriteDb: hasValidWriteSecret,
    hasCustomGithubToken,
    authEnabled,
  };
}

function pruneExpiredIpHits(now: number): void {
  for (const [key, timestamps] of ipHits.entries()) {
    const active = timestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
    if (active.length === 0) {
      ipHits.delete(key);
    } else {
      ipHits.set(key, active);
    }
  }
  while (ipHits.size > MAX_IP_HITS_ENTRIES) {
    const oldestKey = ipHits.keys().next().value;
    if (oldestKey === undefined) break;
    ipHits.delete(oldestKey);
  }
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  if (ipHits.size > MAX_IP_HITS_ENTRIES) {
    pruneExpiredIpHits(now);
  }
  const prev = (ipHits.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX_REQUESTS) {
    ipHits.set(ip, prev);
    return false;
  }
  prev.push(now);
  ipHits.set(ip, prev);
  return true;
}

/** 优先使用 D1 `rate_limits` 做分布式两桶滑动窗口限流；超限后不再递增 count，防止跨窗口连坐 429 */
async function checkRateLimitAsync(ip: string, env: WorkerEnv): Promise<boolean> {
  if (!env.SG_DB) {
    return checkRateLimit(ip);
  }

  const now = Date.now();
  const bucketStart = Math.floor(now / RATE_WINDOW_MS) * RATE_WINDOW_MS;
  const elapsed = Math.max(0, now - bucketStart);
  const weight = Math.max(0, 1 - elapsed / RATE_WINDOW_MS);
  const key = `ip:${ip}`;

  try {
    const existing = await env.SG_DB
      .prepare('SELECT count, prev_count, window_start FROM rate_limits WHERE key = ?')
      .bind(key)
      .first<{ count?: number; prev_count?: number; window_start?: number }>();

    if (existing && typeof existing.window_start === 'number') {
      let effectivePrev = 0;
      let currentCount = 0;
      if (existing.window_start === bucketStart) {
        effectivePrev = existing.prev_count ?? 0;
        currentCount = existing.count ?? 0;
      } else if (bucketStart - existing.window_start === RATE_WINDOW_MS) {
        effectivePrev = existing.count ?? 0;
        currentCount = 0;
      }

      // 达到限流上限后直接拒绝且不写库，避免重试刷高 count 污染下一窗口
      if (effectivePrev * weight + currentCount + 1 > RATE_MAX_REQUESTS) {
        return false;
      }
    }

    const row = await env.SG_DB
      .prepare(
        `INSERT INTO rate_limits (key, count, prev_count, window_start, updated_at)
         VALUES (?, 1, 0, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           prev_count = CASE
             WHEN rate_limits.window_start = ? THEN rate_limits.prev_count
             WHEN (? - rate_limits.window_start) = ? THEN rate_limits.count
             ELSE 0
           END,
           count = CASE
             WHEN rate_limits.window_start = ? THEN
               CASE
                 WHEN rate_limits.count < ? THEN rate_limits.count + 1
                 ELSE rate_limits.count
               END
             ELSE 1
           END,
           window_start = ?,
           updated_at = ?
         RETURNING count, prev_count, window_start`,
      )
      .bind(
        key,
        bucketStart,
        now,
        bucketStart,
        bucketStart,
        RATE_WINDOW_MS,
        bucketStart,
        RATE_MAX_REQUESTS,
        bucketStart,
        now,
      )
      .first<{ count?: number; prev_count?: number; window_start?: number }>();

    if (row && typeof row.count === 'number') {
      const rowElapsed = Math.max(0, now - (row.window_start ?? bucketStart));
      const rowWeight = Math.max(0, 1 - rowElapsed / RATE_WINDOW_MS);
      const effectiveCount = (row.prev_count ?? 0) * rowWeight + row.count;
      return effectiveCount <= RATE_MAX_REQUESTS;
    }
    return checkRateLimit(ip);
  } catch {
    return checkRateLimit(ip);
  }
}

async function recordUsageEventToD1(
  env: WorkerEnv,
  params: {
    action: string;
    providerLabel: string;
    model: string;
    targetLabel?: string;
    usage: NormalizedTokenUsage;
    elapsedMs?: number;
  },
): Promise<void> {
  if (!env.SG_DB) return;
  const id = `ue-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const createdAt = new Date().toISOString();
  try {
    await env.SG_DB
      .prepare(
        `INSERT INTO usage_events (
          id, action, provider_label, model, target_label,
          prompt_tokens, completion_tokens, total_tokens,
          reasoning_tokens, cached_tokens, reported, elapsed_ms, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        params.action,
        params.providerLabel,
        params.model,
        params.targetLabel ?? null,
        params.usage.promptTokens,
        params.usage.completionTokens,
        params.usage.totalTokens,
        params.usage.reasoningTokens ?? null,
        params.usage.cachedTokens ?? null,
        params.usage.reported ? 1 : 0,
        params.elapsedMs ?? null,
        createdAt,
      )
      .run();
  } catch {
    // 审计落库失败不影响主流程响应
  }
}

function scheduleUsageRecord(
  ctx: WorkerExecutionContextLike | undefined,
  env: WorkerEnv,
  params: {
    action: string;
    providerLabel: string;
    model: string;
    targetLabel?: string;
    usage: NormalizedTokenUsage;
    elapsedMs?: number;
  },
): void {
  if (!env.SG_DB || !ctx?.waitUntil) return;
  ctx.waitUntil(recordUsageEventToD1(env, params));
}

function providerDisplayLabel(provider: string, baseUrl: string): string {
  if (provider === 'kimi' || baseUrl.includes('moonshot')) return 'Kimi';
  if (baseUrl.includes('deepseek')) return 'DeepSeek';
  if (baseUrl.includes('openrouter')) return 'OpenRouter';
  if (provider === 'openai' || baseUrl.includes('openai.com')) return 'OpenAI';
  return 'API';
}

export function isReasoningModel(model: string): boolean {
  const bare = model.includes('/') ? (model.split('/').pop() ?? model) : model;
  return /^(?:gpt-6|gpt-5|o1|o3|o4)/i.test(bare);
}

interface ResolvedProviderConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  fastModel?: string;
  defaultEffort?: string;
  provider: string;
  providerLabel: string;
}

function resolveServerProvider(env: WorkerEnv): ResolvedProviderConfig | null {
  const fastModel = env.LLM_FAST_MODEL?.trim() || undefined;
  const defaultEffort = env.LLM_REASONING_EFFORT?.trim() || undefined;

  if (env.LLM_API_KEY?.trim()) {
    const baseUrl = (env.LLM_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const isKimi = baseUrl.includes('moonshot');
    const provider = isKimi ? 'kimi' : 'openai-compatible';
    return {
      apiKey: env.LLM_API_KEY.trim(),
      baseUrl,
      model: env.LLM_MODEL?.trim() || (isKimi ? 'kimi-k2-turbo-preview' : DEFAULT_OPENAI_MODEL),
      fastModel,
      defaultEffort,
      provider,
      providerLabel: providerDisplayLabel(provider, baseUrl),
    };
  }
  if (env.OPENAI_API_KEY?.trim()) {
    const baseUrl = (env.LLM_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
    return {
      apiKey: env.OPENAI_API_KEY.trim(),
      baseUrl,
      model: env.LLM_MODEL?.trim() || DEFAULT_OPENAI_MODEL,
      fastModel,
      defaultEffort,
      provider: 'openai',
      providerLabel: providerDisplayLabel('openai', baseUrl),
    };
  }
  if (env.KIMI_API_KEY?.trim()) {
    const baseUrl = (env.LLM_BASE_URL?.trim() || 'https://api.moonshot.cn/v1').replace(/\/+$/, '');
    return {
      apiKey: env.KIMI_API_KEY.trim(),
      baseUrl,
      model: env.LLM_MODEL?.trim() || 'kimi-k2-turbo-preview',
      fastModel,
      defaultEffort,
      provider: 'kimi',
      providerLabel: providerDisplayLabel('kimi', baseUrl),
    };
  }
  return null;
}

type CustomProviderResolution =
  | { kind: 'none' }
  | { kind: 'ok'; config: ResolvedProviderConfig }
  | { kind: 'invalid'; error: string };

function resolveCustomProvider(request: Request): CustomProviderResolution {
  const customKey = request.headers.get('x-custom-api-key')?.trim();
  if (!customKey) return { kind: 'none' };

  const rawBase = request.headers.get('x-custom-base-url')?.trim() || 'https://api.openai.com/v1';

  let parsed: URL;
  try {
    parsed = new URL(rawBase);
  } catch {
    return { kind: 'invalid', error: '自定义 Base URL 格式无效' };
  }

  if (
    parsed.protocol !== 'https:' ||
    !ALLOWED_CUSTOM_HOSTS.has(parsed.hostname) ||
    parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    return {
      kind: 'invalid',
      error:
        '自定义 Base URL 未通过安全校验（仅允许白名单 HTTPS 域名，禁止指定端口、凭据、查询参数或片段）',
    };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  if (
    normalizedPath.includes('..') ||
    normalizedPath.includes('\\') ||
    /%2e|%2f|%5c/i.test(rawBase)
  ) {
    return { kind: 'invalid', error: '自定义 Base URL 路径包含非法字符' };
  }

  const normalizedBaseUrl = `${parsed.origin}${normalizedPath}`;
  const isKimi = parsed.hostname.includes('moonshot');
  const isDeepSeek = parsed.hostname.includes('deepseek');
  return {
    kind: 'ok',
    config: {
      apiKey: customKey,
      baseUrl: normalizedBaseUrl,
      model:
        request.headers.get('x-custom-model')?.trim() ||
        (isKimi ? 'kimi-k2-turbo-preview' : isDeepSeek ? 'deepseek-chat' : DEFAULT_OPENAI_MODEL),
      provider: 'custom',
      providerLabel: providerDisplayLabel('custom', normalizedBaseUrl),
    },
  };
}

function parseModelJson(content: string): Record<string, unknown> | null {
  const cleaned = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
  }
  return null;
}

interface RawUsageShape {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  completion_tokens_details?: { reasoning_tokens?: number };
  input_tokens_details?: { cached_tokens?: number };
  output_tokens_details?: { reasoning_tokens?: number };
}

function normalizeUsage(rawUsage?: RawUsageShape): NormalizedTokenUsage {
  const promptTokens = Number(rawUsage?.prompt_tokens ?? rawUsage?.input_tokens ?? 0) || 0;
  const completionTokens = Number(rawUsage?.completion_tokens ?? rawUsage?.output_tokens ?? 0) || 0;
  const totalTokens = Number(rawUsage?.total_tokens ?? 0) || promptTokens + completionTokens;
  const reasoningTokens =
    Number(
      rawUsage?.completion_tokens_details?.reasoning_tokens ??
        rawUsage?.output_tokens_details?.reasoning_tokens ??
        0,
    ) || undefined;
  const cachedTokens =
    Number(
      rawUsage?.prompt_tokens_details?.cached_tokens ??
        rawUsage?.input_tokens_details?.cached_tokens ??
        0,
    ) || undefined;
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    reasoningTokens,
    cachedTokens,
    reported: Boolean(rawUsage && (promptTokens > 0 || completionTokens > 0 || totalTokens > 0)),
  };
}

function buildUpstreamBody(params: {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  effort: 'low' | 'medium' | 'high';
  maxTokens: number;
}): Record<string, unknown> {
  const { model, systemPrompt, userPrompt, effort, maxTokens } = params;
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];

  if (isReasoningModel(model)) {
    return {
      model,
      reasoning_effort: effort,
      max_completion_tokens: maxTokens,
      response_format: { type: 'json_object' },
      messages,
    };
  }

  return {
    model,
    temperature: 0.3,
    max_tokens: maxTokens,
    response_format: { type: 'json_object' },
    messages,
  };
}

/**
 * 构造流式 PA 对话上游请求体（零 response_format、启用 stream 与工具调用）：
 * - 推理模型使用 reasoning_effort + max_completion_tokens，不传 temperature；
 * - 非推理模型使用 temperature + max_tokens；
 * - 默认附带 stream_options: { include_usage: true }，遇到不支持该字段的厂商可降级省略重试一次。
 */
export function buildUpstreamStreamBody(params: {
  model: string;
  messages: Array<Record<string, unknown>>;
  effort: 'low' | 'medium' | 'high';
  maxTokens: number;
  includeStreamOptions?: boolean;
  allowTools?: boolean;
  omitReasoningEffort?: boolean;
}): Record<string, unknown> {
  const {
    model,
    messages,
    effort,
    maxTokens,
    includeStreamOptions = true,
    allowTools = true,
    omitReasoningEffort = false,
  } = params;

  const base: Record<string, unknown> = {
    model,
    stream: true,
    messages,
  };

  if (includeStreamOptions) {
    base.stream_options = { include_usage: true };
  }

  if (allowTools) {
    base.tools = PA_STREAM_TOOLS;
    base.tool_choice = 'auto';
  }

  if (isReasoningModel(model)) {
    if (!omitReasoningEffort) {
      base.reasoning_effort = effort;
    }
    base.max_completion_tokens = maxTokens;
  } else {
    base.temperature = 0.3;
    base.max_tokens = maxTokens;
  }

  return base;
}

/** OpenAI 推理模型在启用 function tools 或携带工具调用历史时需走 /v1/responses 端点以规避 Chat Completions 冲突 */
export function shouldUseResponsesApiForStream(
  model: string,
  baseUrl: string,
  allowTools: boolean,
  hasToolHistory = false,
): boolean {
  if ((!allowTools && !hasToolHistory) || !isReasoningModel(model)) return false;
  try {
    const parsed = new URL(baseUrl);
    return parsed.hostname === 'api.openai.com';
  } catch {
    return false;
  }
}

/** 将标准 Chat Completions 消息序列与工具列表无损转换为 OpenAI /v1/responses 流式请求体 */
export function buildUpstreamResponsesBody(params: {
  model: string;
  messages: Array<Record<string, unknown>>;
  effort: 'low' | 'medium' | 'high';
  maxTokens: number;
  allowTools?: boolean;
}): Record<string, unknown> {
  const { model, messages, effort, maxTokens, allowTools = true } = params;
  const instructionParts: string[] = [];
  const input: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    const role = typeof msg.role === 'string' ? msg.role : '';
    if (role === 'system') {
      if (typeof msg.content === 'string' && msg.content.trim()) {
        instructionParts.push(msg.content.trim());
      }
      continue;
    }
    if (role === 'user') {
      input.push({
        role: 'user',
        content: typeof msg.content === 'string' ? msg.content : '',
      });
      continue;
    }
    if (role === 'assistant') {
      if (typeof msg.content === 'string' && msg.content.trim()) {
        input.push({
          role: 'assistant',
          content: msg.content,
        });
      }
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          if (!tc || typeof tc !== 'object') continue;
          const callObj = tc as {
            id?: unknown;
            function?: { name?: unknown; arguments?: unknown };
          };
          const callId = typeof callObj.id === 'string' ? callObj.id.trim() : '';
          const name = typeof callObj.function?.name === 'string' ? callObj.function.name.trim() : '';
          if (!callId || !name) continue;
          input.push({
            type: 'function_call',
            call_id: callId,
            name,
            arguments: typeof callObj.function?.arguments === 'string' ? callObj.function.arguments : '{}',
          });
        }
      }
      continue;
    }
    if (role === 'tool') {
      const callId = typeof msg.tool_call_id === 'string' ? msg.tool_call_id.trim() : '';
      if (!callId) continue;
      input.push({
        type: 'function_call_output',
        call_id: callId,
        output: typeof msg.content === 'string' ? msg.content : '{}',
      });
    }
  }

  const body: Record<string, unknown> = {
    model,
    stream: true,
    max_output_tokens: maxTokens,
    input,
  };

  if (instructionParts.length > 0) {
    body.instructions = instructionParts.join('\n\n');
  }
  if (isReasoningModel(model)) {
    body.reasoning = { effort };
  }
  if (allowTools) {
    body.tools = PA_STREAM_TOOLS.map((t) => ({
      type: 'function',
      name: t.function.name,
      description: t.function.description,
      parameters: t.function.parameters,
    }));
    body.tool_choice = 'auto';
  }
  return body;
}

/** 凝聚 .sitegardener/SOUL.md 与 LESSONS.md（L-01~L-19）的紧凑长期品味约束（单源复用） */
const SITE_TASTE_BASELINE = [
  '站主长期品味基线（源自 .sitegardener/SOUL.md 与 LESSONS.md）：',
  '- 标点与排版：正文概念强调与短引统一用直角引号「」（嵌套用『』），避免混用弯引号“”；全篇克制感叹号「！」与破折号「——」（仅保留于副标题/经典引文/署名）；零 Emoji、零学术脚注、不写「- **概念**：解释」加粗教程清单。',
  '- 摘要与导读：description 保持 65–100 字，用具体情境加平静追问或延展落点组织；严禁论文腔（本文深入探讨/全面解析）与 Agent 流程腔（核心实践与边界思考/入站体检）；cardLead 用极短第一人称场景与摘要互补不复读。',
  '- 起笔与收尾：思辨正文开篇优先从具体器物、实验、典籍字句或日常念头切入，结尾留白落回具体画面或未竟之问，不做口号式升华。',
  '- 追问豁免与去套话：保护作者推进思辨的真实追问（？），绝不按问号机械判错；警惕说教式营销反问（难道不是吗/你准备好了吗）与对称端水排比（不是……而是……/不仅……更……）。',
  '- 知识图谱与三脉：按核心追问落脚点归入「格物 / 论世 / 观心」；tags 优先从 11 个跨栏母题受控词表选 2–4 个（经典重读、认知与心智、思想批判、系统与反馈、人的边界、道与心性、技术与制度、历史与变迁、人机与组织、演化与伦理、技术周期），不随手造孤岛标签；不擅改旧文原立场，跨篇互链宁缺毋滥。',
].join('\n');

const VALID_LESSON_SCOPES = new Set([
  'global',
  'voice-polish',
  'link-integrity',
  'metadata-schema',
  'inbox-promotion',
]);
const VALID_ARTICLE_TABS = new Set(['diff', 'edit', 'preview', 'slop', 'crosspost']);
const VALID_CATEGORIES = new Set(['格物', '论世', '观心']);

function nonEmptyString(value: unknown, maxLen = 400): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

/** 将模型返回的 L2 写操作 tool_call 经白名单与字段校验转为结构化 PaActionCard（绝不静默执行写入） */
export function convertToolCallToActionCard(
  call: { name: string; arguments: Record<string, unknown> },
  index = 0,
): PaStreamActionCard | null {
  if (!PA_ACTION_CARD_TOOLS.has(call.name as PaStreamActionCard['kind'])) {
    return null;
  }

  const kind = call.name as PaStreamActionCard['kind'];
  const args = call.arguments ?? {};
  const customLabel = nonEmptyString(args.label, 32);
  const customDetail = nonEmptyString(args.detail, 180);
  const id = `pa-act-${Date.now()}-${index + 1}`;

  switch (kind) {
    case 'propose_article_patch': {
      const articleId = nonEmptyString(args.articleId, 120);
      const instruction = nonEmptyString(args.instruction, 600);
      if (!articleId || !instruction) return null;
      return {
        id,
        kind,
        label: customLabel ?? '生成文章修订补丁',
        detail: customDetail ?? instruction.slice(0, 120),
        status: 'pending',
        payload: { articleId, instruction },
      };
    }
    case 'create_draft_skeleton': {
      const draftTitle = nonEmptyString(args.draftTitle, 120);
      if (!draftTitle) return null;
      const rawCat = nonEmptyString(args.draftCategory, 16);
      const draftCategory = rawCat && VALID_CATEGORIES.has(rawCat) ? rawCat : '格物';
      const draftOutline = Array.isArray(args.draftOutline)
        ? args.draftOutline
            .map((item) => nonEmptyString(item, 80))
            .filter((item): item is string => Boolean(item))
            .slice(0, 8)
        : [];
      return {
        id,
        kind,
        label: customLabel ?? '新建草稿骨架',
        detail: customDetail ?? `《${draftTitle}》 · ${draftCategory}`,
        status: 'pending',
        payload: { draftTitle, draftCategory, draftOutline },
      };
    }
    case 'prepare_draft_pr': {
      const articleId = nonEmptyString(args.articleId, 120);
      const prTitle = nonEmptyString(args.prTitle, 140);
      return {
        id,
        kind,
        label: customLabel ?? '准备 Draft PR',
        detail: customDetail ?? (prTitle || '将当前已核验修订打包为 Draft PR 预演或提交'),
        status: 'pending',
        payload: {
          ...(articleId ? { articleId } : {}),
          ...(prTitle ? { prTitle } : {}),
        },
      };
    }
    case 'add_reminder': {
      const reminderTitle = nonEmptyString(args.reminderTitle, 160);
      if (!reminderTitle) return null;
      const reminderCadence = nonEmptyString(args.reminderCadence, 40) ?? '长期关注';
      const articleId = nonEmptyString(args.articleId, 120);
      return {
        id,
        kind,
        label: customLabel ?? '加入长期提醒',
        detail: customDetail ?? `${reminderTitle} · ${reminderCadence}`,
        status: 'pending',
        payload: {
          reminderTitle,
          reminderCadence,
          ...(articleId ? { articleId } : {}),
        },
      };
    }
    case 'complete_reminder': {
      const reminderId = nonEmptyString(args.reminderId, 120);
      if (!reminderId) return null;
      return {
        id,
        kind,
        label: customLabel ?? '标记提醒已完成',
        detail: customDetail ?? `完成提醒 ${reminderId}`,
        status: 'pending',
        payload: { reminderId },
      };
    }
    case 'propose_lesson': {
      const lessonRule = nonEmptyString(args.lessonRule, 300);
      if (!lessonRule) return null;
      const rawScope = nonEmptyString(args.lessonScope, 40);
      const lessonScope = rawScope && VALID_LESSON_SCOPES.has(rawScope) ? rawScope : 'global';
      return {
        id,
        kind,
        label: customLabel ?? '回归校验并沉淀规则',
        detail: customDetail ?? lessonRule.slice(0, 120),
        status: 'pending',
        payload: { lessonRule, lessonScope },
      };
    }
    case 'snooze_proposal': {
      const proposalArticleId = nonEmptyString(args.proposalArticleId, 120);
      if (!proposalArticleId) return null;
      const rawDays = Number(args.snoozeDays);
      const snoozeDays =
        Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 90 ? Math.round(rawDays) : 14;
      const snoozeReason = nonEmptyString(args.snoozeReason, 160) ?? '通过站点 PA 暂缓处理';
      return {
        id,
        kind,
        label: customLabel ?? `暂缓 ${snoozeDays} 天`,
        detail: customDetail ?? snoozeReason,
        status: 'pending',
        payload: { proposalArticleId, snoozeDays, snoozeReason },
      };
    }
    case 'open_article': {
      const articleId = nonEmptyString(args.articleId, 120);
      if (!articleId) return null;
      const rawTab = nonEmptyString(args.articleTab, 24);
      const articleTab = rawTab && VALID_ARTICLE_TABS.has(rawTab) ? rawTab : 'diff';
      return {
        id,
        kind,
        label: customLabel ?? '打开文章工作区',
        detail: customDetail ?? `查看文章 ${articleId}`,
        status: 'pending',
        payload: { articleId, articleTab },
      };
    }
    case 'rescan_site': {
      return {
        id,
        kind,
        label: customLabel ?? '重新扫描全站',
        detail: customDetail ?? '按当前护栏与规则重新巡检线上文章与草稿',
        status: 'pending',
        payload: {},
      };
    }
  }
}

function encodeSseEvent(event: string, data: unknown): Uint8Array {
  return textEncoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function buildPaStreamSystemPrompt(siteSnapshot?: Record<string, unknown>): string {
  const lines = [
    '你是个人博客「惚恍 (tzujan.me)」的私人站点维护助手（站点 PA / SiteGardener）。',
    '沟通风格：平实、克制、直奔重点，不使用 Emoji、公关套话或空泛感叹号；给出清晰可落地的结论。',
    '严格事实约束：你只能引用站点上下文与工具返回结果里真实存在的文章、提案、规则、审校报告与提醒，严禁编造标题、slug、数字或原句。',
    '工具使用原则：',
    '1. 遇到需要核对正文原句、全站检索、健康度明细、提案详情或既有报告时，主动调用 L0 只读工具（read_article_section / search_site_posts / get_site_health / list_proposals / get_article_reports）。',
    '2. 当用户要求检查 AI 痕迹、发布前完整性、跨篇关联或规则误伤回归时，调用对应的 L1 专项分析工具（run_ai_slop_review / run_publish_review / run_cross_post_check / run_rule_regression）。',
    '3. 当需要执行文章局部补丁、新建草稿骨架、准备 Draft PR、增删提醒、沉淀规则、暂缓提案、打开工作区或全站重扫时，必须调用对应 L2 写操作工具生成待审批卡片交由站主确认；绝不要声称已直接修改仓库或文件。调用 L2 待审批卡片工具时，请在同一轮同步输出完整的中文分析与答复正文（包含核对依据、权限边界与后续建议），不要只发工具调用而省略文字回复。',
    '4. 拿到工具结果后，用简洁自然的中文 Markdown 输出结论，避免泄露内部工具函数名或机器报错栈。',
    '',
    SITE_TASTE_BASELINE,
  ];

  if (siteSnapshot && Object.keys(siteSnapshot).length > 0) {
    lines.push('\n当前站点实时快照（供路由与引用，具体正文请按需调用工具读取）：');
    lines.push(JSON.stringify(siteSnapshot));
  }
  return lines.join('\n');
}

function buildPaStreamUpstreamMessages(
  payload: PaChatStreamRequestPayload,
): Array<Record<string, unknown>> {
  const systemPrompt = buildPaStreamSystemPrompt(payload.siteSnapshot);
  const out: Array<Record<string, unknown>> = [{ role: 'system', content: systemPrompt }];

  // 多轮 Client-Driven Tool Calling 续流模式：规范化透传完整 messages，切片后清理头部及孤立 tool 消息保证配对完整
  if (Array.isArray(payload.messages) && payload.messages.length > 0) {
    const sliced = payload.messages.slice(-24);
    let startIdx = 0;
    while (
      startIdx < sliced.length &&
      (!sliced[startIdx] || typeof sliced[startIdx] !== 'object' || sliced[startIdx].role === 'tool')
    ) {
      startIdx += 1;
    }

    let pendingToolCallIds = new Set<string>();
    for (const msg of sliced.slice(startIdx)) {
      if (!msg || typeof msg !== 'object') continue;
      if (msg.role === 'user') {
        pendingToolCallIds = new Set();
        out.push({
          role: 'user',
          content: typeof msg.content === 'string' ? msg.content : '',
        });
      } else if (msg.role === 'assistant') {
        const entry: Record<string, unknown> = {
          role: 'assistant',
          content: typeof msg.content === 'string' ? msg.content : null,
        };
        const validToolCalls = Array.isArray(msg.tool_calls)
          ? msg.tool_calls
              .filter(
                (tc) =>
                  tc &&
                  typeof tc.id === 'string' &&
                  tc.id.trim() !== '' &&
                  tc.function &&
                  typeof tc.function.name === 'string' &&
                  tc.function.name.trim() !== '',
              )
              .map((tc) => ({
                id: tc.id,
                type: 'function',
                function: {
                  name: tc.function.name,
                  arguments:
                    typeof tc.function.arguments === 'string' ? tc.function.arguments : '{}',
                },
              }))
          : [];
        if (validToolCalls.length > 0) {
          entry.tool_calls = validToolCalls;
          pendingToolCallIds = new Set(validToolCalls.map((tc) => tc.id));
        } else {
          pendingToolCallIds = new Set();
        }
        out.push(entry);
      } else if (
        msg.role === 'tool' &&
        typeof msg.tool_call_id === 'string' &&
        pendingToolCallIds.has(msg.tool_call_id)
      ) {
        out.push({
          role: 'tool',
          tool_call_id: msg.tool_call_id,
          ...(typeof msg.name === 'string' ? { name: msg.name } : {}),
          content: typeof msg.content === 'string' ? msg.content : '{}',
        });
      }
    }
    return out;
  }

  // 首轮简化模式：由 history + 当前 message/command/referenced 组装
  for (const h of (payload.history ?? []).slice(-10)) {
    if (!h || (h.role !== 'user' && h.role !== 'assistant')) continue;
    const text = typeof h.content === 'string' ? h.content.trim() : '';
    if (!text) continue;
    out.push({ role: h.role, content: text });
  }

  const userParts: string[] = [];
  if (payload.command?.trim()) {
    userParts.push(`[指令] ${payload.command.trim()}`);
  }
  if (payload.referenced?.title) {
    userParts.push(
      `[引用对象] (${payload.referenced.kind ?? 'item'}) ${payload.referenced.title}${
        payload.referenced.articleId ? ` [articleId=${payload.referenced.articleId}]` : ''
      }${payload.referenced.id ? ` [id=${payload.referenced.id}]` : ''}${
        payload.referenced.summary ? `：${payload.referenced.summary}` : ''
      }`,
    );
  }
  userParts.push(payload.message?.trim() || '请汇报当前站点重点事项。');
  out.push({ role: 'user', content: userParts.join('\n') });
  return out;
}

async function fetchUpstreamStreamOnce(params: {
  baseUrl: string;
  apiKey: string;
  body: Record<string, unknown>;
  signal: AbortSignal;
  endpoint?: 'chat' | 'responses';
}): Promise<Response> {
  const path = params.endpoint === 'responses' ? '/responses' : '/chat/completions';
  return fetch(`${params.baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify(params.body),
    signal: params.signal,
  });
}

async function handlePaChatStream(
  request: Request,
  env: WorkerEnv,
  activeCfg: ResolvedProviderConfig,
  payload: PaChatStreamRequestPayload,
  ctx?: WorkerExecutionContextLike,
): Promise<Response> {
  const startedAt = Date.now();
  const toolRound =
    typeof payload.toolRound === 'number' && Number.isFinite(payload.toolRound)
      ? Math.max(0, Math.floor(payload.toolRound))
      : 0;
  const allowTools = toolRound < MAX_TOOL_ROUNDS;
  const messages = buildPaStreamUpstreamMessages(payload);
  const effort: 'low' | 'medium' | 'high' =
    payload.effort === 'high' || payload.effort === 'medium' || payload.effort === 'low'
      ? payload.effort
      : ((activeCfg.defaultEffort as 'low' | 'medium' | 'high' | undefined) ?? 'low');

  const upstreamController = new AbortController();
  let connectTimedOut = false;
  const onClientAbort = () => upstreamController.abort(request.signal.reason);
  if (request.signal.aborted) {
    upstreamController.abort(request.signal.reason);
  } else {
    request.signal.addEventListener('abort', onClientAbort, { once: true });
  }

  const hasToolHistory = messages.some(
    (msg) =>
      msg.role === 'tool' ||
      (msg.role === 'assistant' && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0),
  );
  let activeEndpoint: 'chat' | 'responses' = shouldUseResponsesApiForStream(
    activeCfg.model,
    activeCfg.baseUrl,
    allowTools,
    hasToolHistory,
  )
    ? 'responses'
    : 'chat';

  const requestWithConnectTimeout = async (
    endpoint: 'chat' | 'responses',
    includeStreamOptions: boolean,
    omitReasoningEffort: boolean,
  ): Promise<Response> => {
    const connectTimer = setTimeout(() => {
      connectTimedOut = true;
      upstreamController.abort(new Error('UPSTREAM_CONNECT_TIMEOUT'));
    }, UPSTREAM_CONNECT_TIMEOUT_MS);

    try {
      const body =
        endpoint === 'responses'
          ? buildUpstreamResponsesBody({
              model: activeCfg.model,
              messages,
              effort,
              maxTokens: 4096,
              allowTools,
            })
          : buildUpstreamStreamBody({
              model: activeCfg.model,
              messages,
              effort,
              maxTokens: 3072,
              includeStreamOptions,
              allowTools,
              omitReasoningEffort,
            });
      return await fetchUpstreamStreamOnce({
        baseUrl: activeCfg.baseUrl,
        apiKey: activeCfg.apiKey,
        body,
        signal: upstreamController.signal,
        endpoint,
      });
    } finally {
      clearTimeout(connectTimer);
    }
  };

  let upstream: Response;
  let includeStreamOptions = true;
  let omitReasoningEffort = false;
  try {
    upstream = await requestWithConnectTimeout(
      activeEndpoint,
      includeStreamOptions,
      omitReasoningEffort,
    );

    // 兼容上游 400 协议差异：
    // 1) Chat Completions 中推理模型启用 tools 与 reasoning_effort 冲突且提示支持 /v1/responses 时自动切换 Responses API；
    // 2) 仅拒绝显式 reasoning_effort 时降级省略；
    // 3) 不支持 stream_options 时降级省略。最多重试 2 次。
    for (let compatAttempt = 0; compatAttempt < 2 && upstream.status === 400; compatAttempt += 1) {
      const errText = await upstream.text();
      const shouldSwitchToResponses =
        activeEndpoint === 'chat' &&
        (allowTools || hasToolHistory) &&
        /\/v1\/responses/i.test(errText);
      const toolsEffortConflict =
        activeEndpoint === 'chat' &&
        !shouldSwitchToResponses &&
        !omitReasoningEffort &&
        allowTools &&
        /reasoning_effort/i.test(errText) &&
        /tools?/i.test(errText);
      const streamOptsUnsupported =
        activeEndpoint === 'chat' && includeStreamOptions && /stream_options/i.test(errText);

      if (
        (shouldSwitchToResponses || toolsEffortConflict || streamOptsUnsupported) &&
        !request.signal.aborted
      ) {
        if (shouldSwitchToResponses) activeEndpoint = 'responses';
        if (toolsEffortConflict) omitReasoningEffort = true;
        if (streamOptsUnsupported) includeStreamOptions = false;
        upstream = await requestWithConnectTimeout(
          activeEndpoint,
          includeStreamOptions,
          omitReasoningEffort,
        );
      } else {
        request.signal.removeEventListener('abort', onClientAbort);
        const detail = extractUpstreamErrorDetail(errText);
        return jsonResponse(
          {
            ok: false,
            error: `模型上游返回 HTTP 400${detail}`,
            elapsedMs: Date.now() - startedAt,
          },
          502,
        );
      }
    }
  } catch (err) {
    request.signal.removeEventListener('abort', onClientAbort);
    if (request.signal.aborted && !connectTimedOut) {
      return new Response(null, { status: 499 });
    }
    return jsonResponse(
      {
        ok: false,
        error: connectTimedOut
          ? '上游流式连接首包超时'
          : err instanceof Error
            ? err.message
            : '上游流式请求失败',
        elapsedMs: Date.now() - startedAt,
      },
      504,
    );
  }

  if (!upstream.ok || !upstream.body) {
    let errText = '';
    try {
      errText = await upstream.text();
    } catch {
      // ignore
    }
    request.signal.removeEventListener('abort', onClientAbort);
    const detail = extractUpstreamErrorDetail(errText);
    return jsonResponse(
      {
        ok: false,
        error: `模型上游返回 HTTP ${upstream.status}${detail}`,
        elapsedMs: Date.now() - startedAt,
      },
      502,
    );
  }

  // 使用自定义 ReadableStream 驱动 reader，确保客户端取消/异常时幂等清理监听并中止上游流
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let lineBuffer = '';
  let resolvedModel = activeCfg.model;
  let finishReason = 'stop';
  let streamErrored = false;
  let cleanedUp = false;
  let enqueuedInPull = false;
  let latestUsage: NormalizedTokenUsage = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    reported: false,
  };
  const toolAccumulator = new Map<number, { id: string; name: string; arguments: string }>();

  const cleanup = (abortUpstream = false) => {
    if (cleanedUp) return;
    cleanedUp = true;
    request.signal.removeEventListener('abort', onClientAbort);
    if (abortUpstream && !upstreamController.signal.aborted) {
      upstreamController.abort(new Error('SSE_STREAM_CLOSED'));
    }
  };

  const emitEvent = (
    controller: ReadableStreamDefaultController<Uint8Array>,
    event: string,
    data: unknown,
  ) => {
    enqueuedInPull = true;
    controller.enqueue(encodeSseEvent(event, data));
  };

  const processLine = (
    rawLine: string,
    controller: ReadableStreamDefaultController<Uint8Array>,
  ) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!line.startsWith('data:')) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;

    let parsed: {
      type?: string;
      delta?: unknown;
      arguments?: string;
      output_index?: number;
      item?: {
        type?: string;
        id?: string;
        call_id?: string;
        name?: string;
        arguments?: string;
      };
      response?: {
        model?: string;
        usage?: RawUsageShape;
        status?: string;
        error?: { message?: string };
        incomplete_details?: { reason?: string };
      };
      error?: string | { message?: string; code?: string | number; type?: string };
      model?: string;
      usage?: RawUsageShape;
      choices?: Array<{
        finish_reason?: string | null;
        delta?: {
          content?: string | null;
          reasoning_content?: string | null;
          reasoning?: string | null;
          tool_calls?: Array<{
            index?: number;
            id?: string;
            function?: {
              name?: string;
              arguments?: string;
            };
          }>;
        };
      }>;
    };

    try {
      parsed = JSON.parse(dataStr) as typeof parsed;
    } catch {
      return;
    }

    if (parsed.error) {
      const errMsg =
        typeof parsed.error === 'string'
          ? parsed.error.trim()
          : typeof parsed.error.message === 'string' && parsed.error.message.trim()
            ? parsed.error.message.trim()
            : '模型上游流式响应返回错误';
      streamErrored = true;
      finishReason = 'error';
      emitEvent(controller, 'error', { error: errMsg.slice(0, 240) });
      return;
    }

    // OpenAI /v1/responses SSE 事件处理
    if (activeEndpoint === 'responses' && typeof parsed.type === 'string') {
      if (parsed.type === 'response.output_text.delta' && typeof parsed.delta === 'string' && parsed.delta) {
        emitEvent(controller, 'delta', { text: parsed.delta });
        return;
      }
      if (
        (parsed.type === 'response.reasoning_summary_text.delta' ||
          parsed.type === 'response.reasoning_text.delta') &&
        typeof parsed.delta === 'string' &&
        parsed.delta
      ) {
        emitEvent(controller, 'thinking', { text: parsed.delta });
        return;
      }
      if (parsed.type === 'response.output_item.added' && parsed.item?.type === 'function_call') {
        const idx = typeof parsed.output_index === 'number' ? parsed.output_index : toolAccumulator.size;
        toolAccumulator.set(idx, {
          id: parsed.item.call_id || parsed.item.id || `call_${Date.now()}_${idx}`,
          name: parsed.item.name ?? '',
          arguments: parsed.item.arguments ?? '',
        });
        return;
      }
      if (parsed.type === 'response.function_call_arguments.delta' && typeof parsed.delta === 'string') {
        const idx = typeof parsed.output_index === 'number' ? parsed.output_index : 0;
        const acc = toolAccumulator.get(idx);
        if (acc) {
          acc.arguments += parsed.delta;
        }
        return;
      }
      if (parsed.type === 'response.function_call_arguments.done' && typeof parsed.arguments === 'string') {
        const idx = typeof parsed.output_index === 'number' ? parsed.output_index : 0;
        const acc = toolAccumulator.get(idx);
        if (acc) {
          acc.arguments = parsed.arguments;
        }
        return;
      }
      if (parsed.type === 'response.output_item.done' && parsed.item?.type === 'function_call') {
        const idx = typeof parsed.output_index === 'number' ? parsed.output_index : 0;
        const prev = toolAccumulator.get(idx);
        toolAccumulator.set(idx, {
          id: parsed.item.call_id || prev?.id || parsed.item.id || `call_${Date.now()}_${idx}`,
          name: parsed.item.name || prev?.name || '',
          arguments:
            typeof parsed.item.arguments === 'string' ? parsed.item.arguments : (prev?.arguments ?? ''),
        });
        return;
      }
      if (parsed.type === 'response.completed' || parsed.type === 'response.incomplete') {
        if (typeof parsed.response?.model === 'string' && parsed.response.model.trim()) {
          resolvedModel = parsed.response.model.trim();
        }
        if (parsed.response?.usage) {
          latestUsage = normalizeUsage(parsed.response.usage);
        }
        finishReason =
          parsed.type === 'response.incomplete'
            ? (parsed.response?.incomplete_details?.reason ?? 'length')
            : toolAccumulator.size > 0
              ? 'tool_calls'
              : 'stop';
        return;
      }
      if (parsed.type === 'response.failed') {
        const errMsg = parsed.response?.error?.message?.trim() || '模型上游流式响应执行失败';
        streamErrored = true;
        finishReason = 'error';
        emitEvent(controller, 'error', { error: errMsg.slice(0, 240) });
        return;
      }
      return;
    }

    if (typeof parsed.model === 'string' && parsed.model.trim()) {
      resolvedModel = parsed.model.trim();
    }
    if (parsed.usage) {
      latestUsage = normalizeUsage(parsed.usage);
    }

    const choice = parsed.choices?.[0];
    if (!choice) return;
    if (typeof choice.finish_reason === 'string' && choice.finish_reason) {
      finishReason = choice.finish_reason;
    }

    const delta = choice.delta;
    if (!delta) return;

    const thinkingText =
      typeof delta.reasoning_content === 'string'
        ? delta.reasoning_content
        : typeof delta.reasoning === 'string'
          ? delta.reasoning
          : '';
    if (thinkingText) {
      emitEvent(controller, 'thinking', { text: thinkingText });
    }

    if (typeof delta.content === 'string' && delta.content) {
      emitEvent(controller, 'delta', { text: delta.content });
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = typeof tc.index === 'number' ? tc.index : 0;
        let acc = toolAccumulator.get(idx);
        if (!acc) {
          acc = { id: tc.id || `call_${Date.now()}_${idx}`, name: '', arguments: '' };
          toolAccumulator.set(idx, acc);
        }
        if (typeof tc.id === 'string' && tc.id) {
          acc.id = tc.id;
        }
        if (typeof tc.function?.name === 'string' && tc.function.name) {
          acc.name = acc.name
            ? tc.function.name === acc.name
              ? acc.name
              : acc.name + tc.function.name
            : tc.function.name;
        }
        if (typeof tc.function?.arguments === 'string' && tc.function.arguments) {
          acc.arguments += tc.function.arguments;
        }
      }
    }
  };

  const finalizeStream = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    lineBuffer += decoder.decode();
    if (lineBuffer.trim()) {
      for (const line of lineBuffer.split('\n')) {
        processLine(line, controller);
        if (streamErrored) {
          return;
        }
      }
    }

    const sortedTools = Array.from(toolAccumulator.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, item]) => item);

    const clientToolCalls: Array<{
      id: string;
      name: string;
      tier: 'L0' | 'L1';
      label: string;
      arguments: Record<string, unknown>;
      rawArguments: string;
    }> = [];
    const actionCards: PaStreamActionCard[] = [];

    for (const tc of sortedTools) {
      const toolName = tc.name.trim();
      if (!toolName) continue;
      const trimmedArgs = tc.arguments.trim();
      let parsedArgs: Record<string, unknown> = {};
      if (trimmedArgs.length > 0) {
        try {
          const tmp = JSON.parse(trimmedArgs) as unknown;
          if (!tmp || typeof tmp !== 'object' || Array.isArray(tmp)) {
            // 非对象参数视为损坏调用，直接跳过
            continue;
          }
          parsedArgs = tmp as Record<string, unknown>;
        } catch {
          // 损坏或截断的 JSON 参数直接跳过，绝不静默降级为 {} 误触发
          continue;
        }
      }
      const rawArguments = trimmedArgs || '{}';

      const readMeta = PA_CLIENT_READ_TOOLS[toolName];
      if (readMeta) {
        clientToolCalls.push({
          id: tc.id,
          name: toolName,
          tier: readMeta.tier,
          label: readMeta.label,
          arguments: parsedArgs,
          rawArguments,
        });
        continue;
      }

      if (PA_ACTION_CARD_TOOLS.has(toolName as PaStreamActionCard['kind']) && actionCards.length < 4) {
        const card = convertToolCallToActionCard(
          { name: toolName, arguments: parsedArgs },
          actionCards.length,
        );
        if (card) {
          actionCards.push(card);
        }
      }
    }

    if (clientToolCalls.length > 0) {
      emitEvent(controller, 'tool_calls', { calls: clientToolCalls });
    }
    if (actionCards.length > 0) {
      emitEvent(controller, 'action_cards', { cards: actionCards });
    }

    const elapsedMs = Date.now() - startedAt;
    emitEvent(controller, 'usage', {
      usage: latestUsage,
      model: resolvedModel,
      provider: activeCfg.provider,
      providerLabel: activeCfg.providerLabel,
      elapsedMs,
    });
    emitEvent(controller, 'done', {
      finishReason,
      model: resolvedModel,
      elapsedMs,
      hasToolCalls: clientToolCalls.length > 0,
      hasActionCards: actionCards.length > 0,
    });

    scheduleUsageRecord(ctx, env, {
      action: 'pa-chat',
      providerLabel: activeCfg.providerLabel,
      model: resolvedModel,
      targetLabel: payload.referenced?.title ?? (payload.command || '站点流式对话'),
      usage: latestUsage,
      elapsedMs,
    });
  };

  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      emitEvent(controller, 'meta', {
        provider: activeCfg.provider,
        providerLabel: activeCfg.providerLabel,
        model: activeCfg.model,
        toolRound,
      });
    },
    async pull(controller) {
      enqueuedInPull = false;
      try {
        while (!enqueuedInPull) {
          const { done, value } = await reader.read();
          if (done) {
            finalizeStream(controller);
            cleanup(false);
            try {
              reader.releaseLock();
            } catch {
              // ignore
            }
            controller.close();
            return;
          }

          if (value && value.byteLength > 0) {
            lineBuffer += decoder.decode(value, { stream: true });
            const lines = lineBuffer.split('\n');
            lineBuffer = lines.pop() ?? '';
            for (const line of lines) {
              processLine(line, controller);
              if (streamErrored) {
                cleanup(true);
                try {
                  await reader.cancel('UPSTREAM_STREAM_ERROR');
                } catch {
                  // ignore
                }
                controller.close();
                return;
              }
            }
          }
        }
      } catch (err) {
        cleanup(true);
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
        if (!request.signal.aborted && !streamErrored) {
          const msg = err instanceof Error ? err.message : '上游流式传输中断';
          try {
            controller.enqueue(encodeSseEvent('error', { error: msg.slice(0, 240) }));
          } catch {
            // ignore
          }
        }
        try {
          controller.close();
        } catch {
          // ignore
        }
      }
    },
    async cancel(reason) {
      cleanup(true);
      try {
        await reader.cancel(reason);
      } catch {
        // ignore
      }
    },
  });

  return new Response(readable, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}

function extractUpstreamErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as { error?: { message?: string }; message?: string };
    const msg = parsed.error?.message ?? parsed.message;
    if (msg) return `：${msg.slice(0, 140)}`;
  } catch {
    // 非 JSON 错误文本直接截取前段
  }
  return `：${trimmed.slice(0, 140)}`;
}

async function callUpstreamJson(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  effort: 'low' | 'medium' | 'high';
  maxTokens: number;
}): Promise<
  | { ok: true; model: string; parsed: Record<string, unknown>; usage: NormalizedTokenUsage; elapsedMs: number }
  | { ok: false; status: number; error: string; usage?: NormalizedTokenUsage; elapsedMs?: number }
> {
  const startedAt = Date.now();
  const upstream = await fetch(`${params.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify(
      buildUpstreamBody({
        model: params.model,
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
        effort: params.effort,
        maxTokens: params.maxTokens,
      }),
    ),
    signal: AbortSignal.timeout(45_000),
  });
  const elapsedMs = Date.now() - startedAt;

  if (!upstream.ok) {
    let detail = '';
    try {
      const errBody = (await upstream.json()) as { error?: { message?: string } };
      if (errBody.error?.message) detail = `：${errBody.error.message.slice(0, 140)}`;
    } catch {
      // ignore non-json error body
    }
    return { ok: false, status: 502, error: `模型上游返回 HTTP ${upstream.status}${detail}`, elapsedMs };
  }

  const result = (await upstream.json()) as {
    model?: string;
    usage?: RawUsageShape;
    choices?: Array<{ finish_reason?: string; message?: { content?: string } }>;
  };

  const usage = normalizeUsage(result.usage);

  const choice = result.choices?.[0];
  if (choice?.finish_reason === 'length') {
    return {
      ok: false,
      status: 502,
      error: 'MODEL_OUTPUT_TRUNCATED：模型输出达到长度上限被截断',
      usage,
      elapsedMs,
    };
  }
  const content = choice?.message?.content;
  if (!content) {
    return { ok: false, status: 502, error: '模型返回为空', usage, elapsedMs };
  }

  const parsed = parseModelJson(content);
  if (!parsed) {
    return { ok: false, status: 502, error: '模型返回非合法 JSON', usage, elapsedMs };
  }
  return { ok: true, model: result.model || params.model, parsed, usage, elapsedMs };
}

// ============================================================================
// GitHub Draft PR 硬安全门禁与纯 fetch 5 步 Git Database API
// ============================================================================

const FORBIDDEN_PATH_PATTERNS = [
  /(?:^|\/)node_modules(?:\/|$)/i,
  /^\.github(?:\/|$)/i,
  /^src(?:\/|$)/i,
  /^wrangler\.jsonc$/i,
  /^package(?:-lock)?\.json$/i,
  /(?:^|\/)\.env(?:\.|$)/i,
];

const POST_SEGMENT_RE = /^[A-Za-z0-9\u4e00-\u9fff][A-Za-z0-9\u4e00-\u9fff._-]{0,127}$/;
/** 严禁通过 PR 改写 GUARDRAILS.json，仅开放可演进目标/偏好/记忆白名单文件 */
const ALLOWED_SITEGARDENER_PR_FILES = new Set([
  'GOAL.md',
  'SOUL.md',
  'LESSONS.md',
  'HEARTBEAT.md',
  'MEMORY_LOG.json',
]);

/**
 * Draft PR 路径与体积硬安全门禁：
 * - 仅允许 `content/posts/*.md`（含常规安全子目录 `.md`）与受控 `.sitegardener/{GOAL,SOUL,LESSONS,HEARTBEAT}.md`、`MEMORY_LOG.json`；
 * - 严禁改写 `.sitegardener/GUARDRAILS.json`；
 * - 严禁 `..`、开头 `/`、反斜杠、控制字符、node_modules、.github/、src/、wrangler.jsonc、package.json；
 * - 最多 10 个文件，总 UTF-8 内容体积上限 512,000 字节。
 */
export function validatePrFilePaths(files: unknown): PrPathValidationResult {
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, error: 'Draft PR 至少需要包含 1 个有效文件', totalBytes: 0, normalizedFiles: [] };
  }
  if (files.length > MAX_PR_FILES) {
    return {
      ok: false,
      error: `单次 Draft PR 最多允许提交 ${MAX_PR_FILES} 个文件（当前 ${files.length} 个）`,
      totalBytes: 0,
      normalizedFiles: [],
    };
  }

  const seenPaths = new Set<string>();
  const normalizedFiles: PrPathValidationResult['normalizedFiles'] = [];
  let totalBytes = 0;

  for (let i = 0; i < files.length; i += 1) {
    const raw = files[i];
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: `第 ${i + 1} 个文件项格式无效`, totalBytes, normalizedFiles: [] };
    }
    const item = raw as Partial<DraftPrFileInput>;
    if (typeof item.path !== 'string' || typeof item.content !== 'string') {
      return {
        ok: false,
        error: `第 ${i + 1} 个文件缺少合法的 path 或 content 字段`,
        totalBytes,
        normalizedFiles: [],
      };
    }

    const filePath = item.path.trim();
    if (!filePath) {
      return { ok: false, error: `第 ${i + 1} 个文件路径为空`, totalBytes, normalizedFiles: [] };
    }
    if (
      filePath.startsWith('/') ||
      filePath.endsWith('/') ||
      filePath.includes('\\') ||
      filePath.includes('//') ||
      filePath.includes('..') ||
      /[\x00-\x1f\x7f]/.test(filePath)
    ) {
      return {
        ok: false,
        error: `文件路径被安全门禁拦截（含非法路径字符或越权穿越）：${filePath}`,
        totalBytes,
        normalizedFiles: [],
      };
    }

    for (const pattern of FORBIDDEN_PATH_PATTERNS) {
      if (pattern.test(filePath)) {
        return {
          ok: false,
          error: `禁止修改受保护仓库路径：${filePath}`,
          totalBytes,
          normalizedFiles: [],
        };
      }
    }

    const segments = filePath.split('/');
    let allowed = false;

    if (segments[0] === 'content' && segments[1] === 'posts' && segments.length >= 3) {
      const subSegments = segments.slice(2);
      const lastSegment = subSegments[subSegments.length - 1];
      if (
        lastSegment.endsWith('.md') &&
        lastSegment.length > 3 &&
        subSegments.every((seg) => POST_SEGMENT_RE.test(seg) && seg !== '.' && seg !== '..')
      ) {
        allowed = true;
      }
    } else if (segments[0] === '.sitegardener' && segments.length === 2) {
      if (ALLOWED_SITEGARDENER_PR_FILES.has(segments[1])) {
        allowed = true;
      }
    }

    if (!allowed) {
      return {
        ok: false,
        error: `路径不在允许白名单内（仅限 content/posts/*.md 及 .sitegardener/{GOAL,SOUL,LESSONS,HEARTBEAT}.md、MEMORY_LOG.json；禁止修改 GUARDRAILS.json）：${filePath}`,
        totalBytes,
        normalizedFiles: [],
      };
    }

    if (seenPaths.has(filePath)) {
      return {
        ok: false,
        error: `检测到重复文件路径：${filePath}`,
        totalBytes,
        normalizedFiles: [],
      };
    }
    seenPaths.add(filePath);

    const bytes = textEncoder.encode(item.content).byteLength;
    totalBytes += bytes;
    if (totalBytes > MAX_PR_CONTENT_BYTES) {
      return {
        ok: false,
        error: `Draft PR 文件总大小超过 ${MAX_PR_CONTENT_BYTES} 字节上限`,
        totalBytes,
        normalizedFiles: [],
      };
    }

    normalizedFiles.push({
      path: filePath,
      content: item.content,
      summary: typeof item.summary === 'string' && item.summary.trim() ? item.summary.trim().slice(0, 140) : '站点修订更新',
      bytes,
    });
  }

  return { ok: true, totalBytes, normalizedFiles };
}

function slugifyBranchSegment(raw: string): string {
  const normalized = raw
    .toLowerCase()
    .replace(/\.md$/i, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return normalized || 'update';
}

function formatUtcTimestampSlug(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(
    date.getUTCHours(),
  )}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

function sanitizeBaseBranch(raw?: string): string {
  const trimmed = raw?.trim() ?? '';
  if (
    trimmed &&
    /^[A-Za-z0-9._/-]{1,80}$/.test(trimmed) &&
    !trimmed.includes('..') &&
    !trimmed.startsWith('/') &&
    !trimmed.endsWith('/')
  ) {
    return trimmed;
  }
  return DEFAULT_GITHUB_BASE_BRANCH;
}

/** 构造规范化 Draft PR 分支名、提交信息与含护栏摘要/文件统计的 Markdown 正文 */
export function buildDraftPrPreview(
  payload: CreateDraftPrRequestPayload,
  options?: { branchSuffix?: string },
): DraftPrPreview {
  const nowDate =
    payload.now instanceof Date
      ? payload.now
      : typeof payload.now === 'string' && !Number.isNaN(Date.parse(payload.now))
        ? new Date(payload.now)
        : new Date();
  const createdAt = nowDate.toISOString();

  const rawFiles = Array.isArray(payload.files) ? payload.files : [];
  const files = rawFiles.map((f) => ({
    path: typeof f.path === 'string' ? f.path.trim() : '',
    summary:
      typeof f.summary === 'string' && f.summary.trim()
        ? f.summary.trim().slice(0, 140)
        : '站点修订更新',
    bytes: typeof f.content === 'string' ? textEncoder.encode(f.content).byteLength : 0,
  }));

  const firstPostPath = files.find((f) => f.path.startsWith('content/posts/'))?.path;
  const inferredFromPath = firstPostPath ? firstPostPath.split('/').pop() ?? '' : '';
  const slugSource = payload.slug?.trim() || inferredFromPath || payload.title?.trim() || 'update';
  const safeSuffix = options?.branchSuffix
    ? options.branchSuffix.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)
    : '';
  const branchName = `sitegardener/${slugifyBranchSegment(slugSource)}-${formatUtcTimestampSlug(nowDate)}${
    safeSuffix ? `-${safeSuffix}` : ''
  }`;
  const baseBranch = sanitizeBaseBranch(payload.baseBranch);
  const title = payload.title?.trim() || 'SiteGardener: 站点修订草稿';
  const commitMessage = payload.commitMessage?.trim() || `chore(sitegardener): ${title}`;
  const totalBytes = files.reduce((acc, f) => acc + f.bytes, 0);

  const summaryBlock = payload.summary?.trim() || '由 SiteGardener 工作台汇总并提交的受控站点修订。';
  const guardrailBlock =
    payload.guardrailSummary?.trim() ||
    '已通过前端确定性护栏校验与 Worker 路径白名单安全门禁（仅限 content/posts/*.md 与 .sitegardener/*）。';

  const fileRows =
    files.length > 0
      ? files
          .map(
            (f) =>
              `| \`${f.path.replace(/\|/g, '\\|')}\` | ${f.summary.replace(/\|/g, '\\|')} | ${f.bytes} B |`,
          )
          .join('\n')
      : '| - | 无变更文件 | 0 B |';

  const bodyMarkdown = [
    '## 修订摘要',
    '',
    summaryBlock,
    '',
    '## 护栏与安全校验',
    '',
    `- ${guardrailBlock}`,
    `- 变更文件数：${files.length} 个，总计 ${totalBytes} 字节`,
    `- 目标基础分支：\`${baseBranch}\` <- \`${branchName}\``,
    '',
    '## 变更文件清单',
    '',
    '| 文件路径 | 修订说明 | 体积 |',
    '| --- | --- | ---: |',
    fileRows,
    '',
    '---',
    '由 SiteGardener 以 Draft PR 形式生成，请站主审阅 Diff 与构建预览后再决定是否合并。',
  ].join('\n');

  return {
    title,
    branchName,
    baseBranch,
    commitMessage,
    files,
    bodyMarkdown,
    createdAt,
  };
}

function buildGithubHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'sitegardener-worker',
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function githubFetchJson<T>(
  url: string,
  init: RequestInit,
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const resp = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
  });
  if (!resp.ok) {
    let detail = '';
    try {
      const errBody = (await resp.json()) as { message?: string };
      if (errBody.message) detail = `：${errBody.message.slice(0, 160)}`;
    } catch {
      // ignore
    }
    return {
      ok: false,
      status: resp.status,
      error: `GitHub API 返回 HTTP ${resp.status}${detail}`,
    };
  }
  const data = (await resp.json()) as T;
  return { ok: true, data };
}

async function handleCreateDraftPr(
  request: Request,
  env: WorkerEnv,
  payload: CreateDraftPrRequestPayload,
  actor: ActorContext,
): Promise<Response> {
  const validation = validatePrFilePaths(payload.files);
  if (!validation.ok) {
    return jsonResponse({ ok: false, error: validation.error }, 400);
  }

  const baseBranch = sanitizeBaseBranch(payload.baseBranch ?? env.GITHUB_BASE_BRANCH);
  // 服务端强制覆盖 now 并追加 4 位随机短串防并发分支撞名
  const preview = buildDraftPrPreview(
    {
      ...payload,
      now: new Date(),
      baseBranch,
      files: validation.normalizedFiles,
    },
    { branchSuffix: randomShortHex(4) },
  );

  // 安全分流：访客自带 token 绝不回退使用托管 GITHUB_TOKEN；无写权或无可用 token 时返回完整 dry-run 预演
  const customGithubToken = request.headers.get('x-github-token')?.trim() ?? '';
  const managedGithubToken = actor.mode === 'owner' ? env.GITHUB_TOKEN?.trim() ?? '' : '';
  const effectiveToken = customGithubToken || managedGithubToken;

  if (!actor.canWriteGithub || !effectiveToken) {
    return jsonResponse({
      ok: true,
      pr: {
        mode: 'dry-run',
        branchName: preview.branchName,
        baseBranch: preview.baseBranch,
        commitMessage: preview.commitMessage,
        files: preview.files,
        bodyMarkdown: preview.bodyMarkdown,
        createdAt: preview.createdAt,
      },
    });
  }

  const repo = env.GITHUB_REPO?.trim() || DEFAULT_GITHUB_REPO;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return jsonResponse({ ok: false, error: `无效的 GITHUB_REPO 配置：${repo}` }, 500);
  }

  const headers = buildGithubHeaders(effectiveToken);
  const apiBase = `https://api.github.com/repos/${repo}`;

  try {
    // 第 1 步：读取 base 分支最新 commit 与 tree SHA
    const branchRes = await githubFetchJson<{
      commit?: { sha?: string; commit?: { tree?: { sha?: string } } };
    }>(`${apiBase}/branches/${encodeURIComponent(preview.baseBranch)}`, {
      method: 'GET',
      headers,
    });
    if (!branchRes.ok) {
      return jsonResponse({ ok: false, error: `读取基础分支失败：${branchRes.error}` }, 502);
    }
    const baseCommitSha = branchRes.data.commit?.sha;
    const baseTreeSha = branchRes.data.commit?.commit?.tree?.sha;
    if (!baseCommitSha || !baseTreeSha) {
      return jsonResponse({ ok: false, error: 'GitHub 分支响应缺少 commit 或 tree SHA' }, 502);
    }

    // 第 2 步：内联 UTF-8 content 一次性创建 git tree（避免 N 次 blobs 请求）
    const treeRes = await githubFetchJson<{ sha?: string }>(`${apiBase}/git/trees`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: validation.normalizedFiles.map((file) => ({
          path: file.path,
          mode: '100644',
          type: 'blob',
          content: file.content,
        })),
      }),
    });
    if (!treeRes.ok || !treeRes.data.sha) {
      return jsonResponse(
        { ok: false, error: `创建 Git Tree 失败：${treeRes.ok ? '响应缺少 sha' : treeRes.error}` },
        502,
      );
    }

    // 第 3 步：创建 git commit
    const commitRes = await githubFetchJson<{ sha?: string }>(`${apiBase}/git/commits`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: preview.commitMessage,
        tree: treeRes.data.sha,
        parents: [baseCommitSha],
      }),
    });
    if (!commitRes.ok || !commitRes.data.sha) {
      return jsonResponse(
        { ok: false, error: `创建 Git Commit 失败：${commitRes.ok ? '响应缺少 sha' : commitRes.error}` },
        502,
      );
    }

    // 第 4 步：创建独立分支 ref
    const refRes = await githubFetchJson<{ ref?: string }>(`${apiBase}/git/refs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ref: `refs/heads/${preview.branchName}`,
        sha: commitRes.data.sha,
      }),
    });
    if (!refRes.ok) {
      return jsonResponse({ ok: false, error: `创建远端分支失败：${refRes.error}` }, 502);
    }

    // 第 5 步：硬编码 draft: true 创建 Draft Pull Request
    const prRes = await githubFetchJson<{
      number?: number;
      html_url?: string;
      created_at?: string;
    }>(`${apiBase}/pulls`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: preview.title,
        head: preview.branchName,
        base: preview.baseBranch,
        body: preview.bodyMarkdown,
        draft: true,
      }),
    });
    if (!prRes.ok) {
      return jsonResponse({ ok: false, error: `创建 Draft PR 失败：${prRes.error}` }, 502);
    }

    return jsonResponse({
      ok: true,
      pr: {
        mode: 'live',
        number: prRes.data.number,
        url: prRes.data.html_url,
        branchName: preview.branchName,
        baseBranch: preview.baseBranch,
        commitMessage: preview.commitMessage,
        files: preview.files,
        bodyMarkdown: preview.bodyMarkdown,
        createdAt: prRes.data.created_at ?? preview.createdAt,
      },
    });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'GitHub Draft PR 请求超时' },
      504,
    );
  }
}

function extractPreviewUrlFromTexts(texts: readonly string[]): string | undefined {
  const previewPatterns = [
    /https:\/\/[a-z0-9.-]+\.(?:workers\.dev|pages\.dev|vercel\.app|netlify\.app)(?:\/[^\s)"'<>]*)?/i,
    /Preview(?:\s+URL)?[:\s]+\[?[^\]\n]*\]?\(?(https:\/\/[^\s)"'<>]+)/i,
  ];
  for (const text of texts) {
    if (!text) continue;
    for (const pattern of previewPatterns) {
      const m = text.match(pattern);
      if (m) {
        return m[1] ?? m[0];
      }
    }
  }
  return undefined;
}

async function handleGetPrStatus(
  request: Request,
  env: WorkerEnv,
  payload: GetPrStatusRequestPayload,
  actor: ActorContext,
): Promise<Response> {
  const prNumber = Number(payload.prNumber);
  if (!Number.isInteger(prNumber) || prNumber <= 0) {
    return jsonResponse({ ok: false, error: '请提供有效的正整数 prNumber' }, 400);
  }

  const repo = env.GITHUB_REPO?.trim() || DEFAULT_GITHUB_REPO;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return jsonResponse({ ok: false, error: `无效的 GITHUB_REPO 配置：${repo}` }, 500);
  }

  // 仅当站主态（owner）时才允许回退托管 GITHUB_TOKEN；访客仅可使用自带 x-github-token 或匿名只读
  const customGithubToken = request.headers.get('x-github-token')?.trim() ?? '';
  const managedGithubToken = actor.mode === 'owner' ? (env.GITHUB_TOKEN?.trim() ?? '') : '';
  const token = customGithubToken || managedGithubToken || undefined;
  const headers = buildGithubHeaders(token);
  const apiBase = `https://api.github.com/repos/${repo}`;

  try {
    // Subrequest 1: 读取 PR 基础状态与 head SHA
    const prRes = await githubFetchJson<{
      number: number;
      title?: string;
      html_url?: string;
      state?: string;
      draft?: boolean;
      merged?: boolean;
      updated_at?: string;
      head?: { sha?: string; ref?: string };
      base?: { ref?: string };
    }>(`${apiBase}/pulls/${prNumber}`, { method: 'GET', headers });

    if (!prRes.ok) {
      return jsonResponse({ ok: false, error: prRes.error }, prRes.status === 404 ? 404 : 502);
    }

    const headSha = prRes.data.head?.sha ?? '';
    // Subrequests 2 & 3（并发）：查询 Check Runs 与 PR 评论提取 Preview URL（总计最多 3 次 subrequests）
    const [checksRes, commentsRes] = await Promise.all([
      headSha
        ? githubFetchJson<{
            check_runs?: Array<{
              name?: string;
              status?: string;
              conclusion?: string | null;
              details_url?: string | null;
              output?: { summary?: string | null; text?: string | null };
            }>;
          }>(`${apiBase}/commits/${encodeURIComponent(headSha)}/check-runs?per_page=20`, {
            method: 'GET',
            headers,
          })
        : Promise.resolve({ ok: true as const, data: { check_runs: [] } }),
      githubFetchJson<Array<{ body?: string | null }>>(
        `${apiBase}/issues/${prNumber}/comments?per_page=10`,
        { method: 'GET', headers },
      ),
    ]);

    const rawChecks = checksRes.ok && Array.isArray(checksRes.data.check_runs) ? checksRes.data.check_runs : [];
    const checks = rawChecks.map((run) => ({
      name: run.name ?? 'check',
      status: run.status ?? 'queued',
      conclusion: run.conclusion ?? null,
      detailsUrl: run.details_url ?? undefined,
    }));

    let checksConclusion: 'success' | 'failure' | 'pending' | 'neutral' = 'neutral';
    if (checks.length > 0) {
      if (checks.some((c) => c.conclusion === 'failure' || c.conclusion === 'timed_out' || c.conclusion === 'cancelled')) {
        checksConclusion = 'failure';
      } else if (checks.some((c) => c.status !== 'completed')) {
        checksConclusion = 'pending';
      } else if (checks.every((c) => c.conclusion === 'success' || c.conclusion === 'skipped' || c.conclusion === 'neutral')) {
        checksConclusion = 'success';
      }
    }

    const candidateTexts: string[] = [];
    if (commentsRes.ok && Array.isArray(commentsRes.data)) {
      for (const comment of commentsRes.data) {
        if (comment.body) candidateTexts.push(comment.body);
      }
    }
    for (const run of rawChecks) {
      if (run.details_url) candidateTexts.push(run.details_url);
      if (run.output?.summary) candidateTexts.push(run.output.summary);
      if (run.output?.text) candidateTexts.push(run.output.text);
    }
    const previewUrl = extractPreviewUrlFromTexts(candidateTexts);

    return jsonResponse({
      ok: true,
      status: {
        number: prRes.data.number,
        title: prRes.data.title ?? '',
        url: prRes.data.html_url ?? '',
        state: prRes.data.merged ? 'merged' : (prRes.data.state ?? 'open'),
        draft: Boolean(prRes.data.draft),
        merged: Boolean(prRes.data.merged),
        headBranch: prRes.data.head?.ref ?? '',
        baseBranch: prRes.data.base?.ref ?? '',
        headSha,
        updatedAt: prRes.data.updated_at ?? '',
        checksConclusion,
        checks,
        previewUrl,
      },
    });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : '查询 PR 状态超时' },
      504,
    );
  }
}

// ============================================================================
// D1 巡检入库（/api/sitegardener/patrol）与云端会话（/api/sitegardener/sessions）
// ============================================================================

async function handlePatrolApi(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
  }

  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  if (!(await checkRateLimitAsync(ip, env))) {
    return jsonResponse({ ok: false, error: '当前 IP 调用频率过高，请稍后再试' }, 429);
  }

  if (request.method === 'GET') {
    if (!env.SG_DB) {
      return jsonResponse({
        ok: true,
        available: false,
        latestRun: null,
        items: [],
      });
    }

    try {
      const latestRow = await env.SG_DB
        .prepare(
          `SELECT id, source, commit_sha, branch, health_score, article_count, issue_count, summary, created_at
           FROM inspection_runs
           ORDER BY created_at DESC
           LIMIT 1`,
        )
        .first<{
          id: string;
          source: string;
          commit_sha: string | null;
          branch: string | null;
          health_score: number;
          article_count: number;
          issue_count: number;
          summary: string;
          created_at: string;
        }>();

      const itemsRes = await env.SG_DB
        .prepare(
          `SELECT id, run_id, proposal_key, article_id, article_title, category, priority, status, title, evidence, why_now, created_at, updated_at
           FROM inbox_items
           WHERE status = 'open'
           ORDER BY priority ASC, updated_at DESC
           LIMIT 50`,
        )
        .all<{
          id: string;
          run_id: string;
          proposal_key: string;
          article_id: string;
          article_title: string;
          category: string;
          priority: string;
          status: string;
          title: string;
          evidence: string;
          why_now: string;
          created_at: string;
          updated_at: string;
        }>();

      return jsonResponse({
        ok: true,
        available: true,
        latestRun: latestRow
          ? {
              id: latestRow.id,
              source: latestRow.source,
              commitSha: latestRow.commit_sha ?? undefined,
              branch: latestRow.branch ?? undefined,
              healthScore: latestRow.health_score,
              articleCount: latestRow.article_count,
              issueCount: latestRow.issue_count,
              summary: latestRow.summary,
              createdAt: latestRow.created_at,
            }
          : null,
        items: (itemsRes.results ?? []).map((row) => ({
          id: row.id,
          runId: row.run_id,
          proposalKey: row.proposal_key,
          articleId: row.article_id,
          articleTitle: row.article_title,
          category: row.category,
          priority: row.priority,
          status: row.status,
          title: row.title,
          evidence: row.evidence,
          whyNow: row.why_now,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        })),
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '读取巡检数据失败' },
        500,
      );
    }
  }

  if (request.method === 'POST') {
    const patrolSecret = env.SITEGARDENER_PATROL_SECRET?.trim() ?? '';
    if (!patrolSecret) {
      return jsonResponse({ ok: false, error: '服务端未配置巡检签名密钥（SITEGARDENER_PATROL_SECRET）' }, 503);
    }

    const bodyResult = await readRequestBodyWithByteLimit(request, MAX_PATROL_BODY_BYTES);
    if (!bodyResult.ok) {
      return jsonResponse({ ok: false, error: '巡检上报请求体过大（上限 256KB）' }, 413);
    }
    const rawBody = bodyResult.text;

    const rawTimestampHeader = request.headers.get('x-patrol-timestamp');
    let signedPayload = rawBody;
    if (rawTimestampHeader !== null) {
      const timestamp = rawTimestampHeader.trim();
      if (!verifyPatrolTimestamp(timestamp)) {
        return jsonResponse(
          { ok: false, error: '巡检签名时间戳无效或已过期（允许偏差 ±300 秒）' },
          401,
        );
      }
      signedPayload = `${timestamp}.${rawBody}`;
    }

    const sigHeader = request.headers.get('x-patrol-signature')?.trim() ?? '';
    const valid = await verifyHmacSignature(signedPayload, sigHeader, patrolSecret);
    if (!valid) {
      return jsonResponse({ ok: false, error: '巡检 HMAC 签名校验失败' }, 401);
    }

    let body: {
      runId?: string;
      source?: string;
      commitSha?: string;
      branch?: string;
      status?: string;
      healthScore?: number;
      articleCount?: number;
      metrics?: Record<string, unknown>;
      summary?:
        | string
        | {
            healthScore?: number;
            errors?: number;
            warnings?: number;
            infos?: number;
            brokenExternalLinks?: number;
            hasActionableChanges?: boolean;
          };
      createdAt?: string;
      generatedAt?: string;
      items?: Array<{
        id?: string;
        proposalKey?: string;
        articleId?: string;
        articleTitle?: string;
        category?: string;
        priority?: string;
        status?: string;
        title?: string;
        evidence?: string;
        whyNow?: string;
      }>;
      audit?: {
        posts?: {
          total?: number;
          issues?: Array<{
            articleId?: string;
            category?: string;
            severity?: string;
            code?: string;
            message?: string;
          }>;
        };
        assets?: Record<
          string,
          {
            findings?: Array<{
              dimension?: string;
              target?: string;
              severity?: string;
              code?: string;
              message?: string;
            }>;
          }
        >;
      };
      externalLinks?: {
        total?: number;
        successful?: number;
        excluded?: number;
        brokenCount?: number;
        broken?: Array<{
          url?: string;
          statusCode?: number | null;
          statusText?: string;
          sourceFile?: string;
        }>;
      };
    };

    try {
      body = JSON.parse(rawBody) as typeof body;
    } catch {
      return jsonResponse({ ok: false, error: '无效的巡检 JSON 请求体' }, 400);
    }

    if (!env.SG_DB) {
      return jsonResponse(
        { ok: false, available: false, error: '服务端未绑定 SG_DB，无法入库巡检结果' },
        501,
      );
    }

    const rawTimestamp = body.createdAt ?? body.generatedAt;
    const nowIso =
      typeof rawTimestamp === 'string' && !Number.isNaN(Date.parse(rawTimestamp))
        ? rawTimestamp
        : new Date().toISOString();
    const runId = nonEmptyString(body.runId, 80) ?? `patrol-${Date.now()}`;
    const source = nonEmptyString(body.source, 40) ?? 'github-actions';
    const commitSha = nonEmptyString(body.commitSha, 64) ?? null;
    const branch = nonEmptyString(body.branch, 80) ?? 'main';

    const summaryObj =
      body.summary && typeof body.summary === 'object' && !Array.isArray(body.summary)
        ? body.summary
        : null;
    const rawHealth = body.healthScore ?? summaryObj?.healthScore ?? 0;
    const healthScore = Number.isFinite(Number(rawHealth))
      ? Math.max(0, Math.min(100, Math.round(Number(rawHealth))))
      : 0;
    const rawArticleCount = body.articleCount ?? body.audit?.posts?.total ?? 0;
    const articleCount = Number.isFinite(Number(rawArticleCount))
      ? Math.max(0, Math.round(Number(rawArticleCount)))
      : 0;

    // 同时兼容扁平 items 结构与 GitHub Actions 巡检脚本上报的 audit + externalLinks 结构
    const normalizedItems: Array<{
      id?: string;
      proposalKey?: string;
      articleId: string;
      articleTitle?: string;
      category?: string;
      priority?: string;
      status?: string;
      title: string;
      evidence?: string;
      whyNow?: string;
    }> = [];

    if (Array.isArray(body.items)) {
      for (const item of body.items) {
        const articleId = nonEmptyString(item.articleId, 120);
        const title = nonEmptyString(item.title, 200);
        if (!articleId || !title) continue;
        normalizedItems.push({ ...item, articleId, title });
      }
    } else {
      const severityToPriority = (sev?: string) =>
        sev === 'error' ? 'P0' : sev === 'warn' ? 'P1' : 'P2';

      for (const issue of body.audit?.posts?.issues ?? []) {
        const articleId = nonEmptyString(issue.articleId, 120) ?? 'site-posts';
        const message = nonEmptyString(issue.message, 400);
        if (!message) continue;
        const code = nonEmptyString(issue.code, 60) ?? 'POST_ISSUE';
        normalizedItems.push({
          proposalKey: `patrol:post:${articleId}:${code}`,
          articleId,
          category: nonEmptyString(issue.category, 40) ?? 'link-integrity',
          priority: severityToPriority(issue.severity),
          status: 'open',
          title: `${code}：${message.slice(0, 80)}`,
          evidence: message,
          whyNow: 'GitHub Actions 定期巡检发现文章规范或链接异常',
        });
      }

      for (const [assetKey, section] of Object.entries(body.audit?.assets ?? {})) {
        for (const finding of section?.findings ?? []) {
          const message = nonEmptyString(finding.message, 400);
          if (!message) continue;
          const target = nonEmptyString(finding.target, 120) ?? assetKey;
          const code = nonEmptyString(finding.code, 60) ?? 'ASSET_FINDING';
          normalizedItems.push({
            proposalKey: `patrol:asset:${assetKey}:${target}:${code}`,
            articleId: target,
            articleTitle: nonEmptyString(finding.dimension, 60) ?? assetKey,
            category: 'metadata-schema',
            priority: severityToPriority(finding.severity),
            status: 'open',
            title: `[${finding.dimension ?? assetKey}] ${message.slice(0, 80)}`,
            evidence: message,
            whyNow: 'GitHub Actions 八维资产巡检发现待处理项',
          });
        }
      }

      for (const broken of body.externalLinks?.broken ?? []) {
        const urlStr = nonEmptyString(broken.url, 300);
        if (!urlStr) continue;
        const sourceFile = nonEmptyString(broken.sourceFile, 160) ?? 'dist';
        const statusDesc =
          typeof broken.statusCode === 'number'
            ? `HTTP ${broken.statusCode}`
            : nonEmptyString(broken.statusText, 80) ?? '外链失效';
        normalizedItems.push({
          proposalKey: `patrol:extlink:${sourceFile}:${urlStr.slice(0, 80)}`,
          articleId: sourceFile,
          articleTitle: sourceFile,
          category: 'link-integrity',
          priority: 'P1',
          status: 'open',
          title: `外链异常（${statusDesc}）：${urlStr.slice(0, 72)}`,
          evidence: `页面 ${sourceFile} 中的外链 ${urlStr} 返回 ${statusDesc}`,
          whyNow: 'Lychee 定时外链巡检发现不可达链接',
        });
      }
    }

    const items = normalizedItems.slice(0, 100);
    const summary =
      typeof body.summary === 'string' && body.summary.trim()
        ? body.summary.trim().slice(0, 600)
        : summaryObj
          ? `巡检状态 ${body.status ?? 'COMPLETED'}：健康度 ${healthScore}，阻断 ${summaryObj.errors ?? 0}，警示 ${summaryObj.warnings ?? 0}，失效外链 ${summaryObj.brokenExternalLinks ?? 0}`
          : `巡检完成，发现 ${items.length} 条待关注项`;

    const compactPayloadObj = {
      runId,
      source,
      commitSha,
      branch,
      status: nonEmptyString(body.status, 40) ?? undefined,
      healthScore,
      articleCount,
      issueCount: items.length,
      summary,
      metrics:
        body.metrics && typeof body.metrics === 'object' && !Array.isArray(body.metrics)
          ? body.metrics
          : (summaryObj ?? undefined),
      externalLinks: body.externalLinks
        ? {
            total: Number(body.externalLinks.total ?? 0),
            successful: Number(body.externalLinks.successful ?? 0),
            excluded: Number(body.externalLinks.excluded ?? 0),
            brokenCount: Number(
              body.externalLinks.brokenCount ?? body.externalLinks.broken?.length ?? 0,
            ),
            broken: Array.isArray(body.externalLinks.broken)
              ? body.externalLinks.broken.slice(0, 20)
              : [],
          }
        : undefined,
      itemKeys: items
        .slice(0, 50)
        .map((it) => it.proposalKey ?? `${it.articleId}:${it.title.slice(0, 40)}`),
      createdAt: nowIso,
    };
    let payloadJson = JSON.stringify(compactPayloadObj);
    if (textEncoder.encode(payloadJson).byteLength > 32_000) {
      payloadJson = JSON.stringify({
        runId,
        source,
        commitSha,
        branch,
        healthScore,
        articleCount,
        issueCount: items.length,
        summary,
        createdAt: nowIso,
      });
    }

    try {
      const statements: D1PreparedStatementLike[] = [
        env.SG_DB
          .prepare(
            `INSERT INTO inspection_runs (
              id, source, commit_sha, branch, health_score, article_count, issue_count, summary, payload_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              source = excluded.source,
              commit_sha = excluded.commit_sha,
              branch = excluded.branch,
              health_score = excluded.health_score,
              article_count = excluded.article_count,
              issue_count = excluded.issue_count,
              summary = excluded.summary,
              payload_json = excluded.payload_json,
              created_at = excluded.created_at`,
          )
          .bind(
            runId,
            source,
            commitSha,
            branch,
            healthScore,
            articleCount,
            items.length,
            summary,
            payloadJson,
            nowIso,
          ),
        // 将先前轮次遗留的 open 条目归档为 resolved，保持活跃队列与最新全站巡检一致
        env.SG_DB
          .prepare(`UPDATE inbox_items SET status = 'resolved', updated_at = ? WHERE status = 'open' AND run_id != ?`)
          .bind(nowIso, runId),
      ];

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const itemId = nonEmptyString(item.id, 120) ?? `${runId}-item-${i + 1}`;
        const proposalKey = nonEmptyString(item.proposalKey, 160) ?? `${item.articleId}:${item.category ?? 'general'}`;
        const articleTitle = nonEmptyString(item.articleTitle, 160) ?? '';
        const category = nonEmptyString(item.category, 40) ?? 'link-integrity';
        const priority = nonEmptyString(item.priority, 8) ?? 'P1';
        const status = nonEmptyString(item.status, 24) ?? 'open';
        const evidence = nonEmptyString(item.evidence, 600) ?? '';
        const whyNow = nonEmptyString(item.whyNow, 400) ?? '';

        statements.push(
          env.SG_DB
            .prepare(
              `INSERT INTO inbox_items (
                id, run_id, proposal_key, article_id, article_title,
                category, priority, status, title, evidence, why_now, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                run_id = excluded.run_id,
                proposal_key = excluded.proposal_key,
                article_id = excluded.article_id,
                article_title = excluded.article_title,
                category = excluded.category,
                priority = excluded.priority,
                status = excluded.status,
                title = excluded.title,
                evidence = excluded.evidence,
                why_now = excluded.why_now,
                updated_at = excluded.updated_at`,
            )
            .bind(
              itemId,
              runId,
              proposalKey,
              item.articleId,
              articleTitle,
              category,
              priority,
              status,
              item.title,
              evidence,
              whyNow,
              nowIso,
              nowIso,
            ),
        );
      }

      if (env.SG_DB.batch) {
        await env.SG_DB.batch(statements);
      } else {
        for (const stmt of statements) {
          await stmt.run();
        }
      }

      return jsonResponse({
        ok: true,
        runId,
        insertedItems: statements.length - 2,
        createdAt: nowIso,
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '巡检结果入库失败' },
        500,
      );
    }
  }

  return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
}

function safeJsonParse<T>(raw: string | null | undefined): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

async function handleSessionsApi(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'DELETE') {
    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
  }

  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  if (!(await checkRateLimitAsync(ip, env))) {
    return jsonResponse({ ok: false, error: '当前 IP 调用频率过高，请稍后再试' }, 429);
  }

  if (!env.SG_DB) {
    if (request.method === 'GET') {
      return jsonResponse({
        ok: true,
        available: false,
        sessions: [],
        reminders: [],
      });
    }
    return jsonResponse(
      { ok: false, available: false, error: '服务端未绑定 SG_DB，请继续使用本地浏览器存储' },
      501,
    );
  }

  const actor = resolveActorContext(request, env);
  if (!actor.canWriteDb) {
    return jsonResponse(
      { ok: false, available: true, error: '需要有效站主写回口令才能读写云端会话与提醒' },
      403,
    );
  }

  if (request.method === 'GET') {
    try {
      const sessionsRes = await env.SG_DB
        .prepare(
          `SELECT id, title, summary, created_at, updated_at
           FROM pa_sessions
           ORDER BY updated_at DESC
           LIMIT 20`,
        )
        .all<{
          id: string;
          title: string;
          summary: string | null;
          created_at: string;
          updated_at: string;
        }>();

      const sessionRows = sessionsRes.results ?? [];
      const sessionIds = sessionRows.map((s) => s.id);
      let messageRows: Array<{
        id: string;
        session_id: string;
        role: 'user' | 'assistant';
        content: string;
        command: string | null;
        referenced_json: string | null;
        model_name: string | null;
        used_live_llm: number;
        actions_json: string | null;
        tool_trace_json: string | null;
        thinking: string | null;
        draft_pr_json: string | null;
        created_at: string;
      }> = [];

      if (sessionIds.length > 0) {
        const placeholders = sessionIds.map(() => '?').join(', ');
        // 按最近 20 个会话精确过滤，并先取最新 500 条再外层正序排列，杜绝全库超 500 条时丢失新消息
        const messagesRes = await env.SG_DB
          .prepare(
            `SELECT id, session_id, role, content, command, referenced_json, model_name, used_live_llm,
                    actions_json, tool_trace_json, thinking, draft_pr_json, created_at
             FROM (
               SELECT id, session_id, role, content, command, referenced_json, model_name, used_live_llm,
                      actions_json, tool_trace_json, thinking, draft_pr_json, created_at
               FROM pa_messages
               WHERE session_id IN (${placeholders})
               ORDER BY created_at DESC
               LIMIT 500
             )
             ORDER BY created_at ASC`,
          )
          .bind(...sessionIds)
          .all<(typeof messageRows)[number]>();
        messageRows = messagesRes.results ?? [];
      }

      const remindersRes = await env.SG_DB
        .prepare(
          `SELECT id, title, cadence, article_id, article_title, status, source, created_at, completed_at
           FROM reminders
           ORDER BY updated_at DESC
           LIMIT 100`,
        )
        .all<{
          id: string;
          title: string;
          cadence: string | null;
          article_id: string | null;
          article_title: string | null;
          status: 'active' | 'done';
          source: 'slash' | 'pa' | 'manual';
          created_at: string;
          completed_at: string | null;
        }>();

      const messagesBySession = new Map<string, Array<Record<string, unknown>>>();
      for (const m of messageRows) {
        const list = messagesBySession.get(m.session_id) ?? [];
        list.push({
          id: m.id,
          role: m.role,
          content: m.content,
          command: m.command ?? undefined,
          referenced: safeJsonParse(m.referenced_json),
          timestamp: m.created_at,
          modelName: m.model_name ?? undefined,
          usedLiveLlm: Boolean(m.used_live_llm),
          actions: safeJsonParse(m.actions_json),
          toolTrace: safeJsonParse(m.tool_trace_json),
          thinking: m.thinking ?? undefined,
          draftPr: safeJsonParse(m.draft_pr_json),
        });
        messagesBySession.set(m.session_id, list);
      }

      const sessions = sessionRows.map((s) => ({
        id: s.id,
        title: s.title,
        summary: s.summary ?? undefined,
        createdAt: s.created_at,
        updatedAt: s.updated_at,
        messages: messagesBySession.get(s.id) ?? [],
      }));

      const reminders = (remindersRes.results ?? []).map((r) => ({
        id: r.id,
        title: r.title,
        cadence: r.cadence ?? undefined,
        articleId: r.article_id ?? undefined,
        articleTitle: r.article_title ?? undefined,
        status: r.status,
        source: r.source,
        createdAt: r.created_at,
        completedAt: r.completed_at ?? undefined,
      }));

      return jsonResponse({ ok: true, available: true, sessions, reminders });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '读取云端会话失败' },
        500,
      );
    }
  }

  if (request.method === 'POST') {
    const bodyResult = await readRequestBodyWithByteLimit(request, MAX_SESSIONS_BODY_BYTES);
    if (!bodyResult.ok) {
      return jsonResponse({ ok: false, error: '同步会话请求体过大（上限 256KB）' }, 413);
    }
    const rawBody = bodyResult.text;

    let body: {
      session?: Record<string, unknown>;
      sessions?: Array<Record<string, unknown>>;
      reminders?: Array<Record<string, unknown>>;
    };
    try {
      body = JSON.parse(rawBody) as typeof body;
    } catch {
      return jsonResponse({ ok: false, error: '无效的 JSON 请求体' }, 400);
    }

    const inputSessions: Array<Record<string, unknown>> = [];
    if (body.session && typeof body.session === 'object') {
      inputSessions.push(body.session);
    }
    if (Array.isArray(body.sessions)) {
      inputSessions.push(...body.sessions.slice(0, 20));
    }
    const inputReminders = Array.isArray(body.reminders) ? body.reminders.slice(0, 100) : [];

    const nowIso = new Date().toISOString();
    const statements: D1PreparedStatementLike[] = [];
    let savedSessions = 0;
    let savedReminders = 0;

    for (const s of inputSessions) {
      const id = nonEmptyString(s.id, 120);
      const title = nonEmptyString(s.title, 160);
      if (!id || !title) continue;
      const summary = nonEmptyString(s.summary, 400) ?? null;
      const createdAt = nonEmptyString(s.createdAt, 64) ?? nowIso;
      const updatedAt = nonEmptyString(s.updatedAt, 64) ?? nowIso;

      // 标准 SQLite UPSERT，避免 INSERT OR REPLACE 触发 ON DELETE CASCADE 清空关联消息
      statements.push(
        env.SG_DB
          .prepare(
            `INSERT INTO pa_sessions (id, title, summary, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               summary = excluded.summary,
               updated_at = excluded.updated_at`,
          )
          .bind(id, title, summary, createdAt, updatedAt),
      );
      savedSessions += 1;

      if (Array.isArray(s.messages)) {
        for (const rawMsg of s.messages.slice(-80)) {
          if (!rawMsg || typeof rawMsg !== 'object') continue;
          const m = rawMsg as Record<string, unknown>;
          const msgId = nonEmptyString(m.id, 120);
          const role = m.role === 'user' || m.role === 'assistant' ? m.role : null;
          if (!msgId || !role) continue;
          const content = typeof m.content === 'string' ? m.content : '';
          statements.push(
            env.SG_DB
              .prepare(
                `INSERT INTO pa_messages (
                  id, session_id, role, content, command, referenced_json, model_name,
                  used_live_llm, actions_json, tool_trace_json, thinking, draft_pr_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  content = excluded.content,
                  command = excluded.command,
                  referenced_json = excluded.referenced_json,
                  model_name = excluded.model_name,
                  used_live_llm = excluded.used_live_llm,
                  actions_json = excluded.actions_json,
                  tool_trace_json = excluded.tool_trace_json,
                  thinking = excluded.thinking,
                  draft_pr_json = excluded.draft_pr_json`,
              )
              .bind(
                msgId,
                id,
                role,
                content,
                nonEmptyString(m.command, 40) ?? null,
                m.referenced ? JSON.stringify(m.referenced) : null,
                nonEmptyString(m.modelName, 80) ?? null,
                m.usedLiveLlm ? 1 : 0,
                Array.isArray(m.actions) ? JSON.stringify(m.actions) : null,
                Array.isArray(m.toolTrace) ? JSON.stringify(m.toolTrace) : null,
                typeof m.thinking === 'string' ? m.thinking.slice(0, 8000) : null,
                m.draftPr ? JSON.stringify(m.draftPr) : null,
                nonEmptyString(m.timestamp, 64) ?? nowIso,
              ),
          );
        }
      }
    }

    for (const r of inputReminders) {
      if (!r || typeof r !== 'object') continue;
      const id = nonEmptyString(r.id, 120);
      const title = nonEmptyString(r.title, 200);
      if (!id || !title) continue;
      const status = r.status === 'done' ? 'done' : 'active';
      const source = r.source === 'slash' || r.source === 'pa' ? r.source : 'manual';
      statements.push(
        env.SG_DB
          .prepare(
            `INSERT INTO reminders (
              id, title, cadence, article_id, article_title, status, source, created_at, completed_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title,
              cadence = excluded.cadence,
              article_id = excluded.article_id,
              article_title = excluded.article_title,
              status = excluded.status,
              source = excluded.source,
              completed_at = excluded.completed_at,
              updated_at = excluded.updated_at`,
          )
          .bind(
            id,
            title,
            nonEmptyString(r.cadence, 40) ?? null,
            nonEmptyString(r.articleId, 120) ?? null,
            nonEmptyString(r.articleTitle, 160) ?? null,
            status,
            source,
            nonEmptyString(r.createdAt, 64) ?? nowIso,
            nonEmptyString(r.completedAt, 64) ?? null,
            nowIso,
          ),
      );
      savedReminders += 1;
    }

    try {
      if (statements.length > 0) {
        if (env.SG_DB.batch) {
          await env.SG_DB.batch(statements);
        } else {
          for (const stmt of statements) {
            await stmt.run();
          }
        }
      }
      return jsonResponse({ ok: true, available: true, savedSessions, savedReminders });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '写入云端会话失败' },
        500,
      );
    }
  }

  if (request.method === 'DELETE') {
    const url = new URL(request.url);
    let sessionId = url.searchParams.get('id')?.trim() || url.searchParams.get('sessionId')?.trim() || '';
    let reminderId = url.searchParams.get('reminderId')?.trim() || '';

    if (!sessionId && !reminderId) {
      const bodyResult = await readRequestBodyWithByteLimit(request, MAX_DELETE_BODY_BYTES);
      if (!bodyResult.ok) {
        return jsonResponse({ ok: false, error: '删除请求体过大' }, 413);
      }
      if (bodyResult.text.trim()) {
        try {
          const body = JSON.parse(bodyResult.text) as {
            sessionId?: string;
            id?: string;
            reminderId?: string;
          };
          sessionId = (body.sessionId ?? body.id ?? '').trim();
          reminderId = (body.reminderId ?? '').trim();
        } catch {
          // 允许空或非 JSON 请求体
        }
      }
    }

    if (!sessionId && !reminderId) {
      return jsonResponse({ ok: false, error: '请提供要删除的 sessionId 或 reminderId' }, 400);
    }

    try {
      const statements: D1PreparedStatementLike[] = [];
      if (sessionId) {
        statements.push(env.SG_DB.prepare('DELETE FROM pa_messages WHERE session_id = ?').bind(sessionId));
        statements.push(env.SG_DB.prepare('DELETE FROM pa_sessions WHERE id = ?').bind(sessionId));
      }
      if (reminderId) {
        statements.push(env.SG_DB.prepare('DELETE FROM reminders WHERE id = ?').bind(reminderId));
      }
      if (env.SG_DB.batch) {
        await env.SG_DB.batch(statements);
      } else {
        for (const stmt of statements) {
          await stmt.run();
        }
      }
      return jsonResponse({
        ok: true,
        available: true,
        deleted: {
          ...(sessionId ? { sessionId } : {}),
          ...(reminderId ? { reminderId } : {}),
        },
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '删除云端记录失败' },
        500,
      );
    }
  }

  return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
}

// ============================================================================
// 主 API 网关（/api/sitegardener）
// ============================================================================

async function handleSiteGardenerApi(
  request: Request,
  env: WorkerEnv,
  ctx?: WorkerExecutionContextLike,
): Promise<Response> {
  const serverCfg = resolveServerProvider(env);
  const actor = resolveActorContext(request, env);

  if (request.method === 'GET') {
    return jsonResponse({
      available: Boolean(serverCfg),
      provider: serverCfg?.provider ?? 'offline',
      providerLabel: serverCfg?.providerLabel ?? '本地规则引擎',
      model: serverCfg?.model ?? 'deterministic-engine',
      actorMode: actor.mode,
      capabilities: {
        stream: true,
        draftPrLive: Boolean(env.GITHUB_TOKEN?.trim() && (env.GITHUB_REPO?.trim() || DEFAULT_GITHUB_REPO)),
        d1: Boolean(env.SG_DB),
        patrol: Boolean(env.SG_DB),
        authEnabled: Boolean(env.OWNER_GITHUB_ID?.trim()),
      },
    });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
  }

  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  if (!(await checkRateLimitAsync(ip, env))) {
    return jsonResponse({ ok: false, error: '当前 IP 调用已达演示上限，请稍后再试或切离线模式' }, 429);
  }

  const bodyResult = await readRequestBodyWithByteLimit(request, MAX_PR_RAW_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonResponse({ ok: false, error: '请求体过大（超出全局体积上限）' }, 413);
  }

  let payload: AgentRequestPayload;
  try {
    payload = JSON.parse(bodyResult.text) as AgentRequestPayload;
  } catch {
    return jsonResponse({ ok: false, error: '无效的 JSON 请求体' }, 400);
  }

  // create-draft-pr 放宽至 512KB（由 validatePrFilePaths 精确核验内容字节）；其他 action 严格保持 96KB（UTF-8 字节）
  if (payload.action !== 'create-draft-pr' && bodyResult.byteLength > MAX_STANDARD_BODY_BYTES) {
    return jsonResponse({ ok: false, error: '请求体过大（上限 96KB）' }, 413);
  }

  // GitHub Draft PR 与 PR 状态查询不依赖 LLM API Key，提前路由
  if (payload.action === 'create-draft-pr') {
    return handleCreateDraftPr(request, env, payload, actor);
  }
  if (payload.action === 'get-pr-status') {
    return handleGetPrStatus(request, env, payload, actor);
  }

  const customResolution = resolveCustomProvider(request);
  if (customResolution.kind === 'invalid') {
    return jsonResponse({ ok: false, error: customResolution.error }, 400);
  }
  const activeCfg = customResolution.kind === 'ok' ? customResolution.config : serverCfg;
  if (!activeCfg) {
    return jsonResponse({ ok: false, error: '服务端未配置 LLM API Key' }, 503);
  }

  // 分支 -4：站点 PA 流式对话 + Client-Driven Tool Calling（SSE）
  if (payload.action === 'pa-chat-stream') {
    return handlePaChatStream(request, env, activeCfg, payload, ctx);
  }

  // 分支 -3：站点 PA 对话通道（掌握全站上下文与长期记忆，可输出受控可执行动作建议）
  if (payload.action === 'pa-chat') {
    const systemPrompt = [
      '你是个人博客「惚恍 (tzujan.me)」的私人站点维护助手（站点 PA / SiteGardener）。',
      '你的定位不是空泛的聊天机器人，而是熟悉站长所有文章、草稿、巡检发现、写作偏好（LESSONS.md）、暂缓记忆（MEMORY_LOG）和长期提醒（REMINDERS）的长期搭档。',
      '沟通风格：平实、克制、直奔重点，避免官话、AI 套话和过度热情的感叹号；给出清晰可落地的结论。',
      '严格事实约束：你只能引用 siteSnapshot 与 referenced 里真实存在的文章、建议、规则与提醒，严禁编造不存在的文章标题、slug、字数或错误。',
      '读写联动能力（actions 数组，最多 3 项，不需要操作时返回 []）：',
      '- "add_reminder": 当用户希望记录长期提醒、待办、发文前核对项或后续回看计划时使用。payload: { "reminderTitle": "清晰简洁的提醒事项", "reminderCadence": "如 每次发文前 / 下周复盘 / 长期关注", "articleId": "可选关联文章id" }',
      '- "complete_reminder": 当用户明确说某条已有提醒已完成时使用。payload: { "reminderId": "必须来自 siteSnapshot.reminders 中的真实 id" }',
      '- "propose_lesson": 当用户明确要沉淀写作品味、偏好或禁词/排版规则（如 /learn 或“以后记住别写……”）时使用。前端将用写时黄金回归门禁回测后入库。payload: { "lessonRule": "清晰可执行的规则表述", "lessonScope": "global|voice-polish|link-integrity|metadata-schema|inbox-promotion" }',
      '- "snooze_proposal": 当用户想暂缓某条巡检建议时使用。payload: { "proposalArticleId": "必须来自 siteSnapshot.proposals 的真实 articleId", "snoozeDays": 7 或 14, "snoozeReason": "简短原因" }',
      '- "open_article": 当你推荐用户去查看或修订某篇具体文章时使用。payload: { "articleId": "真实 articleId", "articleTab": "diff|preview|edit|slop|crosspost" }',
      '- "rescan_site": 当用户明确要求重新扫描全站时使用。payload: {}',
      SITE_TASTE_BASELINE,
      '仅返回严格 JSON：{ "reply": "自然、有条理的中文回复（可分段落或用简洁条目）", "actions": [{ "kind": "...", "label": "简短按钮/动作标题（12字内）", "detail": "一句话说明落地效果", "payload": { ... } }] }',
    ].join('\n');

    const userPrompt = JSON.stringify(
      {
        message: payload.message ?? '',
        command: payload.command ?? '',
        referenced: payload.referenced ?? null,
        recentHistory: (payload.history ?? []).slice(-8),
        siteSnapshot: payload.siteSnapshot ?? {},
      },
      null,
      2,
    );

    try {
      const res = await callUpstreamJson({
        baseUrl: activeCfg.baseUrl,
        apiKey: activeCfg.apiKey,
        model: activeCfg.model,
        systemPrompt,
        userPrompt,
        effort: (activeCfg.defaultEffort as 'low' | 'medium' | 'high' | undefined) ?? 'low',
        maxTokens: 4096,
      });

      if (!res.ok) {
        return jsonResponse(
          { ok: false, error: res.error, usage: res.usage, elapsedMs: res.elapsedMs },
          res.status,
        );
      }

      const allowedKinds = new Set([
        'add_reminder',
        'complete_reminder',
        'propose_lesson',
        'snooze_proposal',
        'open_article',
        'rescan_site',
      ]);

      const rawActions = Array.isArray(res.parsed.actions) ? res.parsed.actions : [];
      const actions = rawActions
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(
              item &&
                typeof item === 'object' &&
                typeof (item as Record<string, unknown>).kind === 'string' &&
                allowedKinds.has(String((item as Record<string, unknown>).kind)),
            ),
        )
        .slice(0, 3)
        .map((item, idx) => ({
          id: `pa-act-${Date.now()}-${idx + 1}`,
          kind: String(item.kind),
          label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : '执行建议操作',
          detail: typeof item.detail === 'string' ? item.detail.trim() : '',
          status: 'pending',
          payload:
            item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)
              ? item.payload
              : {},
        }));

      scheduleUsageRecord(ctx, env, {
        action: 'pa-chat',
        providerLabel: activeCfg.providerLabel,
        model: res.model,
        targetLabel: payload.referenced?.title ?? (payload.command || '站点对话'),
        usage: res.usage,
        elapsedMs: res.elapsedMs,
      });

      return jsonResponse({
        ok: true,
        provider: activeCfg.provider,
        providerLabel: activeCfg.providerLabel,
        model: res.model,
        usage: res.usage,
        elapsedMs: res.elapsedMs,
        reply: typeof res.parsed.reply === 'string' ? res.parsed.reply.trim() : '',
        actions,
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '站点 PA 请求超时' },
        504,
      );
    }
  }

  // 分支 -2：规则黄金回归门禁（由将来消费长期记忆的 Agent 亲自拿候选规则在作者真实已发布旧文上试跑回测）
  if (payload.action === 'rule-regression') {
    const systemPrompt = [
      '你是个人博客「惚恍 (tzujan.me)」维护 Agent 的规则回归审查员（Rule Regression Gate）。',
      '作者准备把一条新的长期记忆/写作规则写入 LESSONS.md。由于将来正是你（Agent）要严格执行这些规则，你在规则正式入库前，必须先用作者已经亲手发布并满意的真实旧文样本（goldenSamples）、代码预筛结果（deterministicScan）以及现有规则（existingLessons）亲自做一次回归试跑，防止「规则腐化（Rule Rot）」——即规则过宽误伤好文章，或与旧规则互相打架。',
      '请严格判断三件事：',
      '1. 规则间冲突：candidateRule 与 existingLessons 是否存在直接矛盾、覆盖已有豁免或冗余重复？',
      '2. 黄金集误伤回放：如果你在未来严格遵守 candidateRule 去审校/改写 goldenSamples 里的真旧文，你会不会把作者原本写得自然克制的正常句子判为违规？结合 deterministicScan 的硬命中和你对样本的语义试跑做判断。',
      '3. 收窄建议：如果 verdict 是 "narrow" 或 "conflict"，给出一条更精准、收窄了语境或作用域的建议规则（narrowedRuleSuggestion），保留作者真实意图但避免误伤旧文。',
      '严格防幻觉要求：falsePositiveHits 里的每一条 quote 必须 100% 逐字复制自 goldenSamples（description 或 excerpt）或 deterministicScan.sampleHits，绝不能改写或编造任何字！若确实 0 误伤且无冲突，verdict 设为 "pass" 且 falsePositiveHits 返回 []。',
      '仅返回严格 JSON：{ "verdict": "pass|narrow|conflict", "summary": "2句以内克制直白的回测结论", "conflictWithLessonIds": ["L-01"], "conflictReason": "无冲突则为空字符串", "falsePositiveHits": [{ "articleId": "...", "articleTitle": "...", "location": "description|body", "quote": "100%逐字旧文原句", "reason": "若严格按此规则执行会如何误伤该句" }], "narrowedRuleSuggestion": "收窄后的建议规则（pass时可为空）", "narrowedScopeSuggestion": "voice-polish|global|link-integrity|metadata-schema|inbox-promotion", "narrowedBannedTerms": ["可选精准禁词"] }',
    ].join('\n');

    const userPrompt = JSON.stringify(
      {
        candidateRule: payload.candidateRule,
        scope: payload.scope,
        extractedTerms: payload.extractedTerms ?? [],
        existingLessons: payload.existingLessons ?? [],
        deterministicScan: payload.deterministicScan ?? {},
        goldenSamples: payload.goldenSamples ?? [],
      },
      null,
      2,
    );

    try {
      const res = await callUpstreamJson({
        baseUrl: activeCfg.baseUrl,
        apiKey: activeCfg.apiKey,
        model: activeCfg.fastModel ?? activeCfg.model,
        systemPrompt,
        userPrompt,
        effort: (activeCfg.defaultEffort as 'low' | 'medium' | 'high' | undefined) ?? 'low',
        maxTokens: 2048,
      });

      if (!res.ok) {
        return jsonResponse({ ok: false, error: res.error, usage: res.usage, elapsedMs: res.elapsedMs }, res.status);
      }

      scheduleUsageRecord(ctx, env, {
        action: 'rule-regression',
        providerLabel: activeCfg.providerLabel,
        model: res.model,
        targetLabel: payload.candidateRule?.slice(0, 40),
        usage: res.usage,
        elapsedMs: res.elapsedMs,
      });

      return jsonResponse({
        ok: true,
        provider: activeCfg.provider,
        providerLabel: activeCfg.providerLabel,
        model: res.model,
        usage: res.usage,
        elapsedMs: res.elapsedMs,
        report: res.parsed,
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '规则回归回测超时' },
        504,
      );
    }
  }

  // 分支 -1：跨文章观点演进、张力与双向关联对照（严禁和稀泥、严禁编造原句）
  if (payload.action === 'cross-post-check') {
    const systemPrompt = [
      '你是个人博客「惚恍 (tzujan.me)」的跨篇知识对照编辑，负责把作者当前这篇文稿（article）与他自己过往已发布的真实相关章节（candidates，附带真实发布日期、slug 和 anchor）做深度对照。',
      '核心原则：宁缺毋滥，严禁为了凑数硬找风马牛不相及的伪矛盾，也严禁为了圆滑而强行和稀泥抹平真实观点分歧。',
      '只输出确实对作者有启发价值的跨篇线索（0 到 3 条），relation 仅限三类：',
      '- "evolution"（观点演进）：早先旧文写过 A，本文沿着同一问题推进、深化或修正为 B；',
      '- "tension"（观点张力）：本文某处判断与旧文存在隐性冲突、视角张力或前提变化，值得作者确认是否表述过绝对或补充呼应；',
      '- "backlink"（双向关联）：旧文某段正好是本文的重要铺垫或实证，适合建立双向互链。',
      '严格防幻觉约束（输出后会被确定性代码 100% 逐字校验，错一字即丢弃）：',
      '1. draftQuote 必须 100% 逐字复制自 article.description 或 article.body 中的完整句子或片段；',
      '2. pastSlug 必须原样复制自 candidates[i].slug，pastAnchor 必须原样复制自 candidates[i].anchor；',
      '3. pastQuote 必须 100% 逐字复制自该 candidate 的 excerpt 中的原句；',
      '4. analysis 用 1~2 句克制直白的话点明两句之间的具体推进、张力或互补点；',
      '5. forwardNote 给出 1 句可在本文补充的呼应语（含 Markdown 站内链接 `/posts/<pastSlug>/#<pastAnchor>`）；backwardNote 给出 1 句可在旧文补充的反向延伸语（含 `/posts/<article.slug>/`）。',
      '仅返回严格 JSON：{ "summary": "一句总评", "insights": [{ "relation": "evolution|tension|backlink", "draftQuote": "...", "pastSlug": "...", "pastAnchor": "...", "pastQuote": "...", "analysis": "...", "forwardNote": "...", "backwardNote": "..." }] }',
    ].join('\n');

    const userPrompt = JSON.stringify(
      {
        article: payload.article,
        candidates: payload.candidates ?? [],
      },
      null,
      2,
    );

    try {
      const res = await callUpstreamJson({
        baseUrl: activeCfg.baseUrl,
        apiKey: activeCfg.apiKey,
        model: activeCfg.fastModel ?? activeCfg.model,
        systemPrompt,
        userPrompt,
        effort: (activeCfg.defaultEffort as 'low' | 'medium' | 'high' | undefined) ?? 'low',
        maxTokens: 2560,
      });

      if (!res.ok) {
        return jsonResponse({ ok: false, error: res.error, usage: res.usage, elapsedMs: res.elapsedMs }, res.status);
      }

      scheduleUsageRecord(ctx, env, {
        action: 'cross-post-check',
        providerLabel: activeCfg.providerLabel,
        model: res.model,
        targetLabel: payload.article?.title,
        usage: res.usage,
        elapsedMs: res.elapsedMs,
      });

      return jsonResponse({
        ok: true,
        provider: activeCfg.provider,
        providerLabel: activeCfg.providerLabel,
        model: res.model,
        usage: res.usage,
        elapsedMs: res.elapsedMs,
        summary: typeof res.parsed.summary === 'string' ? res.parsed.summary : '',
        insights: Array.isArray(res.parsed.insights) ? res.parsed.insights : [],
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '跨篇对照请求超时' },
        504,
      );
    }
  }

  // 分支 0：发布前复核（程序确定性事实 + 正文通读 → Agent 综合判断内容完整性并组织自然语言意见）
  if (payload.action === 'publish-review') {
    const systemPrompt = [
      '你是个人博客「惚恍 (tzujan.me)」的编辑助手，负责对即将发布的文章草稿出具「发布前复核」意见。',
      '你会收到两份输入：1) 程序确定性检测出的结构化事实 facts（含链接、旧域名、笔误、元数据以及字数/章节/占位符/结尾等完整性信号）；2) 文章标题、摘要与正文。',
      '请把程序检测结果与你通读正文后的理解融合成简洁、克制、直接面向作者的自然语言复核意见。',
      '严格要求：',
      '1. 必须评估文章的内容完整性：开篇提出的问题或结构是否写完？是否存在半截段落、空/过短章节、未补完的 TODO/占位、只有骨架缺少具体展开或收尾仓促？',
      '2. 必须消化 facts 中的规范与链接问题（双链、旧站域名、笔误、分类或摘要缺失、语法问题），用人话整合说明，不要用分号罗列机器报错串，不要出现任何英文代码名或内部术语（禁止出现 NoRewardHack / DomainPolicy / SchemaCheck / Context 账本等词）。',
      '3. 若 hasAutoFixPatch 为 true 且存在链接/旧域名/笔误问题，说明系统已生成对应的自动修订补丁供左侧 Git Diff 核对。',
      '4. 诚实克制：若内容确实已经完整（例如多节展开充分、收尾自然、无占位符），不要硬挑刺，completenessNotes 直接返回 []；若规范也没有问题，technicalNotes 直接返回 []。',
      '5. readiness 取值只能为："ready"（内容完整且规范就绪）、"needs-work"（基本成篇但有少量待补或规范项待确认）、"incomplete"（内容有明显未写完缺口或过短更像提纲）。',
      '仅返回严格 JSON：{ "readiness": "ready|needs-work|incomplete", "headline": "10~18字核心结论", "summary": "2~3句自然语言总评", "completenessNotes": ["如内容完整性有缺口写1~3条具体建议，无则空数组"], "technicalNotes": ["如规范/链接/元数据有待处理项写1~3条自然语言说明，无则空数组"] }',
    ].join('\n');

    const userPrompt = JSON.stringify(
      {
        article: payload.article,
        facts: payload.facts ?? {},
        hasAutoFixPatch: Boolean(payload.hasAutoFixPatch),
      },
      null,
      2,
    );

    try {
      const res = await callUpstreamJson({
        baseUrl: activeCfg.baseUrl,
        apiKey: activeCfg.apiKey,
        model: activeCfg.fastModel ?? activeCfg.model,
        systemPrompt,
        userPrompt,
        effort: (activeCfg.defaultEffort as 'low' | 'medium' | 'high' | undefined) ?? 'low',
        maxTokens: 2048,
      });

      if (!res.ok) {
        return jsonResponse({ ok: false, error: res.error, usage: res.usage, elapsedMs: res.elapsedMs }, res.status);
      }

      scheduleUsageRecord(ctx, env, {
        action: 'publish-review',
        providerLabel: activeCfg.providerLabel,
        model: res.model,
        targetLabel: payload.article?.title,
        usage: res.usage,
        elapsedMs: res.elapsedMs,
      });

      return jsonResponse({
        ok: true,
        provider: activeCfg.provider,
        providerLabel: activeCfg.providerLabel,
        model: res.model,
        usage: res.usage,
        elapsedMs: res.elapsedMs,
        review: {
          readiness: typeof res.parsed.readiness === 'string' ? res.parsed.readiness : 'needs-work',
          headline: typeof res.parsed.headline === 'string' ? res.parsed.headline : '',
          summary: typeof res.parsed.summary === 'string' ? res.parsed.summary : '',
          completenessNotes: Array.isArray(res.parsed.completenessNotes)
            ? res.parsed.completenessNotes
            : [],
          technicalNotes: Array.isArray(res.parsed.technicalNotes)
            ? res.parsed.technicalNotes
            : [],
        },
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '发布前复核超时' },
        504,
      );
    }
  }

  // 分支 A：上下文隔离的独立「AI 痕迹检测」（只标出原句与理由，绝不越权强改）
  if (payload.action === 'review-ai-slop') {
    const systemPrompt = [
      '你是个人博客「惚恍 (tzujan.me)」的独立审稿人，职责是帮作者检查待发布/修订稿件中可能混入的「AI 润色痕迹 / 模板化表达」。',
      '核心原则：只做精准高亮提醒，绝不替作者大段重写文章；宁缺毋滥，若稿件自然克制就返回空数组 []。',
      '你将收到待检文章以及作者同栏目已发布的真实旧文节选（styleReferences）和历史偏好/误报豁免（lessons）。',
      '严格要求：',
      '1. 每条提醒的 quote 必须是从待检文章（description / cardLead / body）里 100% 逐字复制的连续原句，禁止改写或编造任何字！',
      '2. tag 只能取以下 6 个之一：["空泛套话", "端水转折", "强行升华", "AI摘要腔", "机械工整", "语气失真"]。',
      '3. reason 结合 styleReferences 用一句话说清为什么这句读起来像模板化润色而不像作者平时写法。',
      '4. suggestion 给出 1 句克制平实的可选改法参考（供作者决定，系统不会自动覆盖）。',
      '5. 若某句命中 lessons 里的 allowedPattern（作者曾标明不算问题），严禁重复报警。',
      SITE_TASTE_BASELINE,
      '仅返回严格 JSON：{ "summary": "一句总评", "flags": [{ "quote": "逐字原句", "tag": "空泛套话", "reason": "...", "suggestion": "...", "referencePostTitle": "对照旧文标题" }] }',
    ].join('\n');

    const userPrompt = JSON.stringify(
      {
        article: payload.article,
        styleReferences: payload.styleReferences ?? [],
        lessons: payload.lessons ?? [],
      },
      null,
      2,
    );

    try {
      const res = await callUpstreamJson({
        baseUrl: activeCfg.baseUrl,
        apiKey: activeCfg.apiKey,
        model: activeCfg.model,
        systemPrompt,
        userPrompt,
        effort: (activeCfg.defaultEffort as 'low' | 'medium' | 'high' | undefined) ?? 'low',
        maxTokens: 3072,
      });

      if (!res.ok) {
        return jsonResponse({ ok: false, error: res.error, usage: res.usage, elapsedMs: res.elapsedMs }, res.status);
      }

      scheduleUsageRecord(ctx, env, {
        action: 'review-ai-slop',
        providerLabel: activeCfg.providerLabel,
        model: res.model,
        targetLabel: payload.article?.title,
        usage: res.usage,
        elapsedMs: res.elapsedMs,
      });

      const rawFlags = Array.isArray(res.parsed.flags) ? res.parsed.flags : [];
      return jsonResponse({
        ok: true,
        provider: activeCfg.provider,
        providerLabel: activeCfg.providerLabel,
        model: res.model,
        usage: res.usage,
        elapsedMs: res.elapsedMs,
        summary: typeof res.parsed.summary === 'string' ? res.parsed.summary : '',
        flags: rawFlags,
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '审校请求超时' },
        504,
      );
    }
  }

  // 分支 B：Patch-First 局部补丁执行通道（严禁重吐整篇长文，必须查 siteIndex 真实站内路径）
  const todayUtcIso = new Date().toISOString().slice(0, 10);
  const systemPrompt = [
    '你是 SiteGardener，基于目标工程（Goal Engineering）维护个人博客 tzujan.me 的受控 Agent。',
    '你必须采用 Patch-First 协议：只输出需要变更的 frontmatter 字段和局部正文补丁 bodyEdits，绝不要重吐整篇长文！',
    '核心硬性约束（输出后会被确定性代码验证器严格校验，违规将直接打回）：',
    '1. 严禁通过删除整句/整段正文来消除悬空链接或报错（防 Reward Hacking），正文删减率必须 <= 15%。',
    `2. 已发布文章严禁修改原始 date；如需标注修订只允许设置 updated 字段（如 "${todayUtcIso}"）。`,
    '3. category 必须严格属于 ["格物", "论世", "观心"] 之一。',
    '4. 站内链接 /posts/<slug>/ 与 #锚点 必须 100% 源自输入中提供的 siteIndex 真实目录，严禁凭空编造任何站内 URL！',
    '5. 严禁保留旧站主域名 //mesiphy.github.io（但允许合法的 https://github.com/mesiphy/mesiphy.github.io 仓库链接）；严禁删丢正文已有的本地配图 /posts/...；严禁破坏 H2 原有 <span id="..."></span> 锚点与代码块 ``` 闭合。',
    '6. 当 inlineAnnotations 非空时，bodyEdits 只允许修改用户标注的 quote 所在句段，绝对禁止改动未标注的段落（防 SCOPE_DRIFT）；若批注仅针对正文句段且人类反馈未要求改写元数据，frontmatterPatch 必须返回 {}，严禁顺手改动 description、cardLead、tags、category 或 draft。',
    '7. bodyEdits 中每条 find 必须逐字复制原文片段，且包含足够上下文使其在原文中唯一命中 1 次！',
    SITE_TASTE_BASELINE,
    `仅返回严格 JSON：{ "summary": "一句修改说明", "frontmatterPatch": { "description": "...", "cardLead": "...", "category": "格物|论世|观心", "updated": "${todayUtcIso}" }, "bodyEdits": [{ "find": "原文唯一片段", "replace": "替换后片段", "reason": "改动原因" }] }（如正文无需修改，bodyEdits 返回 []）。`,
  ].join('\n');

  const userPrompt = JSON.stringify(
    {
      taskCategory: payload.category,
      article: payload.article,
      siteIndex: payload.siteIndex ?? [],
      guardrails: payload.guardrails,
      injectedLessons: payload.lessons ?? [],
      inlineAnnotations: payload.annotations ?? [],
      humanInterventionFeedback: payload.userFeedback ?? '',
      previousGuardrailRejectionFeedback: payload.guardrailErrorFeedback ?? '',
    },
    null,
    2,
  );

  // 预留分层路由：若配置了 LLM_FAST_MODEL 且是无报错的首次常规局部补丁，走快档；自愈重试走主力模型
  const useModel =
    activeCfg.fastModel && !payload.guardrailErrorFeedback ? activeCfg.fastModel : activeCfg.model;
  const effort: 'low' | 'medium' | 'high' = payload.guardrailErrorFeedback
    ? 'medium'
    : ((activeCfg.defaultEffort as 'low' | 'medium' | 'high' | undefined) ?? 'low');

  try {
    const res = await callUpstreamJson({
      baseUrl: activeCfg.baseUrl,
      apiKey: activeCfg.apiKey,
      model: useModel,
      systemPrompt,
      userPrompt,
      effort,
      maxTokens: 4096,
    });

    if (!res.ok) {
      return jsonResponse({ ok: false, error: res.error, usage: res.usage, elapsedMs: res.elapsedMs }, res.status);
    }

    const parsed = res.parsed;
    const rawFm =
      parsed.frontmatterPatch && typeof parsed.frontmatterPatch === 'object'
        ? (parsed.frontmatterPatch as Record<string, unknown>)
        : {};
    const fmPatch: Record<string, unknown> = {
      description:
        typeof rawFm.description === 'string'
          ? rawFm.description
          : typeof parsed.description === 'string'
            ? parsed.description
            : undefined,
      cardLead:
        typeof rawFm.cardLead === 'string'
          ? rawFm.cardLead
          : typeof parsed.cardLead === 'string'
            ? parsed.cardLead
            : undefined,
      category:
        typeof rawFm.category === 'string'
          ? rawFm.category
          : typeof parsed.category === 'string'
            ? parsed.category
            : undefined,
      updated:
        typeof rawFm.updated === 'string'
          ? rawFm.updated
          : typeof parsed.updated === 'string'
            ? parsed.updated
            : undefined,
      draft: typeof rawFm.draft === 'boolean' ? rawFm.draft : undefined,
    };

    const bodyEdits = Array.isArray(parsed.bodyEdits)
      ? parsed.bodyEdits
          .filter(
            (op): op is Record<string, unknown> =>
              Boolean(op && typeof op === 'object' && typeof (op as Record<string, unknown>).find === 'string'),
          )
          .map((op) => ({
            annotationId: typeof op.annotationId === 'string' ? op.annotationId : undefined,
            find: String(op.find),
            replace: typeof op.replace === 'string' ? op.replace : '',
            reason: typeof op.reason === 'string' ? op.reason : '局部修订',
          }))
      : [];

    scheduleUsageRecord(ctx, env, {
      action: 'patch',
      providerLabel: activeCfg.providerLabel,
      model: res.model,
      targetLabel: payload.article?.slug,
      usage: res.usage,
      elapsedMs: res.elapsedMs,
    });

    return jsonResponse({
      ok: true,
      provider: activeCfg.provider,
      providerLabel: activeCfg.providerLabel,
      model: res.model,
      usage: res.usage,
      elapsedMs: res.elapsedMs,
      proposal: {
        summary: typeof parsed.summary === 'string' ? parsed.summary : '已完成局部补丁修订',
        frontmatterPatch: fmPatch,
        bodyEdits,
        body: typeof parsed.body === 'string' ? parsed.body : undefined,
      },
    });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : '上游模型请求超时' },
      504,
    );
  }
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx?: WorkerExecutionContextLike,
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/sitegardener') {
      return handleSiteGardenerApi(request, env, ctx);
    }
    if (url.pathname === '/api/sitegardener/patrol') {
      return handlePatrolApi(request, env);
    }
    if (url.pathname === '/api/sitegardener/sessions') {
      return handleSessionsApi(request, env);
    }
    if (url.pathname === '/siteGardener' || url.pathname === '/siteGardener/') {
      return Response.redirect(new URL('/sitegardener/', url.origin).toString(), 301);
    }
    return env.ASSETS.fetch(request);
  },
};
