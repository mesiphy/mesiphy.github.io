# 首页

[湖景与题跋](#首页湖景) · [下滑后的内容](#首页内容区) · [导航](../components/navigation.md) · [作品卡片](../components/cards.md#作品卡片)

## 首页湖景

入口为 [首页](../../src/pages/index.astro) 的 `cover` 插槽。画面在 [Cover](../../src/components/home/Cover.astro)，资源路径在 [HOME](../../src/home.config.ts)，站标与导航另在 [Header](../../src/components/Header.astro)。

| 横幅底图 | 竖幅底图 | 独立题跋 |
| --- | --- | --- |
| <img src="../../public/ink/hills.webp" alt="晨雾横幅湖景，左侧山岸，右侧留白" width="395"> | <img src="../../public/ink/hills-phone.webp" alt="晨雾竖幅湖景" width="108"> | <img src="../../public/home/dawn-inscription.webp" alt="道之为物，惟恍惟惚的书法题跋" width="100"> |
| `HOME.desktopImage` | `HOME.mobileImage` | `HOME.inscriptionImage` |

**定格画面**　上沿是站标、主导航和搜索，右上书法压在留白处。山岸、人物、远处日出在同一张底图里。底部居中是两个入口，中间为小红点。页面另有供屏幕阅读器使用的 `h1#hero-title`，内容来自 `SITE_MOTTO`。只改这段文本不会改变书法笔画。

### 六秒入场

直接打开或刷新晨雾首页时，各层在原位由淡入浓，播放一次后定格。太阳先单独显现，倒影留到水面出现。题字显完后，空岸停留约 0.2 秒，最后才看见静坐的人。

| 阶段 | 开始（毫秒） | 结束（毫秒） | 同时显现 |
| --- | --- | --- | --- |
| 太阳 | 0 | 600 | 半轮朝日 |
| 远山 | 600 | 1500 | 两侧山脊和薄云 |
| 近山 | 1500 | 2700 | 峭壁和浓云 |
| 水面 | 2700 | 3516 | 倒影、岸石和芦苇 |
| 题字 | 3516 | 4646.4 | 题跋、顶栏、底部入口 |
| 人物 | 4848 | 6000 | 岸边的人 |

[BaseLayout](../../src/layouts/BaseLayout.astro) 在首次绘制前判断是否播放。[入场脚本](../../src/lib/cover-motion.ts) 的 `dawnTiming` 管时间，`dawnMasks` 按横竖两幅底图的原始坐标分层。临时图层复用 `currentSrc`，遮罩跟随底图的取景点。`.backdrop-mist` 在各层合成后统一应用 `#hill-paper`。更换底图或调整画中元素时，连同日轮、山脊、水线和人物的遮罩一起复核。

滚动、按键、聚焦、点按画面或切换横竖底图时立即定格。站内返回、直达锚点、减少动态效果、强制颜色和关闭脚本时直接显示原画。图片解码失败或初始化超时也会恢复静态显示。

### 构图规则

`.scene` 先设 `100vh` 再用 `100svh`，溢出裁切。背景 `.backdrop img` 用 `object-fit: cover`。题跋是独立绝对定位的图，保持原比例。横竖资源选择看 `<picture>` 的媒体条件，取景和叠字位置则由 CSS 控制。

横幅是默认构图。竖幅同时换图和调整题跋，近方形仍用横图。超宽屏右侧渐隐，矮屏规则最后叠加。宽高比按视口宽除以高计算，`max` 包含界限。

| 构图 | 媒体条件 | 晨雾取景点 | 题跋右距 | 题跋上距 | 题跋高度 |
| --- | --- | --- | --- | --- | --- |
| 一般横幅 | 默认 | `18% 72%` | `var(--gutter)` | `max(112px, 14svh)` | `clamp(160px, 27svh, 345px)` |
| 竖幅 | `(max-aspect-ratio: 4/5)` | `21% 70%` | `8vw` | `max(100px, 12.5svh)` | `clamp(145px, min(22svh, 40vw), 205px)` |
| 近方形 | `(aspect-ratio > 4/5) and (max-aspect-ratio: 6/5)` | `21% 58%` | `4vw` | `16svh` | `21svh` |
| 超宽屏 | `(min-aspect-ratio: 2/1)` | 背景层宽 `200svh` | 沿用 | 沿用 | 沿用 |
| 矮屏 | `(max-height: 550px)` | 调整上下渐隐，入口距底 2%。同时命中超宽屏时保留右侧渐隐 | 沿用 | `max(87px, 21svh)` | `clamp(105px, 28svh, 143px)` |

**初版实测样本**　2026-12-30（`f0366da`）在 1440×900 下，题跋上距 126px、右距 88.56px、高 243px。390×844 下，分别是 105.5px、31.2px、156px。800×1000 仍取竖图，801×1000 已取横图且进入近方形规则。这里测的是图片盒子，透明像素会让肉眼看到的笔画边界与盒子边界不同。

**怎样移动一处而不牵动别处**

- 右上字要更靠左，增大 `right`。只要下移，增大 `top`。保留原 `max()` 或 `clamp()` 的变化关系，再加偏移量。变动后看顶栏、右侧边距、山头和下方日出。
- 想多露出左岸时，先看 `currentSrc` 和被裁的方向，再试 `object-position`。只挪太阳、人物或山峰中的一个，现有单张底图无法把它们分开移动，需另行处理图像素材。
- 换晨雾图前检查 [BaseHead](../../src/components/BaseHead.astro) 的默认分享图也引用 `HOME.desktopImage`。同步核对图像固有宽高、替代文字、题跋内容和两种画幅。仓库中同名历史素材不一定被页面选中。
- 底部 `.choices` 默认离底 4.8%，≤620px 为 4%。两入口间距由 `.choices-inner` 的 `gap` 控制，默认 26px，小屏 19px。向下滚动超过 64px 加 `.is-hidden`，键盘焦点仍在里面时保持可见。改完应能分别跳到「有象」「有物」，再返回页首。

## 首页内容区

页面顺序为湖景 → `#thoughts` 有象 → `#works` 有物 → `#outro` 关于与联系 → 页脚。区块、标题、右侧「全部」入口和留白在 [index.astro](../../src/pages/index.astro)。这个顺序及两个首屏入口有自动检查。

| 部位 | 桌面基准 | 收窄后的变化 |
| --- | --- | --- |
| 有象、有物区块 | 上内距分别为 65px、100px，栏目行下方有 14px 内距和 1px 分隔线 | ≤800 有物改 64px。≤620 有象改 42px，栏目行下内距 9px |
| 栏目名与原典副句 | 栏目名毛笔字 3rem、字距 .14em，副句 1.0625rem，两者间距 24px | ≤620 栏目名 2.375rem，副句隐藏 |
| 卷首 | 正文介绍宽 `min(51%, 530px)`，标题 2.625rem、行高 1.4，导读 1.125rem、行高 1.9，小舟定位在右侧 | ≤620 标题 2rem，导读 1.0625rem，小舟回到内容流中，排在操作下方 |
| 推荐行 | 最小高 84px，栏目新作、题名和日期同列。箭头在悬停、键盘聚焦或按下时出现 | ≤620 题名单独占下一行 |
| 三脉近作 | 3 个等宽栏，间隔用细竖线和内距，时间与时长贴近各栏底部 | ≤800 变一列，用横线分隔，栏内上下各留 25px |
| 收尾 | `#outro` 居中，上下内距 115px、76px | ≤620 改为 72px、48px，联系入口可换行 |

### 选文与显示名

发布文章或更换策展时，按[内容发布规范](../maintenance/publishing.md)核对变化前后的推荐、栏目补位与外部索引。[选文函数](../../src/lib/featured.ts)同时供首页和 [llms.txt](../../src/pages/llms.txt.ts) 使用，专题研报在格物和独立研报区保留入口。

[ReadingPicks](../../src/components/ReadingPicks.astro) 负责卷首、推荐和三脉近作。[Featured](../../src/components/home/Featured.astro) 同时服务首页和 `/posts/` 第一页。改选文之前先分清哪一层提供文字。

| 需求 | 改动入口 | 还会影响 |
| --- | --- | --- |
| 换卷首文章 | `HOME.featured` 填文章 ID，[withFeaturedFirst](../../src/lib/featured.ts) 负责置前 | 首页与有象第一页。指定文章缺失时会回退，检查控制台警告和真实选文。 |
| 只改卷首导读 | `FEATURED_LEADS[文章ID][0]`，未提供则取 `cardLead` 或 `description` 的首行 | 首页和有象紧凑卷首共用。数组后面的段落不会自动全部展示。 |
| 换推荐行 | `HOME.recommended`，从卷首以外的文章里找 | 推荐行常显原题、栏目和日期。链接的 `title` 悬停提示取 `cardLead`，缺省取摘要。触屏没有常驻导语。 |
| 改格物、论世、观心下某篇的短标题 | 文章 `cardTitle`，缺省取 `title`。导读取 `cardLead`，缺省取 `description` | 文章脉络和星图也读取短题。普通文章行和文章 H1 仍用原题。 |
| 调整三脉的栏目名、副题、说明 | `CATEGORIES` 与 [ColumnMark](../../src/components/home/ColumnMark.astro) 分别管定义和图形 | 涉及分类、列表与图谱。改二字正名还会影响内容校验，不能作为纯排版微调。 |

每栏取排除卷首、推荐之后的最新文章。没有候选时显示栏目说明。首页推荐应能直接进入所选文章，且不再出现在同页三脉近作。更换卷首后看[初读与接读](../components/cards.md#文章行与紧凑卷首)两种状态。作品区复用[有物组件](../components/cards.md#作品卡片)，每件作品在首页突出一个动作。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
