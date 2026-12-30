# 颜色与纸面

## 主题开关

[主站配置](../../src/consts.ts) 决定是否渲染暮色切换。`false` 时只显示晨雾，`true` 时还需验证切换、持久化和两套图片。[工作台](../pages/sitegardener.md) 独立管理主题。

| 主站开关 | 当前值 |
| --- | --- |
| `ENABLE_DUSK_THEME` | `false` |

## 先选颜色承担的角色

设计变量（Design Token）是有用途的命名值。同一处朱红可能是当前章、引用竖线或焦点框。想改一个用途时先找组件，想让所有这些用途一起变化时再改 [global.css](../../src/styles/global.css) 的 `:root`。以下为 CSS 基准色，叠入纹理后取色器读到的像素会不同。

| 变量 | 晨雾 | 暮色 | 用在哪里 |
| --- | --- | --- | --- |
| `--paper` | `#fbfbf8` | `#192628` | 整页底纸、阅读底栏。`--bg` 引用它。 |
| `--sheet` | `#fdfdfb` | `#243436` | 检索弹窗、图片灯箱、表头等局部表面。`--card` 与 `--bg-elevated` 引用它。 |
| `--paper-shade` | `#f0f1ee` | `#203237` | 次层底色，别名 `--bg-subtle`。 |
| `--glass-bg` | `rgb(247 248 243 / 94%)` | `rgb(25 38 40 / 94%)` | 半透明底色，使用前核对组件是否引用。 |
| `--ink` | `#232622` | `#f2efdf` | 标题、主要文字，亦参与顶栏混色。 |
| `--mid` | `#353833` | `#e0dfd7` | 长文正文、导读等。`--ink-soft` 引用它。 |
| `--sub` | `#63665f` | `#bbb8ac` | 时间、辅助说明、次要操作。`--ink-subtle` 引用它。 |
| `--lake` | `#355a5c` | `#b8d4cf` | 正文链接、返回与查看更多。别名 `--accent-cool`。 |
| `--accent` | `#a43d2a` | `#ffab8b` | 当前项、引用边线、进度、焦点框、选区背景以及多处悬停。 |
| `--accent-hover` | `#882c1d` | `#ffc9b7` | 预留悬停色，实际悬停看组件。 |
| `--accent-soft` | `rgb(164 61 42 / 10%)` | `rgb(255 173 150 / 14%)` | 研报标记与逸扉对照表的浅色底。 |
| `--on-accent` | `#fff` | `#14232d` | 强调底色上的文字色。 |
| `--rule` | `rgb(54 61 54 / 20%)` | `#455556` | 栏目或区块分隔。 |
| `--rule-soft` | `rgb(35 38 34 / 12%)` | `rgb(211 221 223 / 15%)` | 普通行弱分隔。 |
| `--sheet-line` | `rgb(29 50 53 / 24%)` | `rgb(208 217 214 / 25%)` | 表面边界。 |
| `--sheet-shadow` | `rgb(29 50 53 / 12%)` | `#0f1f2159` | 投影，`--shadow-card` 为 `0 4px 14px` 加阴影色。 |
| `--water` | `#527d8a` | `#9bb9c8` | 文章结尾的水纹。 |
| `--reflection` | `#e79e64` | `#efb98e` | 水中反光。 |
| `--mark` | `#b4c9cc` | `#49606b` | 通用强调底色别名和研报焦点。 |
| `--stroke` | `#4b7886` | `#a2c6d2` | 星图跨栏曲线、项目页按键描边。 |
| `--ember` | `#c35532` | `#ffb182` | 作品线稿、栏目图形与连载的点色。 |
| `--rim` | `#ea8964` | `#f1b18c` | 预留的暖色边缘。 |
| `--core` | `#ffdda2` | `#ffe5b9` | 预留的暖色高光。 |
| `--tape` | `rgb(180 201 204 / 48%)` | 继承 | 代码块装饰。暮色没有单独覆盖，沿用默认值。 |

表格覆盖主站两套主题里直接声明的十六进制色和 RGB 色。引用其他变量的别名、混色公式及组件局部颜色在使用处核对。仅暮色有的变量在晨雾列填「未声明」。暮色沿用默认值时填「继承」。

**维护建议**　先用字阶、留白和细线分组。阅读页的大面积背景保持安静，强调色留给当前状态和可行动的地方。想让一行字更清楚，先查它用了 `--mid`、`--sub` 还是局部混色。全局有圆角和阴影变量，并不意味着每个栏目都应画成浮起的卡片。当前检索弹窗用 10px 圆角，图片灯箱用 `--radius-md`（12px），文章列表依靠细线分行。

## 纸纹、图像和滤镜分别处理

| 层 | 当前做法 | 要调这里时连带检查 |
| --- | --- | --- |
| 普通内页 | [lake.css](../../src/styles/lake.css) 把 [水痕](../../public/ink/wash.webp) 放在 `.paper-wash` 首尾，正片叠底 `multiply`，上方不透明度 .78、下方 .64 | 短页上下纹理会相遇，长页中部留白。行迹单独减到 .52 / .44。 |
| 首页 | 湖景有独立的底色、晕染、图片和渐隐。页面纸纹的上半层从 `100svh` 开始 | 只动首屏看 [Cover.astro](../../src/components/home/Cover.astro)，只动首屏与文章的交界还要看 [lake.css](../../src/styles/lake.css)。 |
| 文章 | [横幅纸纹](../../public/ink/reading-paper.webp) 固定在视口，明度混合 `luminosity`，亮度 1.023、不透明度 .72。宽高比 ≤4∶5 时用[竖幅纸纹](../../public/ink/reading-paper-phone.webp)，亮度 1.006、不透明度 1 | 阅读栏宽度参与遮罩计算。调整 `--reader-width` 后看正文边缘、目录以及滚动时是否露出色带。 |
| 栏目题图 | [InkArt](../../src/components/InkArt.astro) 以 `contain` 放全图，叠加横纵蒙版。[PaperFilters](../../src/components/PaperFilters.astro) 的 `#hill-paper` 同时校正湖景与多幅题图，舟用 `#paper-balance` | 局部改大小看所在组件。改共用滤镜要复查所有用图页面的纸白、暗部、接缝。 |

**题图索引**　下表直接引用仓库原素材，便于认图。页面上的缩放、滤镜和渐隐由代码完成。装饰图不接收点击，打印和强制颜色模式隐藏 `InkArt`。普通纸纹只在屏幕且未启用强制颜色时绘制。

| <img src="../../public/ink/crossing.webp" alt="渡口题图原图" width="158"> | <img src="../../public/ink/workshop.webp" alt="有物题图原图" width="158"> | <img src="../../public/ink/reeds.webp" alt="芦苇题图原图" width="158"> | <img src="../../public/ink/boat.webp" alt="卷首小舟原图" width="158"> | <img src="../../public/ink/footsteps.webp" alt="行迹题图原图" width="158"> |
| --- | --- | --- | --- | --- |
| `crossing` 有象、分类、404 | `workshop` 有物 | `reeds` 编年、检索、文章目录 | `boat` 首页卷首 | `footsteps` 行迹侧栏 |

**若明确要恢复暮色**　先查 `src/consts.ts`、`BaseHead` 的初始读值及 `astro:before-swap`、`Header` 的按钮、`Cover` 的条件图片。仅在开发者工具里修改 `data-theme` 会遗漏构建时没渲染的元素。重新构建后检查首次进入、手动切换、刷新、跨页、禁用存储，以及湖景、题跋、题图、正文、代码块、作品封面和灯箱。SiteGardener 的主题独立。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
