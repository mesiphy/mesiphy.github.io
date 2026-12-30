# 版心与响应式

## 同一页有几种宽度

[主站基础样式](../../src/styles/global.css) 和 [BaseLayout](../../src/layouts/BaseLayout.astro) 管外框，文章网格见 [reading.css](../../src/styles/reading.css)。

| 作用范围 | 源码值 | 调整含义 |
| --- | --- | --- |
| `--gutter` | `clamp(32px, 6.15vw, 134px)` | 页面安全边距，影响部分绝对定位。 |
| 手机页边距 | `(max-width: 620px)` | 在此条件下切换 `--gutter`，窄屏顶栏另用 5vw。 |
| 手机 `--gutter` | `5.65vw` | 留意在断点两侧内容宽度的变化。 |
| `--shell` | `1100px` | 通用版心取上限与可用空间减两倍页边距的较小值，居中。首页首屏铺满，后续 `.pages` 与页脚单独应用同类公式。 |
| `--measure` | `42em` | `fullWidth` 取消这层直属内容限宽，普通内页仍有 `.shell`。 |
| `--reader-width` | `1050px` | 带目录的[阅读网格](../pages/reading.md)上限，同时影响阅读纸纹遮罩。 |
| 阅读双栏 | `minmax(0, 680px) minmax(215px, 1fr)` | 正文最大宽度在左，目录最小宽度在右。 |
| 阅读栏距 | `clamp(35px, 6vw, 95px)` | 只调正文和目录之间的空白时先查 `gap`。 |
| 阅读单栏 | `665px` | 窄屏有目录时的栏宽上限。 |
| 无目录正文 | `680px` | 无侧栏时单独限宽。 |
| 留声、研报 | [留声](../pages/music.md)页面上限 980px、手记 680px。[研报](../pages/report.md)双栏时主栏最多 735px | 各自有样式入口。 |

**算例。为什么页边距明明是 88.56px，内容却离左边 170px？**　在 1440 宽，扣掉两边 88.56px 还剩 1262.88px。版心最多 1100px，居中后实际左右各 170px。此时减小 `--gutter` 可能只移动顶栏和题跋，正文宽度不会变。若只想让首页作品更宽，先确认要扩的是整个 `.pages`、作品区本身，还是画框里的截图。

## 断点按对象查

以下宽度指 CSS 视口宽度，标出「容器」的行除外。`max-width` 包含边界值。维护时测边界本身和刚越过边界的状态。

| 条件 | 会发生什么 | 主要控制处 |
| --- | --- | --- |
| 宽高比 ≤4∶5 | 普通纸纹转向，阅读纸纹换图，另查[首页取景](../pages/home.md) | [lake.css](../../src/styles/lake.css) |
| 纸面容器 `wash` 的高度 | [短页水痕](colors.md#纸纹图像和滤镜分别处理)随整页内容高度切换渐隐，检索前后可能不同 | [lake.css](../../src/styles/lake.css) |
| 宽高比 >4∶5 且 ≤6∶5，或 ≥2∶1 | 近方形重新取景，超宽屏收住湖景并渐隐 | [Cover.astro](../../src/components/home/Cover.astro) |
| 高 ≤550px | 题跋改用矮屏尺寸和上距，入口距底 2%。沉浸顶栏的短屏规则还要求宽高比 ≥6∶5 | [Cover.astro](../../src/components/home/Cover.astro)、[Header.astro](../../src/components/Header.astro) |
| 宽 ≤1070px | 目录内距和刊头收紧 | [reading.css](../../src/styles/reading.css)、[TableOfContents.astro](../../src/components/TableOfContents.astro)、[PageHeading.astro](../../src/components/PageHeading.astro) |
| 宽 ≤900px | 产品详情的介绍与截图改为上下排列 | [ProjectShowcase.astro](../../src/components/ProjectShowcase.astro) |
| 宽 ≤800px | 三脉和作品改为纵排、站标隐藏英文署名、行迹改叠放 | 各自组件，文章的断点见[阅读页](../pages/reading.md#排印与切换条件) |
| 宽 ≤700px | 页脚重排，编年与标签侧栏折到顶部 | [Footer.astro](../../src/components/Footer.astro)、[archive.astro](../../src/pages/archive.astro)、[TagIndex.astro](../../src/components/TagIndex.astro) |
| 宽 ≤620px | 多处手机字阶与间距生效，首页栏目副句收起 | [global.css](../../src/styles/global.css) 及各页局部样式 |
| 宽 ≤360px | 站标、主导航和工具区继续收缩 | [Header.astro](../../src/components/Header.astro)，另看分类和作品的最窄规则 |
| 列表容器 ≤38.75rem | 普通文章行分成两排。默认根字号下约为 620px | [PostList.astro](../../src/components/PostList.astro) 创建 `posts` 容器，[PostCard.astro](../../src/components/PostCard.astro) 查询它 |
| 研报 ≤65rem、留声网格 ≤40rem | 研报侧目录转为浮动入口、留声多曲网格变两列 | 各自页面或组件，沿用各自单位 |

**常见误判**　在同一台电脑上，标签侧栏挤占了列表空间，标签里的文章行可能已换成两排，而「有象」仍为一排。要调整这件事，先量 `.list` 的内容宽度。首页选哪张湖景图则要同时量窗口宽和高。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
