# Phase 4 任务书：有象重组、行迹页升级、`⌘K` 检索、思想星图与全站收口

> **执行前置**：必须已通过 Phase 3 验收，且熟读 `docs/refactor/CODEX-RULES.md`。  
> **本阶段目标**：完成写作流（「有象」：智与器 / 观心 / 格物）体验统一、打造诗意且有个人脉络的「行迹」页（保留自述并预留公开邮箱与过往经历节点位置）、上线原生 `<dialog>` + Pagefind 全局 `⌘K` 检索、将空白的 `/graph/` 升级为构建期纯静态 SVG「思想星图」、完成 `/music/` 与 `404` 视觉收口、清理 Phase 1 过渡 CSS 别名，并同步更新仓库文档。

---

## 一、双轨分工

- **Antigravity（架构收口 · 文案定稿 · 全站终验）**：
  - 已在本文定死有象分类胶囊、行迹页定稿框架、`⌘K` 检索弹层与静态 SVG 星图算法约束。
  - 终验阶段：跑通全部桌面/移动/双主题走查 + `npm run check && npm test && npm run build` + `npx wrangler deploy --dry-run` + 全量 `git diff` 反防御终审，输出最终验收报告并协助用户决定合并 `main` 前是否清理 `docs/refactor/`。
- **Codex（编码执行）**：严格按文件白名单与契约落盘。

---

## 二、文件改动白名单

### Create
1. `src/components/CategoryPills.astro`（有象页与各栏目页共用的分类胶囊条，纯 HTML + CSS，零 JS）
2. `src/components/SearchModal.astro`（原生 `<dialog>` + Pagefind 全局 `⌘K` 检索弹层，脚本 ≤ 65 行）

### Modify
1. `src/consts.ts`（在 `FOOTER_LINKS` 补回 `{ href: '/graph/', label: '星图' }`）
2. `src/styles/global.css`（清理 Phase 1 遗留的临时过渡 CSS 变量别名，统一为最终干净 Token；补充全局精修样式）
3. `src/layouts/BaseLayout.astro`（挂载 `<SearchModal />`）
4. `src/pages/index.astro`（挂载 `<SearchModal />`，使首页同样响应 `⌘K` 与顶栏搜索按钮）
5. `src/layouts/PostLayout.astro`（增加顶部极细阅读进度线，脚本 ≤ 18 行；精修文章头与上下篇排版）
6. `src/components/PostCard.astro`（升级为新 Token 卡片节奏与平滑悬停态）
7. `src/pages/posts/index.astro`（升级为「有象」主入口，配眉题 *「惚兮恍兮，其中有象」* + `<CategoryPills active="all" />`）
8. `src/pages/[category].astro`（接入 `<CategoryPills active={category.slug} />`，展示 `category.poeticLabel`，统一写作流体验）
9. `src/pages/about.astro`（升级为「行迹」页：保留诗意自述 + 结构化「与 AI 共作的方式」「行迹时间线（预留过往经历槽位）」「同行与联系（预留邮箱槽位）」）
10. `src/lib/graph.ts`（新增纯构建期确定性布局函数 `buildStarGraph(posts)`，产出 SVG 节点与连线数据）
11. `src/pages/graph.astro`（当外部手绘脉络图不存在时，渲染交互友好的纯静态 SVG「思想星图」，彻底告别空白占位框）
12. `src/pages/404.astro`（诗意暮色化改版，替换旧打印纸 ASCII 框）
13. 仅做旧 CSS 变量名机械替换（`--paper → --bg`、`--paper-raised → --bg-elevated`、`--ink-muted → --ink-soft`、`--ink-faint → --ink-subtle`、`--accent-warm / --stamp → --accent`），不改结构和逻辑：
    - `src/components/KnowledgeGraph.astro`
    - `src/components/Pagination.astro`
    - `src/components/music/MusicCover.astro`
    - `src/components/music/MusicPlayer.astro`
    - `src/components/music/TrackCard.astro`
    - `src/components/music/TrackList.astro`
    - `src/pages/archive.astro`
    - `src/pages/tags/index.astro`
    - `src/pages/tags/[tag].astro`
14. 顺手合入 Phase 1 & Phase 2 验收发现的极小视觉打磨（不扩范围）：
    - `src/styles/global.css`：晨雾态 `--glass-bg` 从 `rgb(247 243 241 / 0.80)` 微调至 `rgb(247 243 241 / 0.88)`，让首页滚动越过深色石板带时顶栏对比度更锐利；
    - `src/pages/index.astro`：幕二卡片标题与封面图同样支持点击进入项目页；幕三 `.thought-source` 改为纵向 flex 并给 `.text-link` 加 `margin-top: auto`，使三张卡片底部「阅读全文 →」严格齐平；
    - `src/pages/projects/learnbranch.astro`：`@media (max-width: 46rem)` 下将 `.comparison` 切为单列（分隔线改 `border-block-start`），避免手机端窄列文字单字折行；
    - `src/styles/music.css`：晨雾态底部蒙层改为 `linear-gradient(180deg, rgb(247 243 241 / 0.62), rgb(247 243 241 / 0.80))`，提升 `/music/` 浅色页脚对比度；
    - `src/layouts/PostLayout.astro`：桌面侧边目录列宽从 `13rem` 略增至 `14.5rem`，避免长中文标题孤字折行；
    - `src/pages/search.astro`：给内联 `astro:page-load` 监听加 1 行一次性标记（如 `if (!window.__pfInit)`）避免重复软导航至 `/search/` 时叠加监听器。
