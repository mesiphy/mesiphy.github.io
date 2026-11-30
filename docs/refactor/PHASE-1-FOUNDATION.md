# Phase 1 任务书：视觉底座、双主题系统与全站统一骨架

> **执行前置**：必先阅读 `docs/refactor/00-MASTER-PLAN.md` 与 `docs/refactor/CODEX-RULES.md`。  
> **本阶段目标**：建立「暮霭与微光」晨雾/暮色双主题设计系统，告别宣纸水墨背景，统一全站 Header/Footer 骨架，启用 Astro 7 `<ClientRouter />` 无闪烁跨页转场，并修好全站既有客户端脚本在软导航下的生命周期。

---

## 一、双轨分工

- **Antigravity（前置 & 验收）**：
  - 已在本文定死全部 CSS Tokens、排版参数、导航数据结构与双主题 Shiki 配置。
  - 验收阶段：启动 `npm run preview`，在桌面（`1440×900`）与移动（`390×844`）视口下检查晨雾/暮色切换无 FOUC、导航无跳动、文章页目录高亮与代码复制在跨页后均正常、`/music/` 与 `/search/` 不回归，并执行 `git diff` 反防御性审查。
- **Codex（编码执行）**：严格按下方文件白名单与契约落盘代码。

---

## 二、文件改动白名单（严禁触碰清单外文件）

### Modify
1. `astro.config.mjs`
2. `src/consts.ts`
3. `src/styles/global.css`
4. `src/styles/music.css`
5. `src/components/BaseHead.astro`
6. `src/components/Header.astro`
7. `src/components/Footer.astro`
8. `src/layouts/BaseLayout.astro`
9. `src/layouts/PostLayout.astro`
10. `src/components/TableOfContents.astro`
11. `src/pages/search.astro`

### Delete（清理废弃宣纸与水彩资源）
1. `src/assets/backgrounds/knowledge-paper.png`
2. `src/assets/backgrounds/watercolor-light-desktop.webp`
3. `src/assets/backgrounds/watercolor-light-mobile.webp`
4. `src/assets/backgrounds/title-brush-blue.webp`

*(注：保留 `src/assets/backgrounds/music-scene.png` 供 `/music/*` 使用；保留 `public/home/background-left.webp` 供首页使用。)*

### Create
- 无（Phase 1 不新增文件，不新建临时页面——`/projects/` 留到 Phase 3 创建，本阶段先在 `astro.config.mjs` 中保留或临时保留 `/projects/` 重定向直到 Phase 3 替换，**确保 Phase 1 任意导航链接不 404**！）

> **重要过渡约束**：因为 `/projects/index.astro` 在 Phase 3 才创建，本阶段 `astro.config.mjs` **暂不删除** `'/projects/': '/ai/#projects'`（留到 Phase 3 创建 `src/pages/projects/index.astro` 时同步删除），确保 Phase 1 点击导航「有物 (`/projects/`)」仍可正常到达项目列表而不会出现 404！

---

## 三、逐文件精确契约

### 3.1 `astro.config.mjs`
- 将 `markdown.shikiConfig` 从单一 `theme: 'github-light'` 升级为 Astro 原生双主题模式：
  ```js
  shikiConfig: {
    themes: {
      light: 'github-light',
      dark: 'github-dark-dimmed',
    },
    defaultColor: false,
    wrap: true,
  },
  ```
- 其余配置（`site`、`redirects`、`sitemap`、`satteri`）保持原样。

