# 惚恍

mesiphy 的个人站点。首页第一屏是完整的湖畔初阳，可继续下滑浏览文章、作品与联系入口。画面中的「读有象」「观有物」分别滚动到首页对应分区。主导航为「有象」「有物」「行迹」，页脚提供编年、标签、星图、留声、订阅与 GitHub 入口。[访问惚恍](https://tzujan.me/)

本站使用 Astro 静态构建，文章和音乐感想以 Markdown 保存。主站 `tzujan.me` 使用 Cloudflare Workers Static Assets，GitHub Pages 保留为备份入口。

页面调整从[设计手册](design/README.md)按需查阅。Agent 先读[项目指令](AGENTS.md)，设计变更按[同步流程](design/maintenance/workflow.md)维护。

## 本地开发

```bash
npm install     # 首次
npm run dev     # http://localhost:4321
npm run build   # 构建 + 生成搜索索引到 dist/
npm run preview # 预览 dist/ 的构建产物
npm run check   # TypeScript / Astro 类型检查
npm test        # 包含设计一致性、文章目录、阅读时间、搜索、星图、草稿过滤与音乐目录的回归测试
npm run check:design  # 单独核对设计手册、源码参数与链接
npm run design:impact # 从工作区改动反查应复核的设计文档
npm run content:impact # 对照文章变更和首页选文，列出受影响的入口
npm run check:content # 构建后单独核对卡片文案、摘要、RSS 与 llms.txt
npm run check:site # 含内容核对，另查站内链接、索引、章节与草稿隔离
```

在首页或内页按 `⌘K` / `Ctrl+K`，或点击顶栏放大镜，可打开站内检索。输入关键词后才加载 Pagefind，可搜索项目、文章和音乐感想。中文按连续词句匹配，多个关键词用空格隔开，例如「中庸 朱熹」。有章节命中时，可沿摘录下的链接跳至对应章节。按 Esc 或点击遮罩即可返回阅读。独立入口 `/search/` 随当前浏览器历史记录保留关键词和已展开的结果数，后退可继续查阅。

`npm run dev` 显示检索预览提示。要试查「LearnBranch」或「情绪」，先运行 `npm run build` 生成索引，再运行 `npm run preview`。

## 日常更新速查

往固定位置放文件，然后提交；音乐和文章沿用同一套 Git 发布流程。

| 要做什么 | 放哪 | 命名 |
| --- | --- | --- |
| 加一篇文章 | `content/posts/` | `小写英文-连字符.md`，文件名即 URL |
| 加一张专辑 | `content/albums/` | `小写英文-连字符.md`，文件名即专辑标识 |
| 加一首歌或修改感想 | `content/music/` | `小写英文-连字符.md`，正文就是感想 |
| 换首页背景 | `public/ink/` 与 `public/home/` | 在 `src/home.config.ts` 设置日景、夜景与题跋，裁切由 `Cover.astro` 控制 |
| 更新首页和有物页的作品卡 | `src/data/projects.ts` | 编辑 `PROJECTS` 的摘要、封面和详情页地址 |
| 更新行迹与联系方式 | `src/pages/about.astro` 与 `src/consts.ts` | 编辑自述与简介，或在 `consts.ts` 修改 `PUBLIC_EMAIL` |
| 换内页题图 | `public/ink/` | 有象、有物、行迹分别使用 `crossing`、`workshop`、`footsteps`，夜景文件名加 `night-` 前缀 |
| 换某栏目的脉络图 | `src/assets/graph/` | `knowledge-graph-<栏目slug>.png` |
| 加图片、附件 | `public/` | 原样拷到站点根目录，正文里写 `/图片名.png` |

```bash
git add -A && git commit -m "post: 新文章标题" && git push
```

push 到 `main` 之后 GitHub Actions 自动构建部署；接入 Cloudflare Git 集成后，Cloudflare 也会独立构建并发布同一份源码。发布前在本地依次运行 `npm run check`、`npm test`、`npm run build`。

## 目录结构

```
.sitegardener/          SiteGardener 透明契约真源（GOAL.md / SOUL.md / LESSONS.md / GUARDRAILS.json / HEARTBEAT.md）
content/posts/          文章源文件（纯 Markdown，刻意放在 src/ 外，方便整体迁移）
content/albums/         专辑元数据和介绍
content/music/          单曲元数据和感想
public/                 直接拷贝到站点根目录的静态资源（robots.txt、正文里引用的图片等）
src/
  assets/backgrounds/   旧版留声背景插画存档
  assets/graph/         思想星图手绘图（走 Astro 资源管线，会被自动压缩）
  data/projects.ts      首页与有物共用的项目摘要、场景与双主题封面
  consts.ts             站点标题、分类登记表、导航、每页条数、脉络图配置
  content.config.ts     frontmatter 的 schema 校验
  home.config.ts        首页湖畔插画路径及有象卷首文章 ID
  lib/posts.ts          文章读取、排序、分组与日期格式化
  lib/featured.ts       首页与有象共用的卷首排序
  lib/reading.ts        章节短题、正文可见字数与阅读时间
  lib/bookmarks.ts      当前标签页内按文章保存的章节书签
  lib/search.ts         搜索弹层和独立检索页共用的查询逻辑
  lib/graph.ts          构建期星图布局及外部脉络图检测
  components/           Header / Footer / PostCard / KnowledgeGraph / TableOfContents 等
  layouts/              BaseLayout（通用外壳）、PostLayout（阅读进度与目录）、ProjectLayout（项目案例）
  pages/                路由。文件路径即 URL
  styles/global.css     设计系统：色板、字体栈、排版、代码块
scripts/build-search.mjs 从构建后的公开正文生成中文 Pagefind 索引
.github/workflows/      GitHub Actions 自动部署
wrangler.jsonc          Cloudflare Workers 静态托管配置
```

`public/` 和 `src/assets/` 的区别：`public/` 原样拷贝、路径可预测，适合正文里 `![](/foo.png)` 引用的图；`src/assets/` 中通过 Astro 图片 API 使用的资源会被压缩、转 WebP。脉络图通过图片组件生成 srcset 和宽高。水墨题图已压缩成 WebP，直接从 `public/ink/` 加载。

## 栏目、导航与双主题

| 入口 | 内容与维护位置 |
| --- | --- |
| 首页 `/` | 第一屏保留完整湖景和题跋。「读有象」定位到 `/#thoughts`，「观有物」定位到 `/#works`，页尾联系区为 `/#outro`。这三个地址均位于首页。顶栏导航和分区标题旁的「全部」链接打开独立页面。 |
| 有象 `/posts/` | 第一页先展示卷首，接着按日期倒序列出近作。编年、标签、星图在栏目栏右侧，文章脉络入口在列表下方。栏目链接通往格物 · 技术与系统（`/gewu/`）、论世 · 思想与秩序（`/lunshi/`）和观心 · 心性与认知（`/guanxin/`）。各栏目按日期倒序展示，文章详情提供阅读进度、目录及同栏目上下篇。 |
| 有物 `/projects/` | 卡片来自 `src/data/projects.ts`，标题和截图进入案例，图下的主操作打开场景预览。案例页使用 `src/components/ProjectShowcase.astro` 切换界面。LearnBranch 与逸扉面板的案例正文在 `src/pages/projects/`。 |
| 行迹 `/about/` | 站主自述、站内足迹统计与联系方式。修改自述请编辑 `src/pages/about.astro`，修改公开邮箱请编辑 `src/consts.ts` 中的 `PUBLIC_EMAIL`。 |
| 留声 `/music/` | 歌曲卡片、曲目搜索、标签筛选与专辑入口。专辑在 `/music/albums/<id>/`，单曲与感想在 `/music/<id>/`。 |
| 星图 `/graph/` | 按三脉与共享母题标签浏览文章。星图的维护方式见下文。 |
| SiteGardener `/sitegardener/` | 个人站持续维护工作台，支持站点 PA 对话、Patch-First 局部修订、独立 AI 痕迹检测、跨篇对照、写时黄金回归与 Draft PR 预演/提交。 |
| `/llms.txt` | 构建期生成的 Agentic Web 纯文本站点索引（`src/pages/llms.txt.ts`），仅收录已公开文章、专题研报与作品入口，自动过滤草稿。 |

主导航与页脚链接在 `src/consts.ts`。有象入口打开文章列表，编年、标签与星图也可从页脚进入，`/gewu/#projects` 保留通往有物的入口。

晨雾与暮色的启用状态由 `src/consts.ts` 中的 `ENABLE_DUSK_THEME` 控制。切换入口、配色、普通页面水痕与长文固定纸纹见[颜色与纸面](design/foundations/colors.md)。

首页《雨歇》的文件路径在 `src/home.config.ts`，横竖幅切换和题跋位置见[首页构图](design/pages/home.md#构图规则)。内页标题和题图尺寸见[内页刊头](design/components/headings.md)。

### 卷首与书签

- 在 `src/home.config.ts` 中用 `featured` 选定卷首，用 `recommended` 选定卷首下方的推荐文章。两篇都应已发布，且不能重复。卷首失效时取最新一篇，并在构建时给出提示。首页的三脉近作各取一篇，略过卷首和推荐文章。有象在分页前把卷首移到首位，占用一个文章名额。各栏目、标签与编年保留原来的时间顺序。
- 首页与有象共用 `FEATURED_LEADS` 中卷首文章的第一段导语，缺省取文章的 `cardLead` 或 `description`。三脉近作可在文章开头设置 `cardTitle` 与 `cardLead`。推荐行显示原文的栏目、题名和日期，悬停时显示 `cardLead` 或 `description`。格物页可直达完整研报，研报不计入文章总数和 RSS。
- 目录基于真实二级标题生成。过长的章名可在 `src/lib/reading.ts` 里按文章 ID 和完整标题指定简写。阅读时间取自渲染后的正文，按每分钟约 400 个汉字或 200 个英文词估算。
- 有目录的文章会在当前标签页的 `sessionStorage` 中分别记录章节。中途离开后，可从有象、栏目、标签列表或文章篇首「接着读」。打开篇名仍从头读，章节直链优先。读完自动清除，也可在篇首手动清除。首页和有象的卷首都显示接读章节及清除入口。过期锚点不显示，禁用存储不影响目录。
- 项目平台、状态、截图和场景放在 `src/data/projects.ts`，首页和有物页共用 `WorkCards.astro`。修改公开邮箱请编辑 `src/consts.ts` 中的 `PUBLIC_EMAIL`。

### 文章脉络与阅读目录

- 桌面端目录随正文滚动，显示当前章节和阅读进度。手机上可在篇首打开目录，向下阅读时入口固定在屏幕下方。关闭 JavaScript 仍可通过原生锚点跳转。
- 在 [有象](https://tzujan.me/posts/) 点击「文章脉络」，或直接访问 [关系图](https://tzujan.me/posts/#map)。桌面点左侧篇名，手机展开「选择文章」。点选标题后，可读原文，也可沿线打开关联文章。关闭 JavaScript 时，图中的篇名仍可直接打开原文。
- 关系数据由已发布文章生成。连载按 `seriesOrder` 排序，其余关系来自共同标签。同一篇文章只列一次，先归入同一连载，再按当前文章的标签顺序选择第一个交集。完整题名、分类与原文保持不变。原「思想星图」仍可从图下方进入。
- 文章脉络的手写字由 `src/styles/notebook-fonts.css` 加载。字形来源、回退顺序和刷新方法见[字体与尺度](design/foundations/typography.md)。

### 字体与发布检查

站名与栏目题字使用本地字库，由 `src/styles/lake-fonts.css` 加载。文章标题、正文与引文优先使用系统宋体，字体顺序在 `src/styles/global.css` 的 `--font-editorial` 中设置。字形来源见[演示字体](https://github.com/maoken-fonts/slidefont)、[霞鹜文楷](https://github.com/lxgw/LxgwWenKai) 及项目的 [字体许可文件](public/fonts/OFL.txt)。正式构建使用已提交的 WOFF2，不要求安装 Python。

增加文章或改题后可照常发布。要更新站点字库时，先运行 `npm ci` 和 `npm run build`，再运行 `uv run --with 'fonttools[woff]==4.69.1' scripts/prepare-fonts.py`。复查 `src/assets/fonts/` 的改动和未覆盖的字，重新构建并检查。CI 执行 `npm run check:site` 核对域名、订阅、站内链接、水墨题图、卷首与分页、真实章节、连载和草稿隔离，开发机也可在构建后单独运行。

旧入口通过 Astro 生成带 canonical 和 noindex 的静态跳转页，兼容 GitHub Pages 和 Cloudflare：

| 旧地址 | 新地址 |
| --- | --- |
| `/writing/` | `/posts/` |
| `/knowledge/` | `/lunshi/` |
| `/huhuang/` | `/guanxin/` |
| `/ai/` | `/gewu/` |
| `/categories/knowledge/` | `/lunshi/` |
| `/categories/tech/` | `/posts/` |
| `/categories/ai-product/` | `/gewu/` |
| `/categories/huxi-huangxi/` | `/guanxin/` |
| `/posts/enterprise-ai-interaction-report/` | `/reports/enterprise-ai-interaction/` |

文章地址仍为 `/posts/<id>/`。归档、标签、搜索、脉络与 RSS 地址不变；旧入口不加入站点地图。

## 发布音乐与编辑感想

可以复制 `content/albums/example-album.md` 和 `content/music/example-track-one.md`；这些模板都是草稿，仅 `npm run dev` 可见，生产构建不会生成它们的页面。复制后使用新的小写英文文件名，替换占位 ID、正文和作者，再设置 `draft: false`。专辑也必须设为非草稿。

专辑示例（`content/albums/my-album.md`）：

```markdown
---
title: 我的专辑
date: 2026-09-22
description: 一句话介绍这张专辑。
cover: /music/my-album.webp
draft: true
---

专辑的创作背景或收录说明。
```

单曲示例（`content/music/my-song.md`）：

```markdown
---
title: 我的曲目
artist: 作者署名
album: my-album
trackNumber: 1
date: 2026-09-22
tags: [钢琴, 氛围]
neteaseId: '替换为真实歌曲ID'
embed: false
noteType: 创作感想
description: 显示在单曲详情、专辑曲目列表和搜索结果中的感想摘要。
draft: true
---

在这里写完整感想，支持标题、段落、图片和引用。
```

- `date` 为本站收录日期；知道发行日期时填写可选的 `released: YYYY-MM-DD`。按发行日期排序，未填写时用收录日期；页面会明确区分“发行于”和“收录于”。未知发行日期不要猜测。
- `album` 必须是已存在的专辑文件名，不带 `.md`。`trackNumber` 是本站专辑内的展示顺序，正整数且同专辑不能重复。站内选录不等于平台完整专辑。
- `neteaseId` 必须用引号包围，填写链接 `song?id=` 后的数字。专辑可另外填写自己的可选 `neteaseId`，生成平台专辑入口。
- `noteType` 可填“创作感想”或“听后感”，默认前者。提供的《寂寞烟火（0.8x）》保留网易云署名“泡泡”，文字为听后感初稿，不冒称本站作者的原创作品。
- `cover` 可省略；单曲默认使用专辑封面。支持站内根路径与 HTTPS 图片地址，加载失败显示文字封面。推荐把自己的封面放到 `public/music/`。
- 留声只有一首歌时展示单曲封面、简介与感想入口。多首时自动使用卡片网格，宽屏排列多列，手机为两列。搜索支持曲名、作者、专辑，并可与风格标签组合筛选。卡片使用普通链接，关闭 JavaScript 后仍可打开单曲介绍；搜索与筛选仅在 JavaScript 可用时显示。
- `updated: YYYY-MM-DD` 用于显著修订后的日期；摘要要同步修改 `description`。
- `embed` 默认 `false`，此时只显示网易云收听入口；确认目标歌曲可嵌入后再开启。首页卡片直接打开单曲介绍，不加载播放器；专辑页只在点击“试听”时加载一个共享播放器，单曲详情在启用 `embed` 时提供播放器。`auto=0` 不自动播放，切歌或关闭会销毁旧播放器，跳转页面会停止播放。
- 平台播放器受歌曲状态、网络和浏览器限制；网页无法可靠读取跨域 iframe 内部的播放结果，因此始终保留网易云链接。不会抓取音频，也不会绕过平台限制。
- 首次收录的《寂寞烟火（0.8x）》在当前浏览器验证中未呈现网易云播放器，因此暂设 `embed: false`。在自己的浏览器确认该歌曲支持官方外链后，可改为 `true`；站内试听组件已实现。
- 全文搜索收录已发布的歌曲信息与感想。草稿曲目、草稿专辑及其全部曲目从生产路由与搜索中排除；RSS 继续只订阅原有文章。

发布前依次运行 `npm run check`、`npm test`、`npm run build`，再用 `npm run preview` 检查搜索和播放器。感想更新同样通过提交、构建发布，不需要数据库或登录后台。

## 写一篇新文章

新增文章、改题、转草稿和更换首页推荐都先读[内容发布规范](design/maintenance/publishing.md)。普通文章列表显示题名等信息，站内搜索按关键词给出命中的正文摘录。它们不会固定展示 `description`。

在 `content/posts/` 下新建 `.md` 文件。**文件名就是 URL**，所以用小写英文加连字符，不要用中文或空格。

```markdown
---
title: 文章标题
date: 2026-08-04
description: 用一两句话交代文章的场景和核心问题。
category: 格物
series: 专题名称（可选）
tags: [系统与反馈, 人机与组织]
draft: false
---

正文从这里开始。
```

frontmatter 字段说明：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `title` | 是 | 文章标题 |
| `date` | 是 | 发布日期，`YYYY-MM-DD` |
| `description` | 是 | 页面与分享摘要、结构化数据、RSS、`llms.txt`，也是未单写导读时的回退文字 |
| `cardTitle` | 否 | 三脉近作、文章脉络和星图使用的短题。首页推荐和文章页仍用原题 |
| `cardLead` | 否 | 首页推荐的悬停提示、三脉近作导读。未配置卷首专用导语时，卷首优先取其首行 |
| `category` | 是 | 必须是 `格物` / `论世` / `观心` 之一，写错构建会直接失败 |
| `series` | 否 | 连载或专题名（如 `工业革命启示录`），与跨栏母题标签分离 |
| `tags` | 否 | 跨栏母题标签数组，用于串联相关文章并绘制思想星图虚线，默认空 |
| `draft` | 否 | `true` 时只在 `npm run dev` 可见，不会发布到线上 |
| `updated` | 否 | 显著修订后填写，会在文章页显示"修订于" |

每篇文章只有一个主栏目，按核心问题域归入三脉：技术史、系统工程、数理机制与 AI 范式归 `格物`；典籍思想批判、伦理底线与社会秩序归 `论世`；道禅修养、情绪模型与认知重塑归 `观心`。标签用于串联跨栏交叉母题。

栏目登记在 `src/consts.ts` 的 `CATEGORIES`。其中 `name` 为二字正名（用于 frontmatter 校验、卡片角标与尾签），`subtitle` 为分流副注，`slug` 与 `href` 决定栏目地址。

`draft: true` 的正文不进入正式站点、RSS 和搜索索引。公开 Git 仓库中的源文件仍然可见，草稿标记不能保护隐私。旧稿《情绪模型》在开发预览可从原地址阅读，正式站的原地址跳转到《秉性如何形成》。如恢复公开，需同时移除 `astro.config.mjs` 中该地址的跳转。

正文里引用图片：把图放进 `public/`，然后写 `![说明](/图片名.png)`，路径以 `/` 开头。

### 文本图表

《把电压表拿开以后》在正文中用独占一行的 `<!--voltage-divider-->` 标记六伏分压示意图的位置。`PostLayout.astro` 在构建时插入 `VoltageDivider.astro`。这张图用原生复选框和 CSS 切换四种接法，不请求外部服务。正文里的四行表格供对照、打印和直接阅读 Markdown 使用。

站点会把带语言标记的图表代码块渲染成 SVG，并在图下保留可折叠、可复制的源码。例如：

````markdown
```plantuml 用户登录时序图
@startuml
User -> App: 登录
App --> User: 登录成功
@enduml
```
````

常用标记包括 `plantuml` / `puml` / `uml`、`mermaid`、`graphviz` / `dot`、`d2`、`vega` / `vega-lite`、`wavedrom` 等。语言标记后的文字会成为图注和图片替代文本。旧文章里标成 `text`、但内容以 `@startuml` 等 PlantUML 指令开头的代码块也会兼容渲染。

图表由 [Kroki](https://kroki.io/) 统一生成，默认服务地址是 `https://kroki.io`。如果希望图表源码不发送给公共服务，可以部署自己的 Kroki，并在构建时设置 `KROKI_BASE_URL`。

## 更新思想星图

三个栏目都没有外部图片时，`/graph/` 会在构建期根据文章生成宽窄两版星图。宽屏上格物居左，论世和观心居右，手机上三组星座纵向排列。默认只显示各栏目内按时间串起文章的实线。发布文章或调整分类、日期、标签后，重新构建便会更新星图。

- 在电脑上，悬停或用 Tab 聚焦文章可查看跨栏虚线和共同母题。点击星点或按空格键固定，按 Esc 取消。点击篇名或按回车键阅读原文。
- 在触屏上，轻点星点或篇名固定关联，再点同一篇或「读原文」进入文章。
- 图上方的「显示全部关联」可展开所有跨栏虚线。文章索引保留完整题名，点击行尾箭头可查看全部关联文章和共同母题。

如需展示手绘脉络图，将图片放在 `src/assets/graph/`，按栏目命名。

| 文件名示例 | 对应栏目 |
| --- | --- |
| `knowledge-graph-gewu.png` | 格物 · 技术与系统 |
| `knowledge-graph-lunshi.png` | 论世 · 思想与秩序 |
| `knowledge-graph-guanxin.png` | 观心 · 心性与认知 |

构建时只要检测到手绘图，页面就优先展示已有图片。支持 PNG、JPG、JPEG、WebP、AVIF、SVG，取图优先级见 `src/lib/graph.ts`。建议位图宽度至少 1600px，Astro 会生成多档尺寸。图注的更新日期取自文件修改时间。

## 部署

### GitHub Pages 备份入口

拉取请求只验证构建与站内链接。push 到 `main` 就会触发 `.github/workflows/deploy.yml`，跑 `npm ci` → `npm run check` → `npm test` → `npm run build` → `npm run check:site`，然后发布到 GitHub Pages。仓库设置里 Pages 的 Source 需要选 **GitHub Actions**（不是 Deploy from a branch）。

`npm run check` 在部署流程里是一道闸：frontmatter 写错分类名、漏必填字段会在这里失败，而不是等到线上页面变成空白。所以部署失败先看 Actions 日志的这一步。

站点是用户站（仓库名 `mesiphy.github.io`），部署在域名根路径，所以 `astro.config.mjs` 里不需要配 `base`。如果将来改成项目仓库（比如 `/blog/`），必须同时设置 `base`，否则全站资源会 404。

### Cloudflare Workers 主站

使用 Workers Static Assets 直接托管 `dist/`，保持 Astro 纯静态输出，不需要 `@astrojs/cloudflare` 适配器、服务端入口或数据库。`wrangler.jsonc` 指定资源目录及 `404-page` 路由策略：不存在的地址返回现有 `404.html` 和 HTTP 404。

首次接入：

1. 登录 Cloudflare，进入 **Workers & Pages → Create application → Import a repository**。
2. 连接 GitHub，选择 `mesiphy/mesiphy.github.io`，按下表配置后保存并部署。
3. 首次部署成功后，在 Worker 的域名设置中确认并记录实际的 `workers.dev` 地址。

| 配置项 | 值 |
| --- | --- |
| Worker 名称 | `mesiphy-blog`，必须与 `wrangler.jsonc` 一致 |
| 生产分支 | `main` |
| 根目录 | 仓库根目录，留空或填 `.` |
| 构建变量 | `NODE_VERSION=24` |
| 构建变量 | `SKIP_DEPENDENCY_INSTALL=1` |
| 构建命令 | `npm ci && npm run check && npm run build` |
| 部署命令 | `npx wrangler deploy` |
| 非生产分支部署命令 | `npx wrangler versions upload`，用于预览 |

根目录不是本地外层的 `my-websites`，也不需要再填写 `mesiphy.github.io`。`SKIP_DEPENDENCY_INSTALL` 关闭自动安装，由构建命令中的 `npm ci` 严格按锁文件安装依赖。Wrangler 已作为开发依赖纳入锁文件。使用 Workers Builds 的默认部署凭据即可，无需在仓库中保存 API token。

**构建必须运行 `npm run build`**，不能只运行 `astro build`，否则会遗漏 `dist/pagefind/` 搜索索引。构建脚本调用 Pagefind 的 Node 接口，只给索引副本的文字加上中文字界，网页和 Markdown 均不改动。勿用默认 CLI 覆盖索引，以免浏览器与构建端分词不一致。部署地址形如 `https://mesiphy-blog.<账户子域名>.workers.dev`，具体子域名以 Cloudflare 控制台为准。

接入后，每次更新 `main`，GitHub Actions 和 Cloudflare 各自构建并发布；非生产分支的预览部署不替换生产版本。若构建失败，查看对应平台的构建日志，修复后重试；如需回退 Cloudflare，使用控制台的部署回滚功能选择已验证的版本。

#### 本地验证

在仓库根目录使用 Node.js 24，依次运行（前一步成功后再继续）：

```bash
npm ci
npm run check
npm test
npm run build
npx wrangler deploy --dry-run
npx wrangler dev --ip 127.0.0.1 --port 8787
```

`--dry-run` 只检查部署配置，不发布网站；`wrangler dev` 在本地模拟 Workers 静态托管。打开 `http://127.0.0.1:8787/` 检查：

- 首页首屏完整，下滑可见有象、有物和联系区。点击两个引导按钮及刷新分区链接时，路径保持为首页且目标可见。
- 文章详情、分类、中文标签、项目页可访问，直接刷新正常。
- 顶栏放大镜、`⌘K` / `Ctrl+K` 及独立页 `/search/` 均能检索，结果可跳转到对应内容。
- 字体与图片正常加载。核对文章与留声页的文字对比度。仅在启用暮色后检查主题切换和跨页保持。
- 不存在的路径显示自定义 404 页面，并返回 HTTP 404。
- `/rss.xml`、`/sitemap-index.xml` 和 `/robots.txt` 可访问。

上线后在实际 `workers.dev` 地址重复上述检查，并核对两平台部署的 `main` 提交编号。

#### 主站地址约定

Cloudflare 自定义域名 `https://tzujan.me` 是主站，GitHub Pages（`https://mesiphy.github.io`）保留为备份入口（不创建 `public/CNAME`）。canonical、Open Graph URL、RSS、sitemap、robots.txt 中的站点地图及项目结构化数据统一指向 `https://tzujan.me`，站内导航和搜索结果使用现有站内路径。不要为备用入口改写 `site` 或自动使用预览域名作为 canonical。

部分文章图表通过浏览器请求 `kroki.io` 加载，增加 Cloudflare 部署不会消除这项外部依赖。使用自托管 Kroki 时，在两个平台的构建环境中配置相同的 `KROKI_BASE_URL`。

参考：[Astro 部署指南](https://docs.astro.build/en/guides/deploy/cloudflare/)、[Workers 构建配置](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)、[构建环境](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)。

## SiteGardener 持续维护与契约体系

站点在 `/sitegardener/` 提供基于目标工程（Goal Engineering）的持续维护工作台，并在 `.sitegardener/` 目录维护 5 份透明契约作为单一真源：

- `.sitegardener/GOAL.md`：长期维护目标、三级权限边界（`AUTO` / `APPROVAL` / `FORBIDDEN`）、规则分层治理与发布前默认提醒基线；
- `.sitegardener/SOUL.md`：站主文风指纹（开篇见物、结尾留门、直角引号、真追问保护、摘要与导读双轨、11 个跨栏母题受控词表）与人机分工原则；
- `.sitegardener/LESSONS.md`：经全站真实已发布文章黄金回归校验的长期规则清单（`L-01` ~ `L-19`）；
- `.sitegardener/GUARDRAILS.json`：代码层确定性硬护栏配置（三脉枚举、删减红线、不可变原发布日与 H2 锚点、精确禁词与受控母题参考表）；
- `.sitegardener/HEARTBEAT.md`：GitHub Actions 每周定时巡检（`.github/workflows/sitegardener-patrol.yml`）与 `HEARTBEAT_OK` 静默告警契约。

日常本地只读体检与安全回归门禁：

```bash
node scripts/sitegardener-audit.mjs        # 全站八大资产 + 长期品味只读体检
node scripts/eval-harness.mjs --dry-run    # 7 大场景离线确定性与安全对抗门禁
```

工作台支持「纯净主站语料」（默认装载仓库 `.sitegardener/LESSONS.md` 与发布前默认提醒）与「面试演示模式」（保持从零沉淀演示链路，可按需一键载入仓库基线品味）无损切换。`/llms.txt` 由 `src/pages/llms.txt.ts` 在构建期生成，供外部 Agent 读取公开站点结构。

## 以后迁移域名

如需再次切换主域名，同步修改 `src/consts.ts` 中的 `SITE_URL`、`astro.config.mjs` 中的 `site`、`public/robots.txt` 及 `scripts/check-site.mjs` 中的校验基准。构建后执行 `npm run check:site`。当前 Cloudflare 主站无需在仓库里添加 GitHub Pages 的 CNAME。