15. `README.md` & `WEBSITE-UPDATES.md`（同步最新设计系统、导航结构与日常更新方式）

---

## 三、逐文件精确契约

### 3.1 `src/components/CategoryPills.astro`（纯静态胶囊，零 JS）
- Props：`{ active: 'all' | CategorySlug }`
- 渲染 4 个链接胶囊（顺序：全部 → 智与器 → 观心 → 格物，兼顾诗意与语义清晰）：
  - `全部`（`/posts/`）
  - `智与器 · AI`（`/ai/`）
  - `观心 · 惚恍`（`/huhuang/`）
  - `格物 · 知识笔记`（`/knowledge/`）
- 激活态使用 `aria-current="page"`，`background: var(--accent-soft); color: var(--accent); border-color: var(--accent);`。

### 3.2 `src/components/SearchModal.astro`（全局 `⌘K` Pagefind 弹层，脚本 ≤ 65 行）
- 结构：`<dialog id="search-modal" class="search-modal" aria-label="站内搜索">`
  - 顶栏：标题 `站内检索` + 快捷键提示 `<kbd>ESC</kbd>` + 关闭按钮。
  - 主体：开发模式（`import.meta.env.DEV`）显示简洁提示（“搜索索引由 `npm run build` 生成，请用 `npm run preview` 体验”）；生产模式放 `<div id="modal-pagefind" class="search-mount"></div>`。
- 行为约束（遵守 `CODEX-RULES.md` 标准模式 B，硬预算 ≤ 65 行）：
  - 监听全局 `keydown`（`Cmd+K` / `Ctrl+K` 阻止默认并打开弹层）；
  - 监听 `[data-open-search]` 点击事件（阻止跳转 `/search/` 直接打开弹层；若无 JS，原 `<a href="/search/">` 自动降级进入 `/search/` 页！）；
  - **按需加载**：仅在首次打开弹层且非 dev 环境时，动态注入一次 `/pagefind/pagefind-ui.css` 与 `/pagefind/pagefind-ui.js`，并在 `#modal-pagefind` 初始化 `PagefindUI`；自动聚焦输入框；点击遮罩外侧关闭。
  - **严禁**预加载 Pagefind 资源拖慢首屏，**严禁**手写轮询重试逻辑。

### 3.3 `src/layouts/PostLayout.astro` 顶部阅读进度线（脚本 ≤ 18 行）
- 在 `<article>` 顶部或视口吸顶下方放置 `<div class="read-progress" aria-hidden="true"></div>`（`height: 2px; background: var(--accent); transform-origin: left; transform: scaleX(0);`）。
- 利用 `requestAnimationFrame` + `scroll`（`passive: true`，挂在 `AbortController` 上随 `astro:before-swap` 自动卸载）更新 `--read-progress` 或 `scaleX(...)`，严格 ≤ 18 行。

### 3.4 `src/pages/about.astro`（诗意与专业兼具的「行迹」页）
- **基调约束**：**不出现生硬的求职广告或岗位推销语**，保持温润、坦诚、有思想厚度的第一人称叙事；页面 `<BaseLayout title="行迹" description="关于 mesiphy、探索行迹与联系方式。">`。
- **页面四段结构**：
  1. **开篇自述**：页头眉题 `关于与自述` + 标题 `行迹` + 轻引 `惚兮恍兮，其中有象；恍兮惚兮，其中有物。`；完整保留作者原有四段文字（*“这里记录的，与其说是结论，不如说是过程……它写给未来的自己。如果恰好也能给路过的人提供一点线索，那很好。”*）。
  2. **与 AI 共作的方式**（3 条提炼自作者真实文章与 LearnBranch 实践的原则卡片）：
     - `问题先于工具` — 先厘清真实痛点与边界，再决定是否需要 AI、用何种形态承载。
     - `人机各守其位` — 让 AI 承担原型探索与样板加速，人牢牢守住架构取舍、上下文质量与最终验收的自主权。
     - `以物证思` — 比起停留在概念推演，更相信把想法做成可运行的器物，在真实摩擦中修正判断。
  3. **行迹（探索与经历时间线）**：
     - 展示 3 条已可验证的近期公开节点（`2026.09` 逸扉面板 EffiPanel 桌面效率中枢优化预览、`2026.08` LearnBranch 从插件演进至 Tauri 桌面闭环、`2026.08` 用 Astro 搭建「惚恍」并持续记录）；
     - 在列表数据数组顶部/尾部**用清晰注释预留过往经历节点模板**（含 `period` / `title` / `detail` 字段示例，默认注释掉，**不渲染虚构经历**，用户日后取消注释填入即可立刻生效）。
  4. **同行与联系**：
     - 展示 `GitHub (@mesiphy)`、`RSS 订阅 (/rss.xml)`、`留声 · 音乐角落 (/music/)`；
     - 在源码中用统一配置常量 `const PUBLIC_EMAIL = '';` 预留公开邮箱位置（含清晰注释说明“填入真实邮箱后自动渲染带一键复制的联系行”；当 `PUBLIC_EMAIL` 为空字符串时不渲染假邮箱，保持克制整洁）。