### 3.2 `src/consts.ts`
- 更新站点描述与导航常量（**严禁修改 `CATEGORIES` 中的 `name` 与 `slug`，以保证 100% 兼容现有 `content/posts/*.md` 的 Zod 校验**）：
  - `SITE_TITLE = '惚恍'`
  - `SITE_MOTTO = '道之为物，惟恍惟惚。惚兮恍兮，其中有象；恍兮惚兮，其中有物。'`
  - `SITE_DESCRIPTION = 'mesiphy 的个人站点。于混沌与概率之间，留存清晰之象，造出可用之物。'`
  - `CATEGORIES` 每项保留 `name`、`slug`、`href`、`description`，新增 `poeticLabel`（用于页内胶囊或副题展示）：
    - `knowledge`: `poeticLabel: '格物 · 知识笔记'`
    - `huhuang`: `poeticLabel: '观心 · 惚恍'`
    - `ai`: `poeticLabel: '智与器 · AI'`
  - 主导航 `NAV_LINKS`（已锁定为以下 3 项，左侧站标 `惚恍` 回首页 `/`；`title` 提供悬停语义微注）：
    ```ts
    export const NAV_LINKS = [
      { href: '/projects/', label: '有物', title: '作品与产品实践' },
      { href: '/posts/', label: '有象', title: '文章与思考' },
      { href: '/about/', label: '行迹', title: '关于与联系' },
    ] as const;
    ```
  - 内容页辅助导航 `CONTENT_NAV_LINKS` 精简为 3 项（先移除空白的 `/graph/` 占位入口，Phase 4 做好 SVG 星图后再以「星图」挂入页脚）：
    ```ts
    export const CONTENT_NAV_LINKS = [
      { href: '/posts/', label: '全部有象' },
      { href: '/archive/', label: '归档' },
      { href: '/tags/', label: '标签' },
    ] as const;
    ```
  - 页脚链接 `FOOTER_LINKS`：
    ```ts
    export const FOOTER_LINKS = [
      { href: '/music/', label: '留声' },
      { href: '/archive/', label: '归档' },
      { href: '/tags/', label: '标签' },
      { href: '/rss.xml', label: 'RSS' },
      { href: 'https://github.com/mesiphy', label: 'GitHub', external: true },
    ] as const;
    ```

### 3.3 `src/styles/global.css`（核心重构）
1. **彻底替换 `:root` 变量系统**：
   - 使用 `00-MASTER-PLAN.md` §2.1 中精确给出的 `mist`（默认 `:root`）与 `html[data-theme='dusk']` 两套 CSS Custom Properties。
   - **兼容映射注意**：为避免 Phase 1 破坏尚未在 Phase 3/4 重构的页面（`learnbranch.astro`、`effipanel.astro`、`PostCard.astro` 等），在 `:root` 和 `html[data-theme='dusk']` 底部保留一个**最小化过渡别名块**（并标注 `/* Phase 3-4 完成后移除 */`，总计不超过 7 行）：
     ```css
     --paper: var(--bg);
     --paper-raised: var(--bg-elevated);
     --ink-muted: var(--ink-soft);
     --ink-faint: var(--ink-subtle);
     --accent-warm: var(--accent);
     --stamp: var(--accent);
     ```
   - 精确命名无歧义最终 Token 列表：
     - `--bg`, `--bg-elevated`, `--bg-subtle`, `--glass-bg`
     - `--ink`, `--ink-soft`, `--ink-subtle`（对应主控方案中 `辅助元信息` 色值：`#766B7B` / `#918594`）
     - `--accent`, `--accent-hover`, `--accent-soft`, `--accent-cool`, `--on-accent`
     - `--rule`, `--rule-soft`, `--shadow-card`
     - `--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-pill`
     - `--ease-out`, `--dur-fast`, `--dur-mid`, `--dur-reveal`
2. **背景体系重构**：
   - 删除 `--watercolor-bg`、`--title-brush`、`body[data-category='knowledge']` 与 `watercolor-light-mobile.webp` 媒体查询。
   - `body::before` 改为纯 CSS 暮霭顶栏微光：
     ```css
     body::before {
       content: '';
       position: fixed;
       inset: 0;
       z-index: -2;
       pointer-events: none;
       background:
         radial-gradient(60rem 36rem at 82% -8%, rgb(217 148 153 / 0.13), transparent 70%),
         radial-gradient(48rem 30rem at 14% 0%, rgb(91 107 130 / 0.08), transparent 68%);
     }
     html[data-theme='dusk'] body::before {
       background:
         radial-gradient(60rem 38rem at 80% -10%, rgb(217 148 153 / 0.10), transparent 70%),
         radial-gradient(50rem 34rem at 18% 4%, rgb(142 169 196 / 0.07), transparent 68%);
     }
     ```
