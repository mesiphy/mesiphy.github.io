interface ProjectView {
  label: string;
  src: string;
  alt: string;
  caption: string;
}

export interface ProjectSummary {
  slug: 'learnbranch' | 'effipanel';
  href: string;
  name: string;
  tagline: string;
  platform: string;
  status: string;
  coverLight: string;
  coverDark: string;
  coverAlt: string;
  previewLabel: string;
  previewNote: string;
  views: readonly ProjectView[];
  action: { label: string; href: string };
}

const workspace = '/projects/learnbranch/workspace.jpg';
const workspaceAlt = 'LearnBranch 的三栏工作区，左侧会话管理，中间阅读审核，右侧分支图谱';

export const learnBranch: ProjectSummary = {
  slug: 'learnbranch',
  href: '/projects/learnbranch/',
  name: 'LearnBranch',
  tagline: '从同一个问题分头追问，读完再决定哪些回答值得存进笔记。',
  platform: 'Windows 11 x64',
  status: '0.1 开发版',
  coverLight: workspace,
  coverDark: workspace,
  coverAlt: workspaceAlt,
  previewLabel: '看三步操作',
  previewNote: '浏览器原型使用演示数据',
  views: [
    {
      label: '工作区',
      src: workspace,
      alt: workspaceAlt,
      caption: '先读中间的回答。左边可以切换会话，右边保留这个问题引出的各条分支。',
    },
    {
      label: '追问',
      src: '/projects/learnbranch/create-branch.jpg',
      alt: '从当前节点创建分支的短标题与完整问题输入框',
      caption: '从当前节点分出一个问题。短标题留给图谱，完整问题写在下面。',
    },
    {
      label: '审核',
      src: '/projects/learnbranch/markdown-review.jpg',
      alt: 'LearnBranch 节点的 Markdown 编辑与预览界面',
      caption: '审核 AI 起草的内容，修改后预览 Markdown，再决定是否同步到 Obsidian。',
    },
  ],
  action: { label: '体验网页原型', href: '/projects/learnbranch/prototype/' },
};

export const effiPanel: ProjectSummary = {
  slug: 'effipanel',
  href: '/projects/effipanel/',
  name: '逸扉面板',
  tagline: '唤出面板，找回刚才复制的文字，处理好再贴回原处。',
  platform: 'Windows',
  status: '预览版，暂无下载',
  coverLight: '/projects/effipanel/home-light.jpg',
  coverDark: '/projects/effipanel/home-dark.jpg',
  coverAlt: '逸扉面板首页的键位网格、最近使用、收藏和快捷操作',
  previewLabel: '看四个场景',
  previewNote: '优化版预览 · 演示数据 · 暂无正式下载',
  views: [
    {
      label: '检索',
      src: '/projects/effipanel/search.jpg',
      alt: '统一搜索的应用、收藏、剪贴文本与内置操作结果列表',
      caption: '在 Windows 按 Alt + Space 唤起面板。记得位置就按键，记得名字就搜索。',
    },
    {
      label: '剪贴',
      src: '/projects/effipanel/clipboard.jpg',
      alt: '剪贴历史列表与条目旁展开的文本变换菜单',
      caption: '找到刚才复制的文字，去掉多余空格，或者直接把 JSON 整理好再粘贴。',
    },
    {
      label: '截图',
      src: '/projects/effipanel/screenshot-annotation.jpg',
      alt: '冻结的演示周会纪要上用红色矩形和箭头标注了下一步工作',
      caption: '冻结当前画面，框选范围，再用箭头和序号标出需要说明的地方。',
    },
    {
      label: '草稿',
      src: '/projects/effipanel/draft.jpg',
      alt: '独立的草稿格分别显示算式与结果、站会时间和唤起快捷键',
      caption: '把临时的句子、算式分格放好。输入 6 * 7，直接取走结果 42。',
    },
  ],
  action: { label: '查看产品说明', href: '/projects/effipanel/' },
};

export const PROJECTS: readonly ProjectSummary[] = [learnBranch, effiPanel];
