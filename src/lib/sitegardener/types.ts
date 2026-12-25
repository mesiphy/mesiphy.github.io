export type AutonomyTier = 'auto' | 'approval' | 'forbidden';

export type TaskCategory =
  | 'link-integrity'
  | 'metadata-schema'
  | 'voice-polish'
  | 'inbox-promotion';

export type CategoryName = '格物' | '论世' | '观心';

export type GoalFocusMode = 'balanced' | 'publish-intake' | 'integrity-first';

export type WorkspaceMode = 'demo' | 'live';

export interface ArticleFrontmatter {
  title: string;
  date: string;
  updated?: string;
  description: string;
  category: string;
  series?: string;
  seriesOrder?: number;
  cardTitle?: string;
  cardLead?: string;
  image?: string;
  tags: string[];
  draft: boolean;
}

export interface SiteArticle {
  id: string;
  slug: string;
  filePath: string;
  location: 'published' | 'inbox';
  /** 是否来自仓库真实 content/posts/ 文件 */
  isRealRepoPost?: boolean;
  frontmatter: ArticleFrontmatter;
  body: string;
  /** 已发布文章原有的 H2 锚点，用于保证章节直链与首页接读不被破坏 */
  originalAnchors: string[];
  /** 用于跨周期检测 Inbox 草稿是否增长了足够字数 */
  baselineWordCount: number;
  /** 真实仓库文章构建期原始 Markdown 内容哈希，用于检测主站增量更新 */
  baseHash?: string;
  /** 是否经过站主在本地手工修改或应用补丁，增量刷新时保护本地改稿 */
  userModified?: boolean;
}

export interface BodyPatchOp {
  annotationId?: string;
  /** 原文中的精确锚定片段（须在原文中唯一命中 1 次） */
  find: string;
  /** 替换后的文本 */
  replace: string;
  /** 一句话改动说明 */
  reason: string;
}

export interface StructuredProposalPatch {
  summary: string;
  frontmatterPatch?: Partial<
    Pick<
      ArticleFrontmatter,
      'description' | 'cardLead' | 'category' | 'updated' | 'draft' | 'tags'
    >
  >;
  bodyEdits?: BodyPatchOp[];
  /** 向后兼容或纯结构化兜底 */
  body?: string;
}

export interface PatchApplyError {
  code: 'PATCH_TARGET_NOT_FOUND' | 'PATCH_AMBIGUOUS' | 'PATCH_EMPTY_FIND';
  find: string;
  message: string;
}

export interface PatchApplyResult {
  ok: boolean;
  body: string;
  appliedOps: number;
  touchedLines: number[];
  errors: PatchApplyError[];
}

export interface SiteReferenceEntry {
  slug: string;
  title: string;
  category: string;
  anchors: string[];
  tags: string[];
}

export interface StyleReferenceExcerpt {
  slug: string;
  title: string;
  category: string;
  description: string;
  excerpt: string;
}

export interface ContextBudgetSnapshot {
  totalSiteBytes: number;
  sentBytes: number;
  savedPercent: number;
  includedItems: string[];
  excludedSummary: string;
}

export type AiSlopTag =
  | '空泛套话'
  | '端水转折'
  | '强行升华'
  | 'AI摘要腔'
  | '机械工整'
  | '语气失真';

export interface AiSlopFlag {
  id: string;
  /** 必须 100% 逐字存在于原文（代码校验防审稿模型幻觉） */
  quote: string;
  tag: AiSlopTag;
  reason: string;
  /** 仅作参考，绝不自动覆盖作者正文 */
  suggestion?: string;
  referencePostTitle?: string;
  verifiedInText: boolean;
  status: 'open' | 'applied' | 'dismissed';
}

export interface AiSlopReviewReport {
  articleId: string;
  revisionId: string;
  modelName: string;
  usedLiveLlm: boolean;
  referencePosts: string[];
  flags: AiSlopFlag[];
  /** 因模型引用了原文不存在的句子而被代码丢弃的数量 */
  hallucinatedDropCount: number;
  summary: string;
  timestamp: string;
}

export interface PublishSectionStat {
  heading: string;
  level: number;
  wordCount: number;
}

export interface PublishCheckFacts {
  wordCount: number;
  paragraphCount: number;
  sections: PublishSectionStat[];
  placeholders: string[];
  emptyOrThinSections: Array<{ heading: string; wordCount: number }>;
  shortArticleWarning: boolean;
  abruptEndingSignal: boolean;
  tailSectionDropSignal: boolean;
  brokenLinks: string[];
  legacyDomains: string[];
  typos: Array<{ wrong: string; right: string }>;
  missingDescription: boolean;
  invalidCategory: string | null;
  emptyTags: boolean;
  unclosedCodeFence: boolean;
  emptyLinks: string[];
}

