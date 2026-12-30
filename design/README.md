# 惚恍设计与维护手册

**想说清怎么改**　从[术语对照](reference/glossary.md)查名字，或直接用[修改示例](reference/requests.md)。比如「手机看长文容易串行，字号正好，只想把行与行拉开一点」。

**准备改网站**　先确定下表中的目标，再读那一页。只在涉及共用组件、基础变量或特例时沿链接展开。按[验收清单](maintenance/checklist.md)选对应行。规则变化时执行[同步与退役流程](maintenance/workflow.md)，同一条规则只在所属文档定义一次。

## 画面索引

| 从画面或任务找 | 先读 | 牵涉共用部分时再查 |
| --- | --- | --- |
| 发文、改题、摘要、撤稿、换推荐 | [内容发布与关联更新](maintenance/publishing.md) | [首页选文](pages/home.md#选文与显示名) · [文章索引](pages/writing.md) |
| 首页山水、书法、首屏入口 | [湖景与题跋](pages/home.md#首页湖景) · [六秒入场](pages/home.md#六秒入场) | [顶栏、页脚](components/navigation.md) · [纸纹与山水校色](foundations/colors.md#纸纹图像和滤镜分别处理) |
| 首页卷首、小舟、三脉近作、作品 | [首页内容区](pages/home.md#首页内容区) | [文章行与作品卡片](components/cards.md) |
| 有象、三脉、编年、标签、分页 | [文章索引](pages/writing.md) | [内页刊头](components/headings.md) · [紧凑卷首](components/cards.md#文章行与紧凑卷首) |
| 长文题名、段落、引用、署名 | [文章阅读](pages/reading.md) | [字体与尺度](foundations/typography.md) · [版心与断点](foundations/layout.md) |
| 目录、底栏、抽屉、书签 | [目录与接读](pages/reading.md#目录与接读) | [弹窗与焦点](components/overlays.md) |
| 单篇脉络、跨栏目连线 | [脉络与星图](pages/graph.md) | [手写字体](foundations/typography.md) |
| 有物、项目展示、LearnBranch 在线体验 | [作品详情与截图衬底](pages/projects.md#产品说明页) · [在线体验](pages/projects.md#在线体验) | [卡片变体](components/cards.md#作品卡片) · [图片灯箱](components/overlays.md#大图与嵌套弹层) |
| 行迹信件、侧栏名片、邮件 | [行迹](pages/about.md) | [首页联系](pages/home.md#首页内容区) |
| 留声、专辑、封面、手记 | [留声](pages/music.md) | [字体与尺度](foundations/typography.md) |
| 站内检索、弹窗、图片放大 | [搜索与灯箱](components/overlays.md) | [动效与键盘操作](foundations/motion.md) |
| 研报图表、筛选、打印 | [企业 AI 研报](pages/report.md) | 研报自有目录和 SVG 灯箱 |
| SiteGardener 编辑与对话 | [工作台](pages/sitegardener.md) | 独立主题和滚动逻辑 |
| 错误页、旧地址 | [404 与跳转](maintenance/checklist.md#错误页) | [公共导航](components/navigation.md) |

### 共用规则

- **设计基础**　[颜色、主题与纸面](foundations/colors.md) · [短页水痕](foundations/colors.md#纸纹图像和滤镜分别处理) · [字体与单位](foundations/typography.md) · [布局与响应式](foundations/layout.md) · [动效与反馈](foundations/motion.md)
- **公共组件**　[导航](components/navigation.md) · [刊头](components/headings.md) · [文章行与作品卡片](components/cards.md) · [搜索、弹窗与灯箱](components/overlays.md)
- **维护入口**　[项目指令](../AGENTS.md) · [维护顺序与规则复核](maintenance/workflow.md) · [验收与命令](maintenance/checklist.md) · [内容更新](../WEBSITE-UPDATES.md)

### 先把两个容易说混的地方分开

- **首页的「首屏」和「卷首」**。首屏是打开网站就看到的湖景。卷首是向下滚过湖景，进入「有象」后看到的第一篇重点文章。「把卷首往上移」可能指移动书法、抬高下面的箭头，或缩小「有象」和文章之间的空隙。用画面上的字指认最省事。
- **同一名称，不同去向**。顶栏「有象」去 `/posts/`，首屏「读有象」去 `/#thoughts`。顶栏「有物」去 `/projects/`，首屏「观有物」去 `/#works`。修改时说清是入口本身、跳转目的地，还是跳转后停靠的位置。

## 设计取舍

以下是从现有页面归纳的建议。新做一个区块时，可先用它们判断什么值得保留。

| 设计意图 | 站内依据 | 新增内容时怎样延续 |
| --- | --- | --- |
| 首页先让人看画，再引导阅读 | 湖景把大面积留白给云、水和题跋。顶栏和下缘两个入口都轻，主内容在下一屏 | 新的推荐先考虑放在有象或有物内容区。若要放到画上，先确认会不会压住人物、题字或关键留白。 |
| 从找文章到读文章，逐步减少装饰 | 刊头有毛笔题字和场景，文章行用细线，长文只在边缘保留纸纹和少量强调 | 长文里的新功能优先放在目录、篇首元信息或篇尾。保留连续阅读的行宽和节奏。 |
| 让文字的职责决定字形 | 毛笔字标识站点和栏目，宋体承担长读，工具文字用无衬线。题跋另用图像 | 新增阅读时长沿用元信息层级，新增栏目沿用刊头。不要为一个新入口另起一套字体。 |
| 同一内容在不同地方有不同分量 | 首页卷首配小舟，有象卷首压缩成一行区块。首页作品图先行，有物页先给名称与简介 | 先决定新内容是重点引读、可扫读的一行，还是独立详情，再选对应组件。保留共享数据和局部差别。 |
| 操作可辨认，内容可直达 | 湖色链接、朱红当前项、可聚焦的真实链接，配合上标、下划线或文字反馈 | 新状态同时考虑鼠标、键盘和触屏。若颜色已很淡，优先确保读者找得到入口。 |

**读数说明**　现行值以对应模块和当前源码核对。建议、试调值、带日期的实测样本分别标明用途。初版对照本地 `f0366da`（2026-12-30）。历史样本仅用于说明当时的测量条件，当前效果以对应页面的实际渲染为准。
