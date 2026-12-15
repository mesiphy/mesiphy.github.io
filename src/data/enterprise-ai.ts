/** 首页与报告共用题名、导读、目录和篇幅。 */
export const enterpriseAI = {
  href: '/reports/enterprise-ai-interaction/',
  guideHref: '/posts/enterprise-ai-interaction-report/',
  title: '穿越交互噪音',
  subtitle: '2025–2026 企业 AI 交互研究',
  lead: [
    '过去两年，人与 AI 的交互从一问一答扩展到共同编辑、后台委派和操作示范。',
    '把工作交给 AI 以后，人怎样在中途改主意，接手其中一步，再把余下的工作交还给它？',
  ],
  figures: 9,
} as const;

export const tocItems = [
  { href: '#exec-summary', label: '摘要', level: 1 },
  { href: '#chapter-1', label: '一、从问答到任务委派', level: 1 },
  { href: '#sec-1-1', label: '1.1 工作界面的变化', level: 2 },
  { href: '#sec-1-2', label: '1.2 直接委派与反复协作', level: 2 },
  { href: '#sec-1-3', label: '1.3 谁在中途打断 AI', level: 2 },
  { href: '#sec-1-4', label: '1.4 怎样识别交互噪音', level: 2 },
  { href: '#chapter-2', label: '二、六种交互方式的演变', level: 1 },
  { href: '#sec-2-1', label: '2.1 交互方式对照表', level: 2 },
  { href: '#sec-2-2', label: '2.2 对话与追问', level: 2 },
  { href: '#sec-2-3', label: '2.3 在原稿上共同编辑', level: 2 },
  { href: '#sec-2-4', label: '2.4 内嵌助手与桌面助手', level: 2 },
  { href: '#sec-2-5', label: '2.5 后台任务与并行分工', level: 2 },
  { href: '#sec-2-6', label: '2.6 工作流、技能与工具', level: 2 },
  { href: '#sec-2-7', label: '2.7 语音与界面操作', level: 2 },
  { href: '#chapter-3', label: '三、同一项工作，几种分工', level: 1 },
  { href: '#sec-3-1', label: '3.1 分工为何会改变', level: 2 },
  { href: '#sec-3-2', label: '3.2 财报分析中的共编', level: 2 },
  { href: '#sec-3-3', label: '3.3 周报中的周期委派', level: 2 },
  { href: '#sec-3-4', label: '3.4 怎样比较交互设计', level: 2 },
  { href: '#chapter-4', label: '四、团队怎样共用 AI', level: 1 },
  { href: '#sec-4-1', label: '4.1 从个人指令到团队惯例', level: 2 },
  { href: '#sec-4-2', label: '4.2 工作从哪里发起', level: 2 },
  { href: '#sec-4-3', label: '4.3 运行权限和费用', level: 2 },
  { href: '#chapter-5', label: '五、从 Kimi 看下一步', level: 1 },
  { href: '#sec-5-1', label: '5.1 四个月的版本记录', level: 2 },
  { href: '#sec-5-2', label: '5.2 人离开以后', level: 2 },
  { href: '#sec-5-3', label: '5.3 让 AI 看一遍做法', level: 2 },
  { href: '#sec-5-4', label: '5.4 哪些变化会留下', level: 2 },
] as const;

export const reportSections = tocItems.filter(item => item.level === 1);
export const reportChapterCount = reportSections.filter(item => item.href.startsWith('#chapter-')).length;