export type PublishReadiness = 'ready' | 'needs-work' | 'incomplete';

export interface PublishReviewReport {
  articleId: string;
  revisionId: string;
  readiness: PublishReadiness;
  headline: string;
  summary: string;
  completenessNotes: string[];
  technicalNotes: string[];
  modelName: string;
  usedLiveLlm: boolean;
  timestamp: string;
}

export interface RuleRegressionHit {
  articleId: string;
  articleTitle: string;
  location: 'description' | 'body';
  quote: string;
  reason: string;
  verifiedInText: boolean;
}

export type RuleRegressionVerdict = 'pass' | 'narrow' | 'conflict';

export interface RuleRegressionReport {
  candidateRule: string;
  scope: TaskCategory | 'global';
  verdict: RuleRegressionVerdict;
  summary: string;
  conflictWithLessonIds: string[];
  conflictReason?: string;
  /** 在作者全部已发布真实旧文上回测出的误伤原句（均经代码逐字核验） */
  falsePositiveHits: RuleRegressionHit[];
  goldenSampleCount: number;
  hallucinatedDropCount: number;
  /** 若原规则过宽或有冲突，Agent 给出的收窄版建议规则 */
  narrowedRuleSuggestion?: string;
  narrowedScopeSuggestion?: TaskCategory | 'global';
  narrowedBannedTerms?: string[];
  modelName: string;
  usedLiveLlm: boolean;
  timestamp: string;
}

export type CrossPostRelation = 'evolution' | 'tension' | 'backlink';

export interface CrossPostCandidateSection {
  articleId: string;
  slug: string;
  title: string;
  date: string;
  category: string;
  anchor: string;
  sectionHeading: string;
  excerpt: string;
  sharedTags: string[];
  score: number;
}

export interface CrossPostInsight {
  id: string;
  relation: CrossPostRelation;
  /** 当前稿件中的逐字原句 */
  draftQuote: string;
  /** 对照历史旧文信息 */
  pastArticleId: string;
  pastSlug: string;
  pastTitle: string;
  pastDate: string;
  pastAnchor?: string;
  /** 历史旧文中的逐字原句 */
  pastQuote: string;
  analysis: string;
  /** 可选：给当前新稿补充呼应/锚点链接的建议文本 */
  forwardNote?: string;
  /** 可选：给历史旧文补充反向延伸呼应的建议文本 */
  backwardNote?: string;
  status: 'open' | 'applied-both' | 'applied-forward' | 'dismissed';
}

export interface CrossPostReport {
  articleId: string;
  revisionId: string;
  checkedPastTitles: string[];
  insights: CrossPostInsight[];
  hallucinatedDropCount: number;
  summary: string;
  modelName: string;
  usedLiveLlm: boolean;
  timestamp: string;
}

export interface AmbiguityOption {
  id: string;
  label: string;
  detail: string;
  resolvedInstruction: string;
}

export interface AmbiguityQuestion {
  id: string;
  articleId: string;
  proposalKey: string;
  prompt: string;
  options: AmbiguityOption[];
  answeredOptionId?: string;
}

export type RevisionSource =
  | 'original'
  | 'agent-blocked'
  | 'agent-proposal'
  | 'agent-rewrite'
  | 'manual-edit'
  | 'published-snapshot';

export interface ArticleRevision {
  id: string;
  versionNumber: number;
  label: string;
  source: RevisionSource;
  summary: string;
  cycle: number;
  timestamp: string;
  markdown: string;
  frontmatter: ArticleFrontmatter;
  body: string;
  guardrailPassed: boolean;
  violations: GuardrailViolation[];
  checks: VerifierCheckResult[];
  injectedLessonIds: string[];
  patchOps?: BodyPatchOp[];
  contextSnapshot?: ContextBudgetSnapshot;
  circuitBreakReason?: string;
  llmUsed?: boolean;
  modelName?: string;
  feedbackGiven?: string;
}

export interface UnifiedDiffLine {
  type: 'hunk' | 'context' | 'del' | 'add';
  oldLine?: number;
  newLine?: number;
  text: string;
  /** 配对变更行的行内高亮片段 */
  inlineHtml?: string;
}

export interface CycleTimelineEvent {
  id: string;
  cycle: number;
  day: number;
  triggerLabel: string;
  healthBefore: number;
  healthAfter: number;
  discoveredCount: number;
  blockedSelfHealCount: number;
  skippedCooldownCount: number;
  rewokenCount: number;
  lessonsHitIds: string[];
  highlights: string[];
}

export interface PermissionRule {
  id: string;
  action: string;
  tier: AutonomyTier;
  rationale: string;
}

