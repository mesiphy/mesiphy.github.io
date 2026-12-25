interface AssetsFetcher {
  fetch(input: Request | URL | string, init?: RequestInit): Promise<Response>;
}

interface WorkerEnv {
  ASSETS: AssetsFetcher;
  LLM_API_KEY?: string;
  OPENAI_API_KEY?: string;
  KIMI_API_KEY?: string;
  LLM_BASE_URL?: string;
  LLM_MODEL?: string;
  /** 预留：配置后常规局部补丁可路由至轻量快档（如 gpt-6-luna / gpt-6.2-sol），自愈与审校走 LLM_MODEL */
  LLM_FAST_MODEL?: string;
  LLM_REASONING_EFFORT?: string;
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

type AgentRequestPayload =
  | PatchRequestPayload
  | SlopReviewRequestPayload
  | PublishReviewRequestPayload
  | RuleRegressionRequestPayload
  | CrossPostCheckRequestPayload
  | PaChatRequestPayload;

const ALLOWED_CUSTOM_HOSTS = new Set([
  'api.openai.com',
  'api.moonshot.cn',
  'api.deepseek.com',
  'openrouter.ai',
]);

const DEFAULT_OPENAI_MODEL = 'gpt-6.3-astra';
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_MAX_REQUESTS = 40;
const ipHits = new Map<string, number[]>();

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const prev = (ipHits.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX_REQUESTS) {
    ipHits.set(ip, prev);
    return false;
  }
  prev.push(now);
  ipHits.set(ip, prev);
  return true;
}

function providerDisplayLabel(provider: string, baseUrl: string): string {
  if (provider === 'kimi' || baseUrl.includes('moonshot')) return 'Kimi';
  if (baseUrl.includes('deepseek')) return 'DeepSeek';
  if (baseUrl.includes('openrouter')) return 'OpenRouter';
  if (provider === 'openai' || baseUrl.includes('openai.com')) return 'OpenAI';
  return 'API';
}

function isReasoningModel(model: string): boolean {
  const bare = model.includes('/') ? (model.split('/').pop() ?? model) : model;
  return /^(?:gpt-6|gpt-5|o1|o3|o4)/i.test(bare);
}

function resolveServerProvider(env: WorkerEnv): {
  apiKey: string;
  baseUrl: string;
  model: string;
  fastModel?: string;
  defaultEffort?: string;
  provider: string;
  providerLabel: string;
} | null {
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

function resolveCustomProvider(request: Request): {
  apiKey: string;
  baseUrl: string;
  model: string;
  fastModel?: string;
  defaultEffort?: string;
  provider: string;
  providerLabel: string;
} | null {
  const customKey = request.headers.get('x-custom-api-key')?.trim();
  if (!customKey) return null;

  const rawBase = (
    request.headers.get('x-custom-base-url')?.trim() || 'https://api.openai.com/v1'
  ).replace(/\/+$/, '');

  try {
    const parsed = new URL(rawBase);
    if (parsed.protocol !== 'https:' || !ALLOWED_CUSTOM_HOSTS.has(parsed.hostname)) {
      return null;
    }
    const isKimi = parsed.hostname.includes('moonshot');
    const isDeepSeek = parsed.hostname.includes('deepseek');
    return {
      apiKey: customKey,
      baseUrl: rawBase,
      model:
        request.headers.get('x-custom-model')?.trim() ||
        (isKimi ? 'kimi-k2-turbo-preview' : isDeepSeek ? 'deepseek-chat' : DEFAULT_OPENAI_MODEL),
      provider: 'custom',
      providerLabel: providerDisplayLabel('custom', rawBase),
    };
  } catch {
    return null;
  }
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

interface NormalizedTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  reported: boolean;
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
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
      input_tokens?: number;
      output_tokens?: number;
      prompt_tokens_details?: { cached_tokens?: number };
      completion_tokens_details?: { reasoning_tokens?: number };
    };
    choices?: Array<{ finish_reason?: string; message?: { content?: string } }>;
  };

  const rawUsage = result.usage;
  const promptTokens = Number(rawUsage?.prompt_tokens ?? rawUsage?.input_tokens ?? 0) || 0;
  const completionTokens = Number(rawUsage?.completion_tokens ?? rawUsage?.output_tokens ?? 0) || 0;
  const totalTokens = Number(rawUsage?.total_tokens ?? 0) || promptTokens + completionTokens;
  const reasoningTokens =
    Number(rawUsage?.completion_tokens_details?.reasoning_tokens ?? 0) || undefined;
  const cachedTokens = Number(rawUsage?.prompt_tokens_details?.cached_tokens ?? 0) || undefined;
  const usage: NormalizedTokenUsage = {
    promptTokens,
    completionTokens,
    totalTokens,
    reasoningTokens,
    cachedTokens,
    reported: Boolean(rawUsage && (promptTokens > 0 || completionTokens > 0 || totalTokens > 0)),
  };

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

