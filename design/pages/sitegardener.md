# SiteGardener 工作台

[工作台入口](../../src/pages/sitegardener/index.astro) 是独立 HTML，挂载点为 `#sg-root`。从 [app.ts](../../src/lib/sitegardener/app.ts)、[主视图](../../src/lib/sitegardener/views-main.ts)、[文章视图](../../src/lib/sitegardener/views-article.ts) 追到 [sitegardener.css](../../src/styles/sitegardener.css)。这里的信息密度、系统无衬线字体、侧栏和按钮服务于编辑工作。主站的宣纸与毛笔标题不应因全局样式改动而意外进入工作台。

**独立主题。** 根属性是 `data-sg-theme`。从 `--sg-*` 和工作台自己的状态保存逻辑排查。

| 变量 | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--sg-canvas-bg` | `#FFFFFF` | `#1B1B1D` | 工作画布 |
| `--sg-sidebar-bg` | `#FAFAFA` | `#141416` | 侧栏底色 |
| `--sg-accent` | `#3D77C5` | `#6A9EE8` | 重点状态 |

- **两条栏。** 左侧主栏宽 256px，≤960px 变为单列。文章工作区另有 256px 右栏，≤1120px 改变排列。≥961px 的 PA 对话模式限制外层滚动，把页脚固定到侧栏底部。调整左栏时检查页脚宽度。单改右栏时保留左栏与页脚。
- **验收。** 对照 960/961、1120/1121、浅色/深色、短对话/长对话。检查是否出现双滚动条、输入区盖住最后一条、切换视图后外层仍锁住、文章预览与正式阅读页样式混淆。使用本地演示数据检查即可，无需实际提交补丁或发布文章。

主题初始化见 [app-state.ts](../../src/lib/sitegardener/app-state.ts)，切换和弹层见 [events-and-overlays.ts](../../src/lib/sitegardener/events-and-overlays.ts)。调整审稿规则时另查[现有维护契约](../../.sitegardener/GOAL.md)，工作台的显示规则与内容审校规则分别维护。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