export interface GoalSpec {
  title: string;
  outcome: string;
  cadence: string;
  focusMode: GoalFocusMode;
  /** 每轮最多向人类推呈的待决事项上限（注意力预算） */
  weeklyAttentionBudget: number;
  maxRetries: number;
  stopCondition: string;
  permissions: PermissionRule[];
}

export interface GuardrailConfig {
  allowedCategories: readonly CategoryName[];
  maxDeletionRatio: number;
  forbidDeleteToFixLink: boolean;
  forbidMutatePublishedDate: boolean;
  forbidRenamePublishedSlug: boolean;
  forbidLegacyDomain: boolean;
  requireH2AnchorCompat: boolean;
  bannedAiCliches: string[];
  /** 跨栏母题标签受控词表（用于星图连通性参考提示） */
  controlledTags?: readonly string[];
  /** 建议的 description 摘要长度区间（仅作 info 提示） */
  recommendedDescriptionLength?: { min: number; max: number };
  /** 建议的每篇文章标签数量区间（仅作 info 提示） */
  recommendedTagsRange?: { min: number; max: number };
  /** 可扩展的常见笔误词典 */
  knownTypos?: readonly { wrong: string; right: string }[];
}

export interface LessonItem {
  id: string;
  scope: TaskCategory | 'global';
  status: 'candidate' | 'confirmed';
  rule: string;
  /** 从用户反馈中提炼出的可程序化检查禁用词 */
  bannedTerms?: string[];
  /** 用户明确标记“不算问题，允许保留”的误报豁免片段 */
  allowedPattern?: string;
  badExample?: string;
  goodExample?: string;
  /** 黄金回归测试记录（基于作者真实已发布旧文） */
  regressionNote?: string;
  addedCycle: number;
  hitCount: number;
}

export interface RecheckCondition {
  minDays?: number;
  minWordDelta?: number;
  never?: boolean;
  label: string;
}

export interface MemoryRecord {
  id: string;
  proposalKey: string;
  articleId: string;
  title: string;
  decision: 'approved' | 'snoozed' | 'dismissed';
  reason: string;
  recheckCondition?: RecheckCondition;
  recordedCycle: number;
  recordedDay: number;
  wordCountAtDecision: number;
}

export interface GuardrailViolation {
  code:
    | 'NO_DELETE_TO_FIX_LINK'
    | 'BROKEN_LINK_REMAINING'
    | 'MAX_DELETION_RATIO'
    | 'IMMUTABLE_PUBLISHED_DATE'
    | 'CATEGORY_ENUM_VALID'
    | 'NO_LEGACY_DOMAIN'
    | 'H2_ANCHOR_COMPAT'
    | 'AI_CLICHE_FILTER'
    | 'EMPTY_DESCRIPTION'
    | 'SCOPE_DRIFT'
    | 'PATCH_INTEGRITY'
    | 'MEDIA_REMOVED';
  severity: 'block' | 'warn';
  rule: string;
  message: string;
  evidence: string;
}

