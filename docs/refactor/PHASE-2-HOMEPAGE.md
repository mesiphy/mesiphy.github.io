# Phase 2 任务书：「暮色湖畔 · 惚恍」四幕式诗意首页

> **执行前置**：必须已通过 Phase 1 验收，且熟读 `docs/refactor/CODEX-RULES.md`。  
> **本阶段目标**：把当前完全空白的单屏首页，重构为**从「暮色湖畔」自然延展至「暮雾画廊」的四幕式叙事长卷**——首屏以完整《道德经》第二十一章原句定调（**严禁出现任何求职岗位标签**），向下丝滑展开代表作、AI 时代思考切片与克制收口。

---

## 一、双轨分工

- **Antigravity（美术、文案 & 验收）**：
  - 已在本文定死首屏构图避让规则（确保绝不遮挡左下角坐姿人物）、四幕完整中文定稿文案、EffiPanel 双主题切图规则与滚动显影参数。
  - 验收阶段：在 `1440×900`、`1280×800`、`390×844` 三档视口下检查晨雾/暮色两套主题：首屏文字对比度与人物避让、底部暮色→画布衔接是否柔和、顶栏滚动显影时机、卡片悬停与滚动揭幕 60fps 流畅度、以及 `git diff` 反防御审查。
- **Codex（编码执行）**：严格按下方白名单与契约落盘。

---

## 二、文件改动白名单

### Create
1. `src/data/projects.ts`（首页「有物」区与 Phase 3 `/projects/` 共用的两项代表作元数据单一真源）

### Modify
1. `src/pages/index.astro`

*(注：不修改 `Header.astro`、`Footer.astro`、`global.css`——Phase 1 已将 `Header immersive` 滚动吸顶与全部设计 Token 准备完毕。如发现微调需求，仅限在验收反馈中提出。)*

---

## 三、逐文件精确契约

### 3.1 `src/data/projects.ts`（精确数据结构与定稿文案）
直接按以下精确内容创建，不增删字段、不加冗余可选兼容项：

```ts
export interface ProjectSummary {
  slug: 'learnbranch' | 'effipanel';
  href: string;
  name: string;
  subtitle: string;
  tagline: string;
  meta: string;
  highlights: readonly string[];
  coverLight: string;
  coverDark: string;
  coverAlt: string;
  cta: string;
}

export const PROJECTS: readonly ProjectSummary[] = [
  {
    slug: 'learnbranch',
    href: '/projects/learnbranch/',
    name: 'LearnBranch',
    subtitle: 'AI 认知树工具',
    tagline: '把线性、聊完即忘的 AI 对话，重构为可分支、可审核、可沉淀的个人学习树。',
    meta: '2026 · 桌面应用 · 产品定义与 AI 协作编排',
    highlights: ['仅继承祖先链上下文', 'AI 草稿经人工审核再入库', '附可交互 HTML 原型'],
    coverLight: '/projects/learnbranch/workspace.png',
    coverDark: '/projects/learnbranch/workspace.png',
    coverAlt: 'LearnBranch 桌面应用三栏工作区与右侧学习图谱',
    cta: '进入案例',
  },
  {
    slug: 'effipanel',
    href: '/projects/effipanel/',
    name: '逸扉面板 · EffiPanel',
    subtitle: 'Windows 桌面效率中枢',
    tagline: '一个快捷键呼出键位启动、统一检索、剪贴加工、截图标注与演算草稿，收束高频桌面心流。',
    meta: '2026 · Tauri 2 + Rust · 优化版预览',
    highlights: ['Alt+Space 瞬时呼出', '剪贴历史与文本即时加工', '冻结截图与屏幕贴图'],
    coverLight: '/projects/effipanel/home-light.jpg',
    coverDark: '/projects/effipanel/home-dark.jpg',
    coverAlt: '逸扉面板键位网格与快捷操作界面',
    cta: '了解产品',
  },
] as const;
```

### 3.2 `src/pages/index.astro`（四幕式长卷精确规格）

页面结构：使用独立完整 HTML 骨架（引用 `<BaseHead title={SITE_TITLE} image={HOME.desktopImage} />`、`<Header immersive />`、`<main id="main">`、`<Footer />`），让首屏可以 `100svh` 全幅铺满而下方四幕平滑使用全局 `--bg` 画布。