### 3.5 `src/lib/graph.ts` & `src/pages/graph.astro`（纯构建期 SVG「思想星图」）
- 保留 `getCategoryGraphs()` 原有外部图片检测能力（如果未来用户在 `src/assets/graph/` 放入手绘大图，依旧优先展示）。
- 当 3 个栏目均未放置外部图片时，`graph.astro` 渲染一张**构建期确定性生成的纯静态 SVG 思想星图**（零客户端 JS！）：
  - 在 `src/lib/graph.ts` 新增 `buildStarGraph(posts: Post[])`（≤ 65 行纯数学计算，**严禁**引入 d3/force-graph）：
    - 按 3 个栏目（`AI` / `惚恍` / `知识笔记`）将画布（`viewBox="0 0 960 520"`）分为三个星区，每个栏目中心放置一个星区主标识，文章节点以确定性极坐标弧线排布在对应星区周围（顺序按日期排序，避免随机抖动导致每次构建 diff 变化）；
    - 同栏目相邻文章以极细星轨连线（`stroke: var(--rule)`），跨栏目共享同一标签（如 `工程实践`、`AI`）的文章以虚线微光连接（`stroke: var(--accent-soft)`）。
  - SVG 中每个文章节点本身就是原生 `<a href={postUrl(post)}>`，带发光星点 `<circle>` 与简洁 `<text>` 标题，鼠标悬停高亮 `--accent`，点击直达文章！
  - 移动端横向可流畅滑动或以清晰分组列表辅助阅读（不挤压文字成一团）。

### 3.6 `src/pages/404.astro`
- 删去旧的打印纸 ASCII 框，替换为暮色诗意风格：
  - 编号：`404`（大号浅色衬线体）
  - 标题：`这一页尚在惚恍之间`
  - 副文：`地址可能已经挪动，或者这段念头还未落成文字。`
  - 链接：`回暮色湖畔 (/)` · `观有物 (/projects/)` · `读有象 (/posts/)`

### 3.7 清理 `src/styles/global.css` 过渡别名 + 同步文档
- 检查全仓不再引用旧变量 `--paper` / `--paper-raised` / `--ink-muted` / `--ink-faint` / `--accent-warm` / `--stamp` 后，删除 Phase 1 留下的 7 行临时过渡别名（若 `music` 组件仍有引用，先顺手替换为新 Token 再删除）。
- 更新 `README.md` 与 `WEBSITE-UPDATES.md`，准确记录新导航、双主题 Token 位置、`/projects/` 数据源 `src/data/projects.ts` 与 `⌘K` 搜索说明。

---

## 四、本阶段严禁事项（Non-Goals）

- ❌ **严禁**引入任何图谱/搜索第三方 npm 依赖（如 `d3`、`cytoscape`、`fuse.js`）。
- ❌ **严禁**虚构作者的真实姓名、学校、公司经历或假邮箱地址。
- ❌ **严禁**改动 `tests/music-catalog.test.ts` 的既有断言逻辑（必须保证原测试 100% 绿灯）。

---

## 五、Phase 4 终验门禁（Antigravity 执行）

1. **全量 CI 与托管检查**：
   - `npm run check`
   - `npm test`
   - `npm run build`
   - `npx wrangler deploy --dry-run`
2. **全站浏览器终验（`npm run preview` · 桌面 `1440×900` + 移动 `390×844` · 晨雾 & 暮色双主题）**：
   - 首页四幕 → 有物列表 → LearnBranch（含交互原型往返） → 逸扉面板（4 Tab + 灯箱 + 双主题自动切图） → 有象（智与器/观心/格物胶囊切换 + 文章阅读进度线 + 目录高亮 + 代码复制） → `⌘K` 检索（搜索 `LearnBranch` 与 `情绪` 均有命中且可直达） → 行迹（关于） → 星图（点击星点直达文章） → 留声（音乐筛选与详情） → 404。
   - Console 零报错、Network 零 404 资源、所有页面可读性与对比度达标。
3. **最终 Diff 精简审计**：确认整条 `refactor/twilight-portfolio` 分支干净克制、无过度防御性代码、无孤立废弃文件，并与用户确认是否保留或删除 `docs/refactor/` 后合并部署。