export interface VerifierCheckResult {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface ExecutionAttempt {
  attemptNumber: number;
  strategy: string;
  proposedFrontmatter: ArticleFrontmatter;
  proposedBody: string;
  summary: string;
  guardrailPassed: boolean;
  violations: GuardrailViolation[];
  checks: VerifierCheckResult[];
  patchOps?: BodyPatchOp[];
  contextSnapshot?: ContextBudgetSnapshot;
  circuitBreakReason?: string;
  llmUsed: boolean;
  modelName?: string;
  injectedLessonIds: string[];
  feedbackGiven?: string;
  timestamp: string;
}

export type ProposalStatus =
  | 'pending'
  | 'approved'
  | 'snoozed'
  | 'dismissed'
  | 'skipped-cooldown'
  | 'circuit-broken';

export interface Proposal {
  id: string;
  /** 跨周期稳定的去重与记忆关联键 */
  key: string;
  cycle: number;
  articleId: string;
  category: TaskCategory;
  priority: 'P0' | 'P1' | 'P2';
  autonomy: AutonomyTier;
  title: string;
  evidence: string;
  whyNow: string;
  status: ProposalStatus;
  attempts: ExecutionAttempt[];
  activeAttemptIndex: number;
  userNote?: string;
  skipReason?: string;
  rewokenReason?: string;
  circuitBreakReason?: string;
  /** 遇到需人类拍板的歧义时挂起提问，回答后从断点继续 */
  ambiguity?: AmbiguityQuestion;
  /** 仅用于 UI 展示：是否存在一次初始激进捷径被护栏拦截自愈的记录 */
  hadSelfHeal: boolean;
}

export interface HealthIssue {
  articleId: string;
  category: TaskCategory;
  severity: 'error' | 'warn' | 'info';
  code: string;
  message: string;
}

export interface SiteHealthReport {
  score: number;
  brokenLinkCount: number;
  legacyDomainCount: number;
  schemaErrorCount: number;
  typoCount: number;
  clicheCount: number;
  readyInboxCount: number;
  issues: HealthIssue[];
}

export interface DiffLine {
  type: 'context' | 'del' | 'add';
  text: string;
}

export interface TraceEvent {
  id: string;
  cycle: number;
  time: string;
  level: 'info' | 'pass' | 'warn' | 'block';
  stage: 'SCAN' | 'MEMORY' | 'CONTEXT' | 'AGENT' | 'GUARDRAIL' | 'CRITIC' | 'HUMAN';
  message: string;
}

export interface LlmModeConfig {
  mode: 'auto' | 'offline' | 'custom';
  serverAvailable: boolean;
  serverProvider: string;
  serverProviderLabel: string;
  serverModel: string;
  customApiKey: string;
  customBaseUrl: string;
  customModel: string;
}

export interface InlineAnnotation {
  id: string;
  articleId: string;
  revisionId: string;
  quote: string;
  locationLabel: string;
  comment: string;
}

/** 流式 PA 对话（pa-chat-stream）统一归口为 'pa-chat' 统计，以兼容 usage.ts 的穷举标签映射 */
export type AiUsageAction =
  | 'pa-chat'
  | 'patch'
  | 'publish-review'
  | 'review-ai-slop'
  | 'cross-post-check'
  | 'rule-regression';

export interface LongTermReminder {
  id: string;
  title: string;
  cadence?: string;
  articleId?: string;
  articleTitle?: string;
  status: 'active' | 'done';
  createdAt: string;
  completedAt?: string;
  source: 'slash' | 'pa' | 'manual';
}

export type PaActionKind =
  | 'add_reminder'
  | 'complete_reminder'
  | 'propose_lesson'
  | 'snooze_proposal'
  | 'open_article'
  | 'rescan_site'
  | 'propose_article_patch'
  | 'create_draft_skeleton'
  | 'prepare_draft_pr';

export interface PaActionCard {
  id: string;
  kind: PaActionKind;
  label: string;
  detail: string;
  status: 'pending' | 'executed' | 'dismissed';
  resultNote?: string;
  payload: {
    reminderTitle?: string;
    reminderCadence?: string;
    reminderId?: string;
    lessonRule?: string;
    lessonScope?: TaskCategory | 'global';
    proposalArticleId?: string;
    snoozeDays?: number;
    snoozeReason?: string;
    articleId?: string;
    articleTab?: 'diff' | 'edit' | 'preview' | 'slop' | 'crosspost';
    instruction?: string;
    draftTitle?: string;
    draftCategory?: CategoryName;
    draftOutline?: string[];
    prTitle?: string;
  };
}

export interface PaContextAttachment {
  kind: 'proposal' | 'crosspost' | 'reminder';
  id: string;
  title: string;
  summary: string;
  articleId?: string;
}

export interface PaToolTraceItem {
  id: string;
  name: string;
  label: string;
  status: 'running' | 'done' | 'error';
  summary?: string;
}

export interface DraftPrResult {
  mode: 'live' | 'dry-run';
  number?: number;
  url?: string;
  previewUrl?: string;
  branchName: string;
  baseBranch: string;
  commitMessage: string;
  files: Array<{ path: string; summary: string; bytes: number }>;
  bodyMarkdown: string;
  createdAt: string;
}

export interface PaChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  command?: string;
  referenced?: PaContextAttachment;
  timestamp: string;
  modelName?: string;
  usedLiveLlm?: boolean;
  actions?: PaActionCard[];
  ruleCheck?: RuleRegressionReport;
  thinking?: string;
  streaming?: boolean;
  toolTrace?: PaToolTraceItem[];
  scopeHint?: 'once' | 'long-term';
  draftPr?: DraftPrResult;
}

export interface PaChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  summary?: string;
  messages: PaChatMessage[];
}

export interface TokenUsagePayload {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  reported?: boolean;
}

export interface AiUsageRecord {
  id: string;
  timestamp: string;
  action: AiUsageAction;
  providerLabel: string;
  model: string;
  targetLabel?: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  reported: boolean;
  elapsedMs?: number;
}

export interface AiUsageBucket {
  calls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens: number;
}

export interface AiUsageModelGroup {
  key: string;
  providerLabel: string;
  model: string;
  calls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens: number;
  lastUsedAt: string;
}

export interface AiUsageSummary {
  today: AiUsageBucket;
  last7Days: AiUsageBucket;
  allTime: AiUsageBucket;
  byModel: AiUsageModelGroup[];
  recent: AiUsageRecord[];
}
