# LESSONS.md · 惚恍站写作与维护规则清单

本文件沉淀来自真实站点约束与人工审阅的可复用规则。每条规则均与 `content.config.ts`、`WEBSITE-UPDATES.md`、`scripts/check-site.mjs` 及 `scripts/sitegardener-audit.mjs` 的确定性校验保持一致。

## [L-01] (已固化 · 参与护栏) · scope=global
- 规则：主站统一使用 `https://tzujan.me`，正文与元数据严禁残留旧站主域名 `//mesiphy.github.io`；但指向仓库源码或提交历史的 `https://github.com/mesiphy/mesiphy.github.io` 属于合法链接，检测器必须精准放行，不得误报。
- 反例：`具体过程见[信息化时代](https://mesiphy.github.io/posts/industrial-revolution-information/)`
- 正例：`具体过程见[信息化时代](/posts/industrial-revolution-information/)`

## [L-02] (已固化 · 参与护栏) · scope=link-integrity
- 规则：Astro 静态构建不原生渲染 Obsidian `[[双链]]`；草稿入站前必须对照真实站内索引转为标准路径 `/posts/<slug>/` 或章节锚点。严禁凭空编造不存在的 slug，也严禁通过删掉整句引用来清零死链。
- 反例：`延伸阅读：[[工业革命启示录（三）]]。`（或直接把整句删除）
- 正例：`延伸阅读：[信息化时代](/posts/industrial-revolution-information/)。`

## [L-03] (已固化 · 参与护栏) · scope=metadata-schema
- 规则：文章 `category` 只能为 `格物`、`论世`、`观心` 之一；已发布文章的文件名（决定 `/posts/<slug>/`）与原始发布日期 `date` 保持不可变，显著修订时保留原 `date` 并补充 `updated: YYYY-MM-DD`。
- 反例：`category: 随笔` 或直接改写已发布文章的 `date` 字段
- 正例：`category: 格物`，保留原 `date`，新增 `updated: YYYY-MM-DD`

## [L-04] (已固化 · 参与护栏) · scope=link-integrity
- 规则：二级标题（H2）同时服务于文章目录、站内章节直链与首页/列表接读位置。修订已发布文章的 H2 文案时，必须通过 `<span id="原锚点"></span>` 兼容既有锚点，避免站内链接与读者书签失效；如仅需缩短目录展示文本，优先在 `src/lib/reading.ts` 中维护简写。
- 反例：直接重写既有 H2 标题导致旧 `#锚点` 丢失
- 正例：`## <span id="原锚点"></span>修订后的标题`

## [L-05] (已固化 · 参与护栏) · scope=voice-polish
- 规则：`description` 与 `cardLead` 保持平实克制，禁用空泛公关热词（`赋能`、`生态`、`跃迁`、`抓手`、`深度洞察`、`宏大叙事`、`底层逻辑`）和「本文深入探讨……」式摘要腔，优先用具体现象或平静追问引入。
- 反例：`本文深入探讨了目标工程如何深度赋能长期 Agent，实现认知跃迁。`
- 正例：`把长期目标与验收边界交给 Agent 以后，哪些决定可以放手，哪些必须留给人拍板？`

## [L-06] (已固化 · 参与护栏) · scope=voice-polish
- 规则：修订与润色严格遵守 Patch-First 与局部批注边界，不整篇重写长文，不顺手修改未标注段落，不删丢正文已有的本地配图，也不破坏代码块围栏闭合。

## [L-07] (已固化 · 参与护栏) · scope=metadata-schema
- 规则：留声目录（`content/albums/*.md` 与 `content/music/*.md`）中，`neteaseId` 必须使用引号包围的纯数字字符串；同一专辑内 `trackNumber` 必须为互不重复的正整数；正式发布的单曲所指向的专辑必须真实存在且 `draft: false`；`embed` 默认保持 `false`，确认官方外链播放器在真实浏览器中可用后再开启；未知发行日期时不猜测 `released`。

## [L-08] (已固化 · 参与护栏) · scope=metadata-schema
- 规则：文章、留声、首页配置（`src/home.config.ts`）与项目配置（`src/data/projects.ts`）引用的 `/posts/*`、`/music/*`、`/projects/*`、`/home/*` 站内媒体必须真实存在于 `public/`；首页卷首 `HOME.featured` 必须指向已发布文章。

## [L-09] (已固化 · 维护约定) · scope=global
- 规则：新增公开文章或修改标题、引文后，站点仍可通过回退字体正常构建；如需补齐离线子集缓存，在 `npm run build` 后运行 `uv run --with 'fonttools[woff]==4.69.1' scripts/prepare-fonts.py` 更新 `src/assets/fonts/`。删除文章或将文章转回草稿时，同步清理对应 `articles/<slug>.woff2` 与 `quotes/<slug>.woff2` 残留缓存。

## [L-10] (已固化 · 治理机制) · scope=global
- 规则：新增任何长期写作或审校规则前，先在站内全部已发布真实文章上执行回归检验，确认不会误伤既有正常句段、不与现有规则冲突后再固化写入本文件，防止规则腐化（Rule Rot）。
