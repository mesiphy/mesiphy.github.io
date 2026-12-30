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
    '物质与脑力稀缺了几千年，我们造出机器，原是为了不必那么辛苦。如今稀缺松动了一角，人类究竟是从什么时候起，连不必辛苦，也成了一件令人不安的事？',
    '过去几千年，物质与脑力都长期稀缺。我们造出种种机器，原是为了走出这种匮乏，让人不必那么辛苦地活着。',
    '如今，连许多费脑筋的事也能交给机器做了。稀缺松动了一角，我们却反倒担心起来：倘若真的没有那么多事非人不可，我们还有什么用？',
  ],
};
