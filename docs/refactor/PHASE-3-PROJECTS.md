# Phase 3 任务书：代表作「一眼看懂」三层重构（有物列表 + LearnBranch + 逸扉面板）

> **执行前置**：必须已通过 Phase 2 验收，且熟读 `docs/refactor/CODEX-RULES.md`。  
> **本阶段目标**：解决当前两个项目介绍“太啰嗦、无法一眼看懂在做什么”的核心痛点，建立独立的 `/projects/`（「有物」）作品集首页，并将 **LearnBranch** 与 **逸扉面板 · EffiPanel** 统一重构为**「3 秒懂定位 → 30 秒看核心产品判断与交互切片 → 3 分钟验文档与工程深度」**的三层结构；同时统一全站项目视觉、加入原生 `<dialog>` 图片灯箱，并给 LearnBranch 交互原型补上返回主站微条。

---

## 一、双轨分工

- **Antigravity（产品叙事定稿 · 视觉规格 · 验收）**：
  - 已完成两款项目的**全文瘦身定稿文案**与交互结构规范（见下方 §3），Codex 直接按定稿落盘，无需自由发挥扩写。
  - 验收阶段：以“陌生面试官 10 秒扫读”视角实测 `/projects/`、`/projects/learnbranch/`、`/projects/effipanel/` 与 `/projects/learnbranch/prototype/`，核对所有截图裁切准确（无大片留白底）、灯箱放大流畅、场景切换无抖动、原型返回无阻断，并执行 `git diff` 审查。
- **Codex（编码执行）**：严格按文件白名单与精确契约实现。

---

## 二、文件改动白名单

### Create
1. `src/pages/projects/index.astro`（独立的「有物」作品列表页）
2. `src/components/ImageLightbox.astro`（基于原生 `<dialog>` 的共享图片灯箱组件，脚本 ≤ 45 行）

### Modify
1. `astro.config.mjs`（**删除** `'/projects/': '/ai/#projects'` 重定向，使 `/projects/` 正式生效）
2. `src/layouts/ProjectLayout.astro`（统一项目页骨架、面包屑改为 `← 返回有物` 指向 `/projects/`、挂载 `<ImageLightbox />`）
3. `src/pages/projects/learnbranch.astro`（彻底重构为三层倒金字塔结构）
4. `src/pages/projects/effipanel.astro`（彻底重构为三层倒金字塔 + 交互式场景切换器）
5. `src/pages/[category].astro`（移除 `ProjectShowcase` 导入与渲染；在 `/ai/` 栏目顶栏下方改为一行极轻引导条 `想看具体项目实践？前往「有物」→`）
6. `src/components/Header.astro`（仅 1 行微调：`inContent` 移除 `|| activeLink?.href === '/projects/'`，使 `/projects/*` 不再显示「全部有象 · 归档 · 标签」二级导航）
7. `public/projects/learnbranch/prototype/index.html`（仅在顶部增加一条克制的返回案例页微条）
8. `public/projects/learnbranch/prototype/styles.css`（仅增加顶部返回微条样式，不改原型主界面布局）

### Delete
1. `src/components/ProjectShowcase.astro`（已由首页幕二与 `/projects/index.astro` 取代，直接清理不留死代码）

---

## 三、逐文件精确契约

### 3.1 `astro.config.mjs`
- 仅删除 `redirects` 对象中的 `'/projects/': '/ai/#projects',` 这一行，保留其余所有历史重定向。

### 3.2 `src/components/ImageLightbox.astro`（原生 `<dialog>` 灯箱，脚本 ≤ 45 行）
- 交互约定：页面中任意带 `data-lightbox` 属性的 `<a>` 或 `<button>`（或直接包在图片外的 `<button type="button" class="shot-trigger" data-lightbox-src="..." data-lightbox-alt="..." data-lightbox-caption="...">`），点击后唤起 `<dialog id="image-lightbox">` 展示高清原图与图注。
- 支持点击遮罩关闭、右上角关闭按钮关闭、键盘 `Esc` 自动关闭（原生 `<dialog>` 自带焦点管理与 `Esc` 支持，**严禁手写焦点陷阱或 body 滚动锁**）。
- 脚本遵守 `CODEX-RULES.md` 标准模式 B（`astro:page-load` + `AbortController` + `astro:before-swap`，硬预算 ≤ 45 行）。

