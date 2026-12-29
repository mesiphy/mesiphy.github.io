/** 首页插画与有象卷首策展，题名、发布日期和栏目近作取自真实文章。 */
export const HOME = {
  desktopImage: '/ink/hills.webp',
  mobileImage: '/ink/hills-phone.webp',
  inscriptionImage: '/home/dawn-inscription.webp?v=1',
  nightMobileImage: '/home/night-mobile.webp?v=2',
  nightCoverSceneDesktopImage: '/home/night-scene-desktop.webp?v=2',
  nightInscriptionImage: '/home/night-inscription.webp?v=2',
  featured: 'dissolving-the-intelligence-filter',
  recommended: 'the-self-in-the-echo',
} as const;

/** 首页导读。切换卷首时，未单独撰写的篇目沿用卡片导读。 */
export const FEATURED_LEADS: Record<string, readonly string[]> = {
  'dissolving-the-intelligence-filter': [
    '跑不过汽车，我从不介意。可要是 AI 比我聪明呢？',
    '小时候，「聪明」是句夸奖。后来，它关系到我能去哪里读书，靠什么谋生。久而久之，连我自己也把一门本事的身价当成了自己的身价。',
    '倘若有一天，连脑力劳动也不再稀缺，省下来的时间归谁？我们会更有余地选择怎样生活，还是得另找一场比赛，证明自己有用？',
  ],
};
