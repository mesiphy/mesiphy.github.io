export interface ProjectSummary {
  slug: 'learnbranch' | 'effipanel';
  href: string;
  name: string;
  subtitle: string;
  tagline: string;
  meta: string;
  highlights: readonly string[];
  coverLight: string;
  coverDark: string;
  coverAlt: string;
  cta: string;
}

export const PROJECTS: readonly ProjectSummary[] = [
  {
    slug: 'learnbranch',
    href: '/projects/learnbranch/',
    name: 'LearnBranch',
    subtitle: 'AI 认知树工具',
    tagline: '把线性、聊完即忘的 AI 对话，重构为可分支、可审核、可沉淀的个人学习树。',
    meta: '2026 · 桌面应用 · 产品定义与 AI 协作编排',
    highlights: ['仅继承祖先链上下文', 'AI 草稿经人工审核再入库', '附可交互 HTML 原型'],
    coverLight: '/projects/learnbranch/workspace.png',
    coverDark: '/projects/learnbranch/workspace.png',
    coverAlt: 'LearnBranch 桌面应用三栏工作区与右侧学习图谱',
    cta: '进入案例',
  },
  {
    slug: 'effipanel',
    href: '/projects/effipanel/',
    name: '逸扉面板 · EffiPanel',
    subtitle: 'Windows 桌面效率中枢',
    tagline: '一个快捷键呼出键位启动、统一检索、剪贴加工、截图标注与演算草稿，收束高频桌面心流。',
    meta: '2026 · Tauri 2 + Rust · 优化版预览',
    highlights: ['Alt+Space 瞬时呼出', '剪贴历史与文本即时加工', '冻结截图与屏幕贴图'],
    coverLight: '/projects/effipanel/home-light.jpg',
    coverDark: '/projects/effipanel/home-dark.jpg',
    coverAlt: '逸扉面板键位网格与快捷操作界面',
    cta: '了解产品',
  },
] as const;
