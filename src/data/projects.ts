interface ProjectView {
  scene?: 'canvas' | 'branch' | 'notes' | 'update';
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
  repository?: string;
}

const branchCover = '/projects/learnbranch/dsh-cover.webp';
const canvasAlt = 'LearnBranch 知识画布上有七个节点，围绕「心算为什么怕打断」展开。紫色虚线旁标着「纸上也要留住下一步」';

export const learnBranch: ProjectSummary = {
  slug: 'learnbranch',
  href: '/projects/learnbranch/',
  name: 'LearnBranch',
  tagline: '从同一句回答分头追问，在画布上连起相关的想法，对照原话写笔记。',
  platform: 'DeepSeek Harness 插件',
  status: '桌面端与 Web',
  coverLight: branchCover,
  coverDark: branchCover,
  coverAlt: canvasAlt,
  previewLabel: '看四个场景',
  previewNote: 'DSH 桌面端截图 · 演示数据',
  views: [
    {
      scene: 'canvas',
      label: '知识画布',
      src: '/projects/learnbranch/dsh-canvas.webp',
      alt: canvasAlt,
      caption: '实线记录追问的来路。紫色虚线连起不同分支，旁边可以写下关联的理由。',
    },
    {
      scene: 'branch',
      label: '分支追问',
      src: '/projects/learnbranch/dsh-branch.webp',
      alt: '选中「只写 270 够吗」后，右栏打开这条分支的对话，输入框里正在追问写代码时的例子',
      caption: '从心算问到读书，再问到写代码。点开一张卡片，就能在右侧接着聊，也可以从这里另开分支。',
    },
    {
      scene: 'notes',
      label: '知识笔记',
      src: '/projects/learnbranch/dsh-notes.webp',
      alt: '左侧选择学习节点，中间选中一段原始回答，右侧笔记记下没有算完的式子 270 + 27 × 4',
      caption: '在原始对话里选中一句，点「引用选区」。右边留给自己的理解，写好再确认入库。',
    },
    {
      scene: 'update',
      label: '增量更新',
      src: '/projects/learnbranch/dsh-update.webp',
      alt: '只看入库后新增的一轮对话，右侧两条提炼建议中只勾选了读书的例子，下方保留原稿',
      caption: '笔记入库以后又聊了一轮。只看新增的问答，勾选值得补上的那段，原稿还在下面。',
    },
  ],
  action: { label: '在线体验', href: '/projects/learnbranch/prototype/' },
  repository: 'https://github.com/mesiphy/branchlearning-dsh',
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