#### 幕一 · 暮色湖畔首屏（`section.hero-twilight`）
1. **背景画布**：
   - `position: relative; min-height: 100svh; overflow: hidden;`
   - 全幅 `<picture class="hero-backdrop">` 渲染 `HOME.desktopImage`（`background-left.webp`），桌面 `object-position: 50% 50%`，移动端（`<= 48rem`）`object-position: 22% 55%`（保留人物背影）。
   - **双层柔光遮罩**（纯 CSS `::before` / `::after`）：
     - 暗角微压（提升文字对比度，但不破坏暮霞色调）：顶部 `rgb(24 16 26 / 0.34)`、右侧微压 `linear-gradient(90deg, transparent 28%, rgb(24 16 26 / 0.28) 65%, rgb(24 16 26 / 0.42))`；
     - **底部画布无缝羽化带**（高 `clamp(6rem, 15vh, 10rem)`）：`linear-gradient(180deg, transparent, var(--bg))`——确保向下滚动时，无论处于晨雾浅色还是暮色深色，都自然融入下方画布，无生硬黑边切口！
   - **纯 CSS 微星光点缀**：在天空区域放置 6 颗极小圆点（`2px–3px`，`background: rgb(255 249 245 / 0.85)`），用不同周期（`4.2s–7.5s`）的柔和透明度呼吸动画 `opacity: 0.25 ↔ 0.9`；`@media (prefers-reduced-motion: reduce)` 下静止。
2. **首屏文案落位（严禁遮挡左下角人物！）**：
   - 桌面端（`>= 56rem`）：采用 12 列网格或右侧对齐容器，文案落在**右侧偏中上方黄金留白区**（约占右侧 `52%` 宽度，`padding-top: 18vh`），左下角人物上方完全保持通透。
   - 移动端（`< 56rem`）：文案居于上半屏天空留白处，底部留出足够高度呈现湖面与坐姿人物。
   - **精确文案（禁止自行添加任何求职岗位标签或职业头衔！）**：
     - 微标：`惚恍 · MESIPHY`（`font-mono`, `0.74rem`, `letter-spacing: 0.22em`, `rgb(255 247 244 / 0.72)`）
     - 主铭文（`h1` / `blockquote` 风格，衬线字 `clamp(1.55rem, 2.7vw, 2.35rem)`，行高 `1.65`，暖星白 `#FAF4F1`，轻微文字柔影保证可读）：
       ```
       道之为物，惟恍惟惚。
       惚兮恍兮，其中有象；
       恍兮惚兮，其中有物。
       ```
     - 出处注脚：`——《道德经 · 第二十一章》`（`0.78rem`, `rgb(255 244 240 / 0.68)`）
     - 一句与 AI 时代共振的诗意导语（`1rem`, `max-width: 28em`, `rgb(255 246 242 / 0.86)`）：
       > 在模型与概率的惚恍之间，确立人的边界，留存清晰之象，造出可用之物。
     - 双入口操作区：
       - 主入口（微光磨砂胶囊）：`<a href="#works" class="hero-cta-primary">观其有物 ↓</a>`
       - 次入口（极简文字链）：`<a href="/posts/" class="hero-cta-ghost">读有象 →</a>`

#### 幕二 · 有物（`section#works.home-section`，精选工作成果）
- 区块眉题：`01 · 恍兮惚兮，其中有物` + 标题：`有物`（紧接极淡中文副注 `作品与产品实践`）+ 右侧总入口链接：`全部作品 →`（`/projects/`）。
- 一句极短引语：`把问题从模糊的直觉，推演为可运行、可验证的真实工具。`
- 渲染 `PROJECTS` 的两张大卡片（桌面端双列错落或上下交替图文大卡——**推荐上下宽幅图文展示卡**，桌面左文右图/左图右文交错，信息比窄双列更舒展，截图看得更清！）：
  - 文字侧：
    - 元数据行（`project.meta`）
    - 标题 `<h3>`（配 `transition:name={`project-title-${project.slug}`}`，支持进入详情页丝滑变形）+ 副标
    - 一句话定位（`project.tagline`，字号放大至 `1.05rem`，深色高对比，**第一眼立懂做什么**）
    - 3 条简洁亮点标签（`project.highlights`，圆角轻边框胶囊）
    - 动作链接：`{project.cta} →`
  - 视觉侧（配 `transition:name={`project-hero-${project.slug}`}`）：
    - **纯 CSS 双主题自动切图**：当 `project.coverLight !== project.coverDark` 时，输出两张 `<img>`（`.shot-light` 与 `.shot-dark`），由 CSS 根据 `html[data-theme='dusk']` 显隐——EffiPanel 在晨雾态展示浅色界面，切到暮色态瞬间变为深色界面，**零 JS**！
    - 悬停时卡片极轻上浮 `translateY(-4px)`、边框柔和染上 `--accent`、截图微放大 `scale(1.015)`（`transition: 380ms var(--ease-out)`）。

