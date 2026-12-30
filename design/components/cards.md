# 文章行与作品卡片

## 文章行与紧凑卷首

[Featured](../../src/components/home/Featured.astro) 共用导读和书签。设置 `compact` 会切换版式。

**两种卷首**　首页用 H3，含小舟和「展卷读全文」。有象的 `compact` 版用 H2，不画舟，操作为「阅读全文」，导读与接读记录共用。紧凑版在 ≤800px 且已有书签时允许上下排，≤620px 进一步收紧。若只嫌有象的第一篇占空间，定位 `Featured.astro` 中的 `.post-row`，别缩小首页 H3。

**普通文章行**　[PostList](../../src/components/PostList.astro) 管空状态、列表容器、分页。[PostCard](../../src/components/PostCard.astro) 的宽行是 `57px / 自适应题名 / 100px / 23px`，列距 15px，最小高 64px，题名 1.1875rem、字重 600。窄容器最小高 78px，题名 1.0625rem，分类和日期在上、标题和箭头在下。整行由标题链接的伪元素扩展热区，分类和「接着读」保留独立点击层。悬停或行内聚焦时箭头向右 4px。改行距后分别点标题、栏目、接读，检查长标题换行和末页只有一行的情况。

## 作品卡片

[WorkCards](../../src/components/WorkCards.astro) 从 [projects.ts](../../src/data/projects.ts) 取项目名、说明、平台、状态、封面、场景、外部动作。首页按默认参数调用，[有物列表](../../src/pages/projects/index.astro) 传入 `heading="h2"`，同时触发 `.catalog` 样式。改标题语义层级前检查它是否也切换了布局。

| 观察点 | 首页 `/#works` | 有物 `/projects/` |
| --- | --- | --- |
| 视觉顺序 | 截图在前，名称 H3、简介在后。截图靠 `order: -1` 提前 | 名称 H2、简介在前，再看截图 |
| 桌面网格 | 两列，上内距 40px | 两列，上内距 22px |
| 桌面列距 | `6%` | `5%` |
| 桌面画框宽高比 | `1.83` | `1.95` |
| 晨雾画框衬底 | `--rule` 与透明色混合，保留 26% | 与[详情截图](../pages/projects.md#产品说明页)共用 `--project-frame-bg` |
| 画框内距 | 10px，≤620px 缩到 6px | 0，≤800px 宽高比为 1.8 |
| 简介 | 1rem / 1.95 | 行高 1.62 |
| ≤800px | 单列，间距 40px | 单列，间距 40px |
| ≤620px | 间距 52px | 间距 33px |

**先分清画框和框里的图。** 目前 LearnBranch 用 `.branch .product img` 居中完整容纳，宽高比不同会有空边。逸扉面板使用 `.panel-shot` 背景居中靠上铺满，可能截掉下部。想让逸扉的底部快捷操作也露出来，先看该项目取景和画框比例。不要把两个项目统一改成一种裁法。

**再分清点哪里。** 标题与封面进入详情。「看四个场景」在脚本可用时打开该作品预览，默认选第一项，切换场景同步图片、替代文字、说明与按下状态。再点图进入大图灯箱。第一次 Esc 应回到预览，第二次才回列表。脚本不可用时预览入口仍有详情页地址。LearnBranch 卡片右侧的「在线体验」打开画布，预览弹窗中的同名入口直达所选场景，详见[在线体验](../pages/projects.md#在线体验)。逸扉面板仍进入站内产品说明。

[首页](../pages/home.md) · [文章索引](../pages/writing.md) · [作品详情](../pages/projects.md) · [灯箱](overlays.md)

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