### 3.3 `src/layouts/ProjectLayout.astro`
- `BaseLayout` 传参不再硬编码 `currentCategory="ai"`（改由 Header 根据 `/projects/` 路径自动高亮主导航 `有物`！）。
- 面包屑简化为干净的返回行：`<nav class="project-crumb" aria-label="返回"><a href="/projects/">← 返回有物</a></nav>`。
- 页面统一最大宽 `72rem`，共享按钮规范（`.btn-primary` 用 `--accent` + `--on-accent`，`.btn-ghost` 用 `--bg-elevated` + `1px solid var(--rule)`，圆角 `--radius-sm`），彻底统一 LearnBranch 与 EffiPanel 的按钮与视觉体系。
- 在底部挂载 `<ImageLightbox />`。

### 3.4 `src/pages/projects/index.astro`（「有物」独立列表页）
- 页头：
  - 眉题：`恍兮惚兮，其中有物`
  - 标题：`有物`（附轻副标 `作品与产品实践`）
  - 简短说明：`从真实的日常摩擦出发，通过问题定义、原型推演与 AI 协作编排，把想法落成可运行、可验证的工具。`
- 内容区：直接读取 `src/data/projects.ts` 中的 `PROJECTS`，以宽幅图文卡片展示 **LearnBranch** 与 **逸扉面板 · EffiPanel**（保留与首页一致的 `transition:name` 与 EffiPanel 纯 CSS 昼夜自动切图），下方附一句极简结语说明更多探索仍在继续。

### 3.5 `src/pages/projects/learnbranch.astro`（精简三层定稿）

> **核心改造目标**：从原来的 954 行长篇说明，压缩为**节奏凌厉、信息密度极高、3 秒看懂**的产品工程案例页；同时 100% 保留原有 `JSON-LD` 结构化数据、所有真实配图和全部 6 个深度档案外链。

**三层精确结构与定稿文案**：

1. **第一层 · 3 秒看懂（Hero）**
   - 眉题：`有物 · AI 认知工具`
   - 标题（`transition:name="project-title-learnbranch"`）：`LearnBranch`
   - 一句话定位（大号衬线）：`把线性、聊完即忘的 AI 对话，重构为可分支、可审核、可沉淀的个人学习树。`
   - 极简元信息条（3 项胶囊/横排）：
     - `我的角色：产品定义 · AI 协作编排 · 人工验收`
     - `产品形态：Windows 桌面端（Tauri + React + Rust）`
     - `当前阶段：M1–M3 技术闭环开发版`
   - 行动按钮（主次分明，把最能打动面试官的**交互原型**放主位！）：
     - 主按钮：`<a class="btn-primary" href="/projects/learnbranch/prototype/">体验可点击原型 ↗</a>`
     - 次按钮：`<a class="btn-ghost" href="https://github.com/mesiphy/graphlearning">GitHub 源码</a>`
     - 次按钮：`<a class="btn-ghost" href="#archive">PRD 与文档档案 ↓</a>`
   - Hero 主图（`transition:name="project-hero-learnbranch"`，点击可开灯箱）：`/projects/learnbranch/workspace.png`（图注：`三栏工作区：左列会话管理，中列阅读与审核，右列分支学习图谱`）。

2. **第二层 · 30 秒看清痛点与 3 个核心产品判断**
   - **子块 A · 一眼看懂它解决什么问题**：保留精炼的「线性对话 vs. 分支学习树」左右双栏对比图（沿用原 SVG 极简树状图，配色切换为新 Token `--accent` / `--accent-cool` / `--ink`），一句话点题：
     > *在传统线性聊天里，一次深入追问就会淹没其他岔路，还不断累积无关上下文。LearnBranch 让每一次追问都成为可回溯、有边界的独立节点。*
   - **子块 B · 三个最核心的产品决策**（3 张等高卡片，每张仅 1 句标题 + 2 句精华说明，绝不啰嗦）：
     1. **只继承祖先链上下文** — 新建分支时仅向模型发送从根节点到当前节点的路径，隔离兄弟分支噪音，让回答聚焦且可控。
     2. **AI 草稿先经人工审核再入库** — AI 回复默认停留在草稿态，经用户审阅或编辑后才写入本地 Markdown / Obsidian，守住人的认知自主权。
     3. **从“图谱主导”转向“阅读优先”** — 早期插件与草图把图谱放中央导致长文挤成细条；重构后将详情阅读置于主工作区，图谱退居右侧做空间导航。
   - **子块 C · 关键界面与演进实证（精简 3 格画廊，点击均可灯箱看原图）**：
     - 图 1（演进对照）：`chatgpt-sketch.png`（`早期草图：图谱占满主画面`）→ 对比 Hero 的 `workspace.png`（`成品转向：阅读居中，图谱导航`）
     - 图 2（核心交互）：`create-branch.png`（`从任意节点发起分支，拆分短标题与完整提示词`）
     - 图 3（人工把关）：`markdown-review.png`（`AI 草稿编辑、实时预览与一键同步 Obsidian`）
   - **子块 D · AI 协作与复盘一句精华**（精炼横向三步条 `ChatGPT 讨论与草图 → Codex 编码与测试 → 人工真机验收与取舍`，加一条高辨识度复盘引语）：
     > *AI 让我独自跨越了产品、前端、Rust 与桌面分发，但也把成败高度集中到两件事上：上下文质量，以及人工验收的诚实度。*