3. **Shiki 双主题 CSS 联动**：
   ```css
   .astro-code,
   .astro-code span {
     color: var(--shiki-light);
     background-color: transparent;
   }
   html[data-theme='dusk'] .astro-code,
   html[data-theme='dusk'] .astro-code span {
     color: var(--shiki-dark);
   }
   ```
   `.prose pre` 背景改用 `var(--bg-subtle)`，圆角 `var(--radius-md)`。
4. **图表容器暗色适配**：`.prose .diagram-canvas` 浅色背景 `#fff`，深色下保持高可读浅柔和纸底 `#f4eff0`（确保 Kroki 黑线 SVG 图表在暗色下绝不糊成黑团）。
5. **View Transitions 动效微调**：
   ```css
   ::view-transition-old(root),
   ::view-transition-new(root) {
     animation-duration: 240ms;
     animation-timing-function: var(--ease-out);
   }
   ```

### 3.4 `src/styles/music.css`
- 适配双主题：`body[data-section='music']` 在晨雾态用 `rgb(247 243 241 / 0.62)` 柔雾蒙层，在暮色态 `html[data-theme='dusk'] body[data-section='music']` 用 `rgb(22 18 26 / 0.72)` 深暮蒙层，确保文字在粉色湖畔背景上始终高对比度。

### 3.5 `src/components/BaseHead.astro`
- 引入并渲染 Astro 原生 `<ClientRouter />`（`import { ClientRouter } from 'astro:transitions';`）。
- `<meta name="color-scheme" content="light dark" />`。
- 在 `<head>` 末尾加入 **FOUC 防闪烁主题初始化脚本（硬预算 ≤ 18 行）**：
  ```html
  <script is:inline>
    (() => {
      const apply = (doc) => {
        const saved = localStorage.getItem('theme');
        doc.documentElement.dataset.theme = saved === 'dusk' ? 'dusk' : 'mist';
      };
      apply(document);
      document.addEventListener('astro:before-swap', (e) => apply(e.newDocument));
    })();
  </script>
  ```
  *(注：严禁加任何无意义的 `try/catch` 包裹或 `matchMedia` 自动劫持——默认恒为 `'mist'` 晨雾态，用户主动点击切换为 `'dusk'` 后记住偏好！)*

### 3.6 `src/components/Header.astro`
- **统一全站结构**：不再在 `immersive` 模式下隐藏站标导致跨页跳动。改为统一三区横向 Flex/Grid：
  - 左：`a.wordmark` 显示 `惚恍`（`href="/"`），带极轻 `mesiphy` 英文微标（窄屏可隐去英文微标）。
  - 中：`<nav class="primary-nav">` 显示 `NAV_LINKS`（`有物` / `有象` / `行迹`，给 `<a>` 附上 `title={link.title}`）。
    - **高亮判定规则（精确写死，避免栏目页与文章页不高亮）**：
      - `/projects/`：当 `path.startsWith('/projects/')` 时高亮 `有物`；
      - `/posts/`：当 `path.startsWith('/posts/') || path.startsWith('/archive/') || path.startsWith('/tags/') || Boolean(activeCategory)` 时高亮 `有象`；
      - `/about/`：当 `path.startsWith('/about/')` 时高亮 `行迹`。
  - 右：工具区：
    1. 搜索入口链接 `<a href="/search/" class="icon-action" data-open-search aria-label="站内搜索">`（Phase 4 挂载 `⌘K` 弹层拦截，Phase 1 直接可跳 `/search/`，渐进增强！）
    2. 昼夜切换按钮 `<button type="button" class="theme-toggle" data-theme-toggle aria-label="切换晨雾与暮色主题">`（显示极简太阳/新月 SVG + 文字 `暮` / `晨`）