#### 幕三 · 有象（`section.home-section`，对 AI 时代的 3 组思考切片）
- 区块眉题：`02 · 惚兮恍兮，其中有象` + 标题：`有象`（紧接极淡中文副注 `思考与文章`）+ 右侧入口：`全部文章 →`（`/posts/`）。
- 一句极短引语：`记录 AI 协作的真实代价、人机认知形态，以及对自我的模型化观察。`
- 在构建期通过 `getPosts()` 读取文章列表，精确选取以下 **3 篇真实已发布文章**（直接按 id 查表，缺失则构建报错，遵守 Fail-Fast 铁律），配合定稿凝练引语呈现为 3 列（移动端单列）高质感思想卡片：
  1. slug: `agent-coding-early-vs-maintenance`
     - 凝练主题：`自主权与维护成本`
     - 摘录原句：*“人类最重要的权利，是自主权。失去对创造过程的控制，产出的东西与你还有什么关系？”*
  2. slug: `learnbranch-building-process`
     - 凝练主题：`从线性对话到认知树`
     - 摘录原句：*“最重要的转向不是换框架，而是从‘图谱就是产品’转向‘人能否读清、判断并带走知识’。”*
  3. slug: `emotion-model-training`
     - 凝练主题：`以模型观照人的情绪`
     - 摘录原句：*“自我修养不是压抑输出，而是重训练参数——让情绪成为准确感知世界的传感器。”*
- 每张卡片展示：主题眉标 + 摘录原句（衬线体） + 原文标题与日期（`formatDate`） + 悬停柔和亮起箭头 `阅读全文 →`。

#### 幕四 · 湖畔回响（`section.home-outro`，克制收口）
- 居中或左对齐极简版块，上下留足呼吸空间（`padding-block: 5rem 2rem`），无杂乱表单或广告：
  - 一句轻盈收束（衬线体 `1.3rem`）：*“这里的文字与器物，都在持续生长。”*
  - 副文（`--ink-soft`）：*“如果你想了解这些项目背后的来龙去脉，或者只是想聊聊 AI 时代的产品与思考，欢迎继续走进去看看。”*
  - 三个克制入口胶囊：`行迹与关于 (/about/)` · `听一段留声 (/music/)` · `GitHub ↗`

#### 轻量滚动揭幕脚本（硬预算 ≤ 25 行）
- 给幕二、幕三、幕四的卡片与区块加 `data-reveal` 属性。
- 默认 CSS：仅当 `html.js-reveal` 存在时（或在 `astro:page-load` 中由 `IntersectionObserver` 给尚未进入视口的元素加平滑入场），**确保无 JS 或 `prefers-reduced-motion` 时内容永远可见（`opacity: 1`）**！
- **最简零坑写法**：
  - 仅在脚本里对 `document.querySelectorAll('[data-reveal]')` 挂一个 `IntersectionObserver({ threshold: 0.12 })`；元素在视口下方时赋予 `.reveal-pending`，命中后切 `.is-visible` 并立即 `observer.unobserve(el)`；`astro:before-swap` 时 `observer.disconnect()`。总计 ≤ 25 行。

---

## 四、本阶段严禁事项（Non-Goals）

- ❌ **严禁**在首页出现任何“求职”“实习”“AI PM”“AI Builder”“Open to work”等直白招聘标签。
- ❌ **严禁**修改 `content/posts/*.md` 正文或标题。
- ❌ **严禁**把首页做成轮播图、全屏劫持滚动（scroll-jacking）或引入第三方动画库（GSAP / Lenis 等）。
- ❌ **严禁**修改 LearnBranch / EffiPanel 详情页（留待 Phase 3）。

---

## 五、Phase 2 验收门禁（Antigravity 执行）

1. `npm run check && npm test && npm run build` 全部通过。
2. 浏览器实机检查（桌面 `1440×900` + 手机 `390×844` + 晨雾/暮色双主题）：
   - 首屏完整呈现《道德经》原句，人物背影零遮挡，星光柔和不刺眼；
   - 向下滚动时，暮色湖畔底部自然过渡到晨雾白 / 夜湖深黛，顶栏平滑由透明转为毛玻璃；
   - 幕二中 EffiPanel 截图随主题切换自动在浅色/深色间切换；
   - 幕三 3 篇文章链接均可正常软导航进入并触发 View Transitions；
   - 审查 `git diff` 确认脚本 ≤ 25 行、零防御性冗余代码。
