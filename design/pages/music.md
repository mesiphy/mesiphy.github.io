# 留声

[留声首页](../../src/pages/music/index.astro)、[单曲](../../src/pages/music/%5Bslug%5D.astro)、[专辑](../../src/pages/music/albums/%5Bslug%5D.astro) 共用 [music.css](../../src/styles/music.css)。当前生产数据在首页呈现单曲版。目录规模会改变布局，判断问题时先确认当前是单曲、多曲、筛选后还是专辑内列表。

| 状态 | 画面与控制处 | 改动后看什么 |
| --- | --- | --- |
| 仅一首 | [TrackList](../../src/components/music/TrackList.astro) 的 `.track.single`，封面列 `minmax(215px, 32%)`，列间距 8%。≤620px 纵排，封面最大 180px | 无需检索或筛选，歌曲简介、感想和外部入口仍可读 |
| 多首 | [TrackCard](../../src/components/music/TrackCard.astro) 组成自动填充网格，每列至少 180px，间距 22px。≤40rem 为两列、间距 14px | 搜索曲名、作者、专辑，叠加可区分曲目的标签。筛剩一首时仍为网格。脚本关闭时保留单曲链接 |
| 封面 | [MusicCover](../../src/components/music/MusicCover.astro) 为正方形。单曲未指定则取专辑，两者都无或加载失败显示「惚恍」文字 | 当前 `/music/dusk-notes.webp` 单独触发径向渐隐。换文件名后留意边缘变化 |
| 手记 | `.music-page .prose` 上限 680px，1.125rem / 1.98，段后 1em，≤620px 为 1.0625rem | 即使外观和文章很像，阅读页 CSS 也不负责手记。改通用 `.prose` 则要两边复核 |
| 播放区域 | [MusicPlayer](../../src/components/music/MusicPlayer.astro) 仅在单曲 `embed` 为真时渲染站内试听和播放器。未启用时单曲页只有收听外链。专辑页预置的播放器默认隐藏 | 检查提示、关闭与返回焦点。排版更改不需要启用试听 |

`src/assets/backgrounds/music-scene.png` 是保留素材，当前留声页面未引用。若要改现有留声页底色，先看共享纸面、`body[data-section="music"]` 以及 `.music-page` 的实际样式。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