- **双模式外观**：
  - 默认（内页）：`position: sticky; top: 0; z-index: 40;` + `background: var(--glass-bg); backdrop-filter: blur(14px); border-bottom: 1px solid var(--rule-soft);`
  - `immersive`（首页首屏）：`position: fixed; inset-inline: 0; top: 0; z-index: 40;`，初始透明白字，当滚动超过视口 `65%` 时由 `Header` 内轻量脚本（≤ 25 行）切换 `.is-scrolled` 类平滑显露毛玻璃底与正常主题字色！
- **主题切换脚本**（≤ 20 行，使用标准 `astro:page-load` + `AbortController` 绑定 `[data-theme-toggle]` 点击事件，切换 `document.documentElement.dataset.theme` 在 `'mist'` 与 `'dusk'` 之间并写入 `localStorage.setItem('theme', next)`）。

### 3.7 `src/components/Footer.astro`
- 移除旧“打印纸撕裂虚线 `.perf`”，改用极细发丝分割线 `1px solid var(--rule)`。
- 左侧：`© {year} mesiphy · 惚恍`
- 右侧：渲染 `FOOTER_LINKS`（`留声 · 归档 · 标签 · RSS · GitHub`）。

### 3.8 `src/layouts/BaseLayout.astro`
- 移除 `knowledgePaper` 导入与 `body[data-category='knowledge']` 背景绑定逻辑；仅保留 `/music` 路径按需加载 `musicScene`。
- 保留 `fullWidth` 与 `currentCategory` props。

### 3.9 修复三个既有脚本以兼容 `<ClientRouter />`
- `src/layouts/PostLayout.astro`：
  - 移除 `.head h1::after` 的 `--title-brush` 蓝笔刷，改用极克制的底部 `2.5rem × 2px` 暮霞细饰线（`background: var(--accent)`）。
  - 代码复制按钮脚本改用 `astro:page-load`（幂等检查 `if (pre.closest('.code-block')) continue;`，总计 ≤ 28 行）。
- `src/components/TableOfContents.astro`：
  - 改用 `CODEX-RULES.md` 标准模式 B（`astro:page-load` + `AbortController` + `astro:before-swap` 清理 `scroll`/`resize`/`hashchange` 监听，总计 ≤ 45 行）。
- `src/pages/search.astro`：
  - 初始化回调从 `DOMContentLoaded` 改为 `astro:page-load`，避免从其他页面软导航到 `/search/` 时搜索框空白；同时将 Pagefind UI 变量映射到新的 `--bg` / `--bg-elevated` / `--ink` / `--accent`（总计脚本 ≤ 25 行）。

---

## 四、本阶段严禁事项（Non-Goals）

- ❌ **不要**修改 `src/pages/index.astro` 的内容编排（留待 Phase 2；只需确保 `Header immersive` 正常渲染不报错）。
- ❌ **不要**修改 `src/pages/projects/learnbranch.astro` 和 `effipanel.astro` 的文案与版式（留待 Phase 3）。
- ❌ **不要**修改 `src/pages/about.astro` 与 `src/pages/graph.astro`（留待 Phase 4）。
- ❌ **不要**修改 `content/` 下任何 Markdown 文件。
- ❌ **不要**引入任何新的 npm 包。

---

## 五、Phase 1 验收门禁（Antigravity 执行）

1. `npm run check && npm test && npm run build` 全部通过，零警告零错误。
2. 浏览器 `npm run preview` 核查：
   - 晨雾（浅）与暮色（深）来回切换流畅，刷新页面无白屏/暗屏闪烁（Zero FOUC）。
   - 连续点击 `有象 → 任意文章 → 返回 → 归档 → 留声 → 搜索`，Astro View Transitions 丝滑生效，文章目录滚动高亮、代码块复制按钮、Pagefind 搜索均正常工作，Console 无报错。
   - 检查 `git diff` 确认零多余抽象层与零防御性代码冗余。