3. **第三层 · 3 分钟验证深度（`#archive` 严谨度档案抽屉）**
   - **紧凑验收证据条（M1–M3 + 自动门禁 + 基线提交）**：保留原 5 行高含金量表格，样式轻量通透。
   - **诚实边界声明（4 条一行速览）**：未做真实用户 Alpha / 未验 30–50 节点长程使用 / 仅 Windows 11 x64 / 仓库 `UNLICENSED`。
   - **完整产品文档直达（6 格清爽链接卡片）**：完整案例文档（GitHub）、构建实录、PRD、竞品分析、交互逻辑与 UML、源码仓库。

### 3.6 `src/pages/projects/effipanel.astro`（精简三层 + 交互式场景切换器）

> **核心改造目标**：把原本 8 个纵向章节、大段说明书文字，重构为**第一眼抓住“快捷键效率中枢”定位 + 一屏交互切换 4 大高频场景 + 折叠式上手速查**的现代产品展示页；保留原 `JSON-LD` 与全部高质量实机截图。

**三层精确结构与定稿文案**：

1. **第一层 · 3 秒看懂（Hero）**
   - 眉题：`有物 · Windows 桌面效率工具` + 轻量状态章 `优化版预览`
   - 标题（`transition:name="project-title-effipanel"`）：`逸扉面板 · EffiPanel`
   - 一句话定位（大号衬线）：`一个快捷键呼出的桌面效率中枢——把启动、检索、剪贴加工、截图标注与演算草稿，收束进零打断心流。`
   - 极简元信息条（3 项）：
     - `唤起方式：Alt + Space 就近浮现于当前屏幕`
     - `技术栈：Tauri 2 + React + TypeScript + Rust`
     - `数据原则：本地优先（%APPDATA%\EffiPanel\）`
   - 行动按钮：
     - 主按钮：`<a class="btn-primary" href="#scenes">看核心场景 ↓</a>`
     - 次按钮：`<a class="btn-ghost" href="#decisions">设计取舍与快捷键</a>`
   - **Hero 主图（双主题纯 CSS 自动联动 + 灯箱）**：
     - 晨雾浅色下默认展示 `/projects/effipanel/home-light.jpg`，暮色深色下自动展示 `/projects/effipanel/home-dark.jpg`！同时在图注右侧放一个极简说明：`已同步适配浅色 / 深色双主题 · 点击查看大图`（也可以让用户切站内昼夜主题直接看到效果！）。

2. **第二层 · 30 秒体验 4 大高频场景（`#scenes` 交互式场景切换器，JS ≤ 30 行）**
   - 用一组清晰胶囊按钮（`role="tablist"`）切换 4 个真实工作场景，**一次只聚焦展示 1 个场景**（左文右图或上文下图，切换带极轻淡入），彻底告别 8 张图垂直瀑布：
     - **Tab 1 · 键位直达与检索**
       - 一句话痛点：*“记得位置就按键，记得名字就搜索——不再层层翻桌面和文件夹。”*
       - 3 条精炼要点：键盘空间映射 4 类入口（应用 / 文件夹 / 网页 / 内置动作）；应用已运行时再按可前台切换或最小化；按 `Space` 进入全盘拼音统一检索。
       - 展示截图：`/projects/effipanel/search.jpg`（点击灯箱看原图；旁附小链接/缩略按钮可点开灯箱查看 `/projects/effipanel/binding.jpg` 绑定向导原图）。
     - **Tab 2 · 剪贴历史与文本加工**
       - 一句话痛点：*“复制过的文本、图片与文件不再一覆即失，就地完成轻量格式处理。”*
       - 3 条精炼要点：分类检索与收藏复用；数字键 `1–9` 极速贴回原应用；条目旁内置去空白、JSON 格式化、大小写与时间戳转换。
       - 展示截图：`/projects/effipanel/clipboard.jpg`（**注意**：内联展示框保持 `aspect-ratio: 1280 / 620; object-fit: cover; object-position: top;` 裁掉底部大片白边；点击灯箱查看完整原图）。
     - **Tab 3 · 冻结截图与屏幕贴图**
       - 一句话痛点：*“框选、标注、贴屏对照一气呵成，减少沟通里的反复切窗。”*
       - 3 条精炼要点：画面冻结、窗口自动吸附与 3 秒延迟截图（专截展开菜单）；矩形/箭头/序号/马赛克等完整标注并支持撤销重做；一键贴屏悬浮对照或屏幕取色。
       - 展示截图：`/projects/effipanel/screenshot-annotation.jpg`（`1280×720` 原比例清晰展示）。
     - **Tab 4 · 多格草稿与即时演算**
       - 一句话痛点：*“临时想到的词句和算式先接住，不必为此新建一个文档。”*
       - 3 条精炼要点：多格独立自动保存，无需命名和选路径；行内直接算术求值（如 `6 * 7 → 42`）；`Enter` 一键复制内容或结果并开新格。
       - 展示截图：`/projects/effipanel/draft.jpg`（**注意**：内联展示框保持 `aspect-ratio: 1280 / 425; object-fit: cover; object-position: top;` 裁掉下方空白；点击灯箱查看完整原图）。
   - **无 JS 退化**：确保即使无 JS 时，面板内容不会因 `hidden` 而永远不可见——或在 CSS/脚本中仅以第一个面板默认显示、点击切换 `aria-selected` 与 `hidden`（硬预算 JS ≤ 30 行，遵循 `astro:page-load` + `AbortController`）。

