# 字体与尺度

## 字体角色

[global.css](../../src/styles/global.css) 中的字体栈是按先后尝试的字体名单。同一行的中文、拉丁字母、数字可能由不同字体显示。浏览器 Computed 里的 `font-family` 只说明候选名单。要确定某个字实际用了什么字体，在开发者工具的 Rendered Fonts 查看选中文字的来源，同时查 Network 中的字体请求。

| 角色 | 当前变量与选择顺序 | 实例与调整范围 |
| --- | --- | --- |
| 毛笔题字 | `--brush`，Huhuang Brush → Kaiti SC、STKaiti、KaiTi → 衬线回退 | 「惚恍」、三项主导航、首页栏目名、内页刊头。右上书法是图片。 |
| 阅读与编辑排印 | `--font-editorial`，西文 Huhuang Serif Latin，中文优先 Songti SC、STSong、Noto Serif CJK SC，随后 Huhuang Editorial 等 | 文章标题、正文、引用、卷首导读、作品说明。改变字体顺序会影响折行和整页高度。 |
| 工具与提示 | `--font-sans`，PingFang SC、Hiragino Sans GB、Microsoft YaHei、Huhuang Sans Latin 等。`--tool-font` 组合为 .875rem / 1.65 | 日期、分钟数、目录、辅助入口。注意某些日期单独用了编辑字体与等宽数字。 |
| 等宽代码 | `--font-mono`，Cascadia Mono、JetBrains Mono、SFMono-Regular 等 | 行内代码、预格式文本。中文长串和长路径要单测。 |
| 脉络手写字 | [notebook.css](../../src/styles/notebook.css) 的 `--note-hand` 和 [notebook-fonts.css](../../src/styles/notebook-fonts.css) | 文章脉络使用 Huhuang MapHand 等。调整图中文字要复查连线定位。 |
| 通用回退 | `--font-display`、`--font-hand`、`--font-text` 等 | 通用定义可能被组件覆盖。留声文字封面用 `--font-display`，不要据此推断站标也用它。 |

**字体维护**　[字体声明](../../src/styles/lake-fonts.css) 与 [WOFF2 资源](../../src/assets/fonts/) 随项目保存，`BaseHead` 预载 [Brush.woff2](../../src/assets/fonts/Brush.woff2)。新增罕用汉字、题名或中英混排后，看笔画、粗细、缺字、英文斜体和换行。`articles/`、`quotes/` 有缓存和审计检查，是否真的用于该元素仍需看加载链。

[prepare-fonts.py](../../scripts/prepare-fonts.py) 会读取构建结果和文章，重写字体、生成 CSS，并清理过期的逐篇资源。一般改字号、行高、字距无需重做字库。确实需要刷新并获准改动这些文件时，先构建，再按[项目字体说明](../../README.md)核对输入与命令，查看产物差异，重新构建并复验。

## 读懂数值

| 写法 | 意义 | 在本网站怎么算 |
| --- | --- | --- |
| `px` | CSS 像素，描述布局尺寸 | 1px 分隔线。手机截图的物理像素数可能是 CSS 宽度的几倍。 |
| `rem` | 相对根字号 | 根字号为 16px 时，1.125rem = 18px。本站 `html` 用 100%，允许浏览器默认字号变化。 |
| `em` | 间距等通常相对本元素字号。用于字号时相对父级 | 18px 字的 1.08em 段后距约为 19.44px。 |
| 无单位行高 | 当前字号的倍数 | 18 × 1.98 = 35.64px，这个值包含字本身占用的高度。 |
| `vw`、`svh`、`dvh` | 视口宽度百分比、小视口高度百分比、动态视口高度百分比 | 首屏用 100svh 减少地址栏伸缩引起的画面跳动。弹层用 dvh 适应可见高度。 |
| `cqw`、`fr` | 查询容器宽度的百分比、网格剩余空间的份额 | 行迹和星图按容器计算，三脉网格用三份 1fr。 |
| `clamp(下限, 理想值, 上限)` | 随窗口变化，同时有上下限 | 当窗口宽 1440 时，`clamp(32px, 6.15vw, 134px)` 为 88.56px。 |

文章的字号、字距、标题和引文详见[文章阅读](../pages/reading.md)。主导航用字见[顶栏与页脚](../components/navigation.md)，内页大字见[刊头](../components/headings.md)。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
