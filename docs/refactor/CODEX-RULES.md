# Codex 执行宪法：反防御性编程与工程精简硬约束

> **适用范围**：`refactor/twilight-portfolio` 分支下的 Phase 1 – Phase 4 全部开发任务。  
> **阅读要求**：在修改任何一行代码前，必须完整阅读本文与当前阶段任务书（`PHASE-X-*.md`）。任何违反本文约束的实现将在 Antigravity 阶段验收时被打回重写。

---

## 一、六条刚性工程铁律（Anti-Defensive Coding Rules）

### 铁律 1：严格遵守文件白名单，禁止私造抽象层
- 每份阶段任务书都明确给出 `Create / Modify / Delete` 文件清单。
- **严禁**新建任务书未列出的 `utils/`、`helpers/`、`adapters/`、`managers/`、`constants/`、状态容器或样式兼容文件（如 `*.legacy.css`）。
- 一个逻辑如果只在单个 `.astro` 组件内使用，就地写在该组件内，不要提前抽取成“未来可能复用的工具模块”。

### 铁律 2：信任上游类型与 Zod 契约，Fail-Fast 禁空值瀑布
- 本仓库的 `content/posts`、`content/music`、`content/albums` 均已在 `src/content.config.ts` 中通过 Zod 严格校验；`src/consts.ts` 提供了确定性配置。
- **严禁**编写无意义的防御性兜底链，例如：
  - ❌ `post?.data?.title ?? '未命名文章'`
  - ❌ `Array.isArray(tags) ? tags : []`
  - ❌ `try { ... } catch { return []; }` 吞掉构建期或渲染期错误
  - ❌ `if (typeof window === 'undefined') return;` 写在只在浏览器执行的 `<script>` 里
- **正确做法**：直接使用确定类型字段（`post.data.title`、`post.data.tags`）。如果配置或资源缺失，让 `astro check` 或 `astro build` **立刻报错失败**，绝不静默降级为残缺 UI。

### 铁律 3：CSS-First & 原生 HTML 优先，严控客户端 JS 行数预算
- 优先使用原生浏览器与 Astro 能力：
  - 跨页转场：仅使用 Astro 原生 `<ClientRouter />` 与 `transition:name`
  - 弹层 / 灯箱 / 搜索框：仅使用原生 `<dialog>` + `showModal()` + `::backdrop`
  - 折叠速查 / 文档抽屉：优先原生 `<details>` / `<summary>`
  - 吸顶背景、卡片悬停、星光呼吸、胶囊样式、EffiPanel 双主题切图：纯 CSS 实现，**零 JS**
- 每个客户端 `<script>` 必须在任务书规定的**行数预算**内完成。
- **严禁**为了“以防万一”引入 `MutationObserver`、`ResizeObserver` 轮询、`setInterval` 重试、防抖套节流、或多余的第三方 npm 依赖（**整个重构过程不允许新增任何 `package.json` 依赖**）。

### 铁律 4：单一真源，直接替换不留双轨兼容
- 废弃的视觉方案（宣纸背景、水彩背景、蓝色笔刷标题下划线、`ProjectShowcase` 旧样式）必须直接替换或删除。
- **严禁**保留 `data-legacy`、`if (oldMode)`、已失效 CSS 变量别名或注释掉的大段旧代码。

### 铁律 5：严格按契约实现，不做“顺手扩展”
- CSS 变量名、色值、TypeScript `Props` 接口、文案均已在阶段任务书中定死。
- **严禁**自行给组件增加任务书未要求的可选参数（如 `variant`、`customClass`、`disableAnimation`、`fallbackImage` 等“万一以后需要”的开关）。

### 铁律 6：尊重既有 Astro 7 `<ClientRouter />` 生命周期（精准而克制）
- 启用 `<ClientRouter />` 后，只有真正依赖页面 DOM 切换重新绑定的客户端脚本，按以下**唯一标准模式**编写（绝不混用 `DOMContentLoaded` + `load` + `pageshow` 多重防御绑定）：

```ts
// 标准模式 A：纯 DOM 初始化（幂等，无全局监听）
document.addEventListener('astro:page-load', () => {
  // 直接查询当前页元素并绑定；不存在则 early return 一行结束
});

// 标准模式 B：含 window/document 监听（用 AbortController 随切页自动清理）
let controller: AbortController | undefined;
document.addEventListener('astro:page-load', () => {
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  // addEventListener(..., { signal, passive: true })
});
document.addEventListener('astro:before-swap', () => {
  controller?.abort();
});
```

---

## 二、反面教材 vs. 期望写法速查

| 场景 | ❌ 防御性过度写法（打回） | ✅ 简洁确定写法（通过） |
| :--- | :--- | :--- |
| 主题切换 | 写一个 120 行的 `ThemeManager` 类 + 自定义事件总线 + `localStorage` 多重 try/catch + 降级 cookie | `<head>` 内 ≤18 行 `is:inline` 脚本读取 `localStorage.getItem('theme')` 设 `data-theme`，按钮点击切换属性并写入（仅 `localStorage` 单次调用） |
| 场景切换 Tab | 引入状态机、URL hash 同步、过渡锁、fallback 索引校验 | `role="tablist"` + 按钮点击切 `aria-selected` 与对应面板 `hidden`，≤30 行 |
| 图片灯箱 | 手写遮罩层、手写焦点陷阱、手写 body 滚动锁、手写 Esc 栈 | 原生 `<dialog class="lightbox">` + `showModal()`，点击图片设 `src/alt/caption` 打开，≤45 行 |
| 滚动显影 | 监听 `scroll` 手动算每元素 `getBoundingClientRect()` + `ResizeObserver` + 降级定时器 | 单一 `IntersectionObserver` 命中后加 `.is-visible` 并立即 `unobserve(el)`，≤25 行 |
| 缺失内容 | 写一堆 `if (!item) return null` 和空壳 fallback | 依赖 TypeScript 与 Zod 保证数据完整，直接渲染 |

---

## 三、每阶段提交前必须执行的自检命令

在本地仓库根目录 `/Users/mazy/agy-lib/mesiphy.github.io` 依次执行，全部退出码为 `0` 后方可宣告阶段完成并交由 Antigravity 验收：

```bash
npm run check
npm test
npm run build
git status -s
git diff --stat
```

**提交前自我核对 4 问**：
1. 本次修改的所有文件是否 100% 在当前阶段白名单内？
2. 是否引入了任何新的 npm 依赖？（必须为否）
3. 是否存在未被调用的函数、未被使用的 CSS 类、或多余的 `??` / `try-catch` 防御分支？
4. 所有脚本是否在任务书给定的行数预算之内？