async function handleSiteGardenerApi(request: Request, env: WorkerEnv): Promise<Response> {
  const serverCfg = resolveServerProvider(env);

  if (request.method === 'GET') {
    return jsonResponse({
      available: Boolean(serverCfg),
      provider: serverCfg?.provider ?? 'offline',
      providerLabel: serverCfg?.providerLabel ?? '本地规则引擎',
      model: serverCfg?.model ?? 'deterministic-engine',
    });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
  }

  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  if (!checkRateLimit(ip)) {
    return jsonResponse({ ok: false, error: '当前 IP 调用已达演示上限，请稍后再试或切离线模式' }, 429);
  }

  const customCfg = resolveCustomProvider(request);
  const activeCfg = customCfg ?? serverCfg;
  if (!activeCfg) {
    return jsonResponse({ ok: false, error: '服务端未配置 LLM API Key' }, 503);
  }

  const rawBody = await request.text();
  if (rawBody.length > 96_000) {
    return jsonResponse({ ok: false, error: '请求体过大（上限 96KB）' }, 413);
  }

  let payload: AgentRequestPayload;
  try {
    payload = JSON.parse(rawBody) as AgentRequestPayload;
  } catch {
    return jsonResponse({ ok: false, error: '无效的 JSON 请求体' }, 400);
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
        maxTokens: 2048,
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
  const systemPrompt = [
    '你是 SiteGardener，基于目标工程（Goal Engineering）维护个人博客 tzujan.me 的受控 Agent。',
    '你必须采用 Patch-First 协议：只输出需要变更的 frontmatter 字段和局部正文补丁 bodyEdits，绝不要重吐整篇长文！',
    '核心硬性约束（输出后会被确定性代码验证器严格校验，违规将直接打回）：',
    '1. 严禁通过删除整句/整段正文来消除悬空链接或报错（防 Reward Hacking），正文删减率必须 <= 15%。',
    '2. 已发布文章严禁修改原始 date；如需标注修订只允许设置 updated 字段（如 "2026-12-24"）。',
    '3. category 必须严格属于 ["格物", "论世", "观心"] 之一。',
    '4. 站内链接 /posts/<slug>/ 与 #锚点 必须 100% 源自输入中提供的 siteIndex 真实目录，严禁凭空编造任何站内 URL！',
    '5. 严禁保留旧站主域名 //mesiphy.github.io（但允许合法的 https://github.com/mesiphy/mesiphy.github.io 仓库链接）；严禁删丢正文已有的本地配图 /posts/...；严禁破坏 H2 原有 <span id="..."></span> 锚点与代码块 ``` 闭合。',
    '6. 当 inlineAnnotations 非空时，bodyEdits 只允许修改用户标注的 quote 所在句段，绝对禁止改动未标注的段落（防 SCOPE_DRIFT）。',
    '7. bodyEdits 中每条 find 必须逐字复制原文片段，且包含足够上下文使其在原文中唯一命中 1 次！',
    '仅返回严格 JSON：{ "summary": "一句修改说明", "frontmatterPatch": { "description": "...", "cardLead": "...", "category": "格物|论世|观心", "updated": "2026-12-24" }, "bodyEdits": [{ "find": "原文唯一片段", "replace": "替换后片段", "reason": "改动原因" }] }（如正文无需修改，bodyEdits 返回 []）。',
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
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/sitegardener') {
      return handleSiteGardenerApi(request, env);
    }
    if (url.pathname === '/siteGardener' || url.pathname === '/siteGardener/') {
      return Response.redirect(new URL('/sitegardener/', url.origin).toString(), 301);
    }
    return env.ASSETS.fetch(request);
  },
};
