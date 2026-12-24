/** 首页插画与有象卷首策展，题名、发布日期和栏目近作取自真实文章。 */
export const HOME = {
  desktopImage: '/home/dawn-desktop.webp?v=2',
  mobileImage: '/home/dawn-mobile.webp',
  coverDesktopImage: '/home/dawn-cover-desktop.webp?v=4',
  coverMobileImage: '/home/dawn-cover-mobile.webp?v=2',
  coverSceneDesktopImage: '/home/dawn-scene-desktop.webp?v=1',
  inscriptionImage: '/home/dawn-inscription.webp?v=1',
  nightDesktopImage: '/home/night-desktop.webp?v=2',
  nightMobileImage: '/home/night-mobile.webp?v=2',
  nightCoverSceneDesktopImage: '/home/night-scene-desktop.webp?v=2',
  nightInscriptionImage: '/home/night-inscription.webp?v=1',
  featured: 'dissolving-the-intelligence-filter',
} as const;

/** 首页导读。切换卷首时，未单独撰写的篇目沿用卡片导读。 */
export const FEATURED_LEADS: Record<string, readonly string[]> = {
  'dissolving-the-intelligence-filter': [
    '跑不过汽车，我从不介意。可要是 AI 比我聪明呢？',
    '小时候，「聪明」是句夸奖。后来，它关系到我能去哪里读书，靠什么谋生。久而久之，连我自己也把一门本事的身价当成了自己的身价。',
    '倘若有一天，连脑力劳动也不再稀缺，省下来的时间归谁？我们会更有余地选择怎样生活，还是得另找一场比赛，证明自己有用？',
  ],
};

export const REPORT_LEAD = [
  '把工作交给 AI 以后，人越少插手就越好吗？',
  '同样是打断 AI，有时是它忘了我刚提的要求，有时却是它找到了新证据，让我改了主意。省去前一次，省的是工夫。省去后一次呢？',
  '从对话、共编到后台委派，这份研报比较了六种交互方式。哪些操作只为弥补模型的不足，哪些值得留下，让人随时接手，也让同事有据可循？',
] as const;
