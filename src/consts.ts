export const SITE_TITLE = '惚恍';
export const SITE_MOTTO = '道之为物，惟恍惟惚。惚兮恍兮，其中有象；恍兮惚兮，其中有物。';
export const SITE_DESCRIPTION =
  'mesiphy 的个人站点。积日累思，于混沌深处，涌现秩序，映照道迹。';
export const SITE_AUTHOR = 'mesiphy';
export const PUBLIC_EMAIL = 'mesiphy2127@gmail.com';
export const SITE_URL = 'https://tzujan.me';

/** 主站暂时只显示晨雾。恢复暮色及主题切换时改为 true。 */
export const ENABLE_DUSK_THEME = false;

/** 每页文章数 */
export const PAGE_SIZE = 8;

/**
 * 有象三脉：每篇文章只有一个主栏目，跨栏交叉母题由标签表达，连载归属由 series 表达。
 * name 为唯一二字正名（用于 frontmatter 与微观角标），subtitle 用于导航分流副注，
 * tone / tint 全局锁定各脉色彩，避免首页、列表与正文串色。
 * 新增分类需要同时在这里登记，content.config.ts 的 schema 会据此校验。
 */
export const CATEGORIES = [
  {
    name: '格物',
    slug: 'gewu',
    href: '/gewu/',
    seal: '格',
    subtitle: '技术与系统',
    glossLead: '穷理尽器',
    glossBody: '究技术演化与系统之律。',
    tone: 'water',
    tint: 'rgb(116 199 242 / 0.44)',
    description: '以技术史与系统视角为镜，探查器用演进、工程实践、数理直觉与 AI 时代的生产组织重塑。',
  },
  {
    name: '论世',
    slug: 'lunshi',
    href: '/lunshi/',
    seal: '世',
    subtitle: '思想与秩序',
    glossLead: '知人论世',
    glossBody: '辨群己伦理与制度之界。',
    tone: 'leaf',
    tint: 'rgb(139 217 107 / 0.44)',
    description: '研读思想典籍，在演化论辨析、异化批判与制度审视中追问人的尊严与自由边界。',
  },
  {
    name: '观心',
    slug: 'guanxin',
    href: '/guanxin/',
    seal: '心',
    subtitle: '心性与认知',
    glossLead: '明镜止观',
    glossBody: '察情绪秉性与安顿之道。',
    tone: 'sun',
    tint: 'rgb(255 216 77 / 0.54)',
    description: '连接道禅经典体悟、认知控制论与强化学习视角，在日常境遇流转中观照并重塑自心。',
  },
] as const;

export type CategoryName = (typeof CATEGORIES)[number]['name'];
export type CategorySlug = (typeof CATEGORIES)[number]['slug'];

export const CATEGORY_NAMES = CATEGORIES.map((c) => c.name) as [CategoryName, ...CategoryName[]];

export function categoryBySlug(slug: string) {
  return CATEGORIES.find((c) => c.slug === slug);
}

export function categoryByName(name: string) {
  return CATEGORIES.find((c) => c.name === name);
}

export const NAV_LINKS = [
  { href: '/posts/', label: '有象', title: '文章与思考' },
  { href: '/projects/', label: '有物', title: '作品与造物' },
  { href: '/about/', label: '行迹', title: '关于与联系' },
] as const;

export const CONTENT_NAV_LINKS = [
  { href: '/posts/', label: '全部文章' },
  { href: '/archive/', label: '编年' },
  { href: '/tags/', label: '标签' },
  { href: '/graph/', label: '星图' },
] as const;

export const FOOTER_LINKS = [
  { href: '/music/', label: '留声' },
  { href: '/graph/', label: '星图' },
  { href: '/rss.xml', label: 'RSS' },
  { href: 'https://github.com/mesiphy', label: 'GitHub', external: true },
] as const;

/**
 * 思想星图：每个栏目可放一张外部手绘图，在 /graph/ 展示；缺省使用构建期生成的静态 SVG 星图。
 *
 * 换图流程就是覆盖 src/assets/graph/knowledge-graph-<分类slug>.* 这个文件，
 * 不用改代码：扩展名不限（png / jpg / webp / avif / svg 都认），尺寸和
 * 「更新于」日期都在构建时从文件本身读出来。当前三脉对应：
 *   knowledge-graph-gewu.png
 *   knowledge-graph-lunshi.png
 *   knowledge-graph-guanxin.png
 * 文件名由上面 CATEGORIES 的 slug 推导，新增分类会自动多出一个位子。
 */
export const GRAPH = {
  /** 图片目录与文件名前缀，实际文件是 `${dir}${prefix}-${分类slug}.${扩展名}` */
  dir: 'src/assets/graph/',
  prefix: 'knowledge-graph',
  title: '思想星图',
  href: '/graph/',
  description: '每颗星都是一篇文章，循着三脉与共同母题，可以从一个念头读到另一个。',
} as const;

/** 手绘星图的 alt。图本身传达不了内容，只能交代它是什么、怎么读。 */
export function graphAlt(categoryName: string): string {
  return `「${categoryName}」栏目的思想脉络图。该栏目的文章组成图谱，每篇文章是一个节点，主题相近的文章之间以枝干相连。`;
}
