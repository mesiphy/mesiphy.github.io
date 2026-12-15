/** 首页插画与有象卷首策展，题名、发布日期、章节和栏目近作取自真实文章。 */
export const HOME = {
  desktopImage: '/home/dawn-desktop.webp?v=2',
  mobileImage: '/home/dawn-mobile.webp',
  featured: 'dissolving-the-intelligence-filter',
} as const;

/** 双篇卷首页上的短导读。切换卷首时，未单独撰写的篇目沿用卡片导读。 */
export const FEATURED_LEADS: Record<string, readonly string[]> = {
  'dissolving-the-intelligence-filter': [
    '我们花了几千年的时间，想尽办法让人不必那么辛苦地活着。',
    '如今，AI 连许多费脑筋的事也能替我们做了。倘若有一天，真的没有那么多事情需要我们去做了，我们还有什么用？',
  ],
};
