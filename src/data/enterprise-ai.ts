/** 首页与报告共用题名、导读、目录和篇幅。 */
export const enterpriseAI = {
  href: '/reports/enterprise-ai-interaction/',
  guideHref: '/posts/enterprise-ai-interaction-report/',
  title: '穿越交互噪音',
  subtitle: '2025–2026 企业 AI 交互研究',
  lead: [
    '假如 AI 替做表的人省了三个小时，接手的四位同事却各多花了四十五分钟核对。',
    '第一天演示时，大家都看见了省下的三个小时。第二年续费时，谁还记得那四个四十五分钟？',
  ],
  figures: 9,
} as const;

export const tocItems = [
  { href: '#exec-summary', label: '摘要', level: 1 },
  { href: '#chapter-1', label: '一、怎样判断省了多少工夫', level: 1 },
  { href: '#sec-1-1', label: '1.1 两份调查的口径', level: 2 },
  { href: '#sec-1-2', label: '1.2 哪些操作还会留下', level: 2 },
  { href: '#sec-1-3', label: '1.3 四个检查点', level: 2 },
  { href: '#sec-1-4', label: '1.4 写代码的经验', level: 2 },
  { href: '#chapter-2', label: '二、六种协作方式', level: 1 },
  { href: '#sec-2-1', label: '2.1 对照表与选择', level: 2 },
  { href: '#sec-2-2', label: '2.2 对话', level: 2 },
  { href: '#sec-2-3', label: '2.3 共编与文件', level: 2 },
  { href: '#sec-2-4', label: '2.4 插件和桌面助手', level: 2 },
  { href: '#sec-2-5', label: '2.5 后台并行', level: 2 },
  { href: '#sec-2-6', label: '2.6 工作流与技能', level: 2 },
  { href: '#sec-2-7', label: '2.7 界面操作和语音', level: 2 },
  { href: '#chapter-3', label: '三、两道验收题', level: 1 },
  { href: '#sec-3-1', label: '3.1 怎样作比较', level: 2 },
  { href: '#sec-3-2', label: '3.2 财报与演示稿', level: 2 },
  { href: '#sec-3-3', label: '3.3 竞品周报', level: 2 },
  { href: '#sec-3-4', label: '3.4 记录结果', level: 2 },
  { href: '#chapter-4', label: '四、团队为什么续费', level: 1 },
  { href: '#sec-4-1', label: '4.1 谁得到好处', level: 2 },
  { href: '#sec-4-2', label: '4.2 三种计费办法', level: 2 },
  { href: '#sec-4-3', label: '4.3 从哪里开始试用', level: 2 },
  { href: '#chapter-5', label: '五、以 Kimi 为例', level: 1 },
  { href: '#sec-5-1', label: '5.1 观察的范围', level: 2 },
  { href: '#sec-5-2', label: '5.2 四个容易卡住的地方', level: 2 },
  { href: '#sec-5-3', label: '5.3 我想怎样改', level: 2 },
  { href: '#sec-5-4', label: '5.4 可以往后放的事', level: 2 },
] as const;

export const reportSections = tocItems.filter(item => item.level === 1);
export const reportChapterCount = reportSections.filter(item => item.href.startsWith('#chapter-')).length;