3. **第三层 · 3 分钟看产品设计取舍与速查（`#decisions`）**
   - **4 条产品与工程取舍（2×2 卡片）**：
     1. **空键安静，聚焦已绑定入口**：压低未绑定键位视觉权重，减少视觉噪音，让高频路径一目了然。
     2. **为什么选 Tauri 2 + Rust**：相比 Electron，显著压缩内存占用与冷启动延迟，确保 `Alt + Space` 真正做到“随叫随到”。
     3. **热键防冲突保护**：自动避让 `Ctrl + C / V / A / Z` 等系统保留组合，并提供可视化冲突检测（附灯箱触发链查看 `/projects/effipanel/settings.jpg`）。
     4. **清晰的本地隐私边界**：配置、草稿与剪贴历史仅留存本机，支持剪贴暂停与敏感应用忽略名单。
   - **折叠式快捷键与状态说明（原生 `<details>`，不占主版面）**：
     - 展开后查看 6 行常用快捷键速查表，以及清晰透明的当前状态（“优化版预览 · 配图使用演示数据 · 正式下载入口将在发布后补充”）。

### 3.7 `public/projects/learnbranch/prototype/index.html` & `styles.css`
- 仅在 `<main class="prototype-stage">` 之前插入一条高 `36px` 的极简返回栏：
  ```html
  <div class="site-return-bar">
    <a href="/projects/learnbranch/">← 返回 LearnBranch 案例页</a>
    <span>交互原型预览 · S1–S6 演示数据</span>
  </div>
  ```
- 在 `styles.css` 末尾追加 `.site-return-bar` 样式（深暮微底 `#211B24`、暖白文字 `#EFE8E4`、高度 `36px`，并将 `.prototype-stage` 高度适配为 `min-height: calc(100vh - 36px)`），**严禁改动 `app.js` 或原型原有核心样式**。

---

## 四、本阶段严禁事项（Non-Goals）

- ❌ **严禁**删除或移动 `public/projects/` 下的任何图片文件或修改 LearnBranch 原型 `app.js`。
- ❌ **严禁**给灯箱或场景切换引入任何 npm 依赖。
- ❌ **严禁**把 EffiPanel 重新写成 8 个纵向长段落。
- ❌ **严禁**修改 `src/pages/about.astro`、`src/pages/posts/index.astro`、`src/pages/graph.astro`（留待 Phase 4）。

---

## 五、Phase 3 验收门禁（Antigravity 执行）

1. `npm run check && npm test && npm run build` 全部通过。
2. 浏览器实测：
   - 访问 `/projects/` 不再跳转 `/ai/#projects`，而是优雅展示「有物」列表；从首页与 `/projects/` 点击进入两个详情页，View Transitions 过渡平滑。
   - **3 秒扫读测试**：打开 LearnBranch 与 EffiPanel 首屏不滚动，即可一眼看懂项目定位、产品形态与核心界面。
   - EffiPanel 4 个场景 Tab 切换顺滑、截图裁切紧致无大片留白、点击任意图可灯箱放大并 `Esc` 关闭；切换晨雾/暮色主题时 Hero 主图自动在浅色/深色界面间切换。
   - 从 LearnBranch 点进 `/projects/learnbranch/prototype/` 可正常操作原型，且点击顶部微条可一键返回案例页。
   - 审查 `git diff` 确认 `ImageLightbox.astro` ≤ 45 行脚本、场景 Tab ≤ 30 行脚本、零过度防御逻辑。
