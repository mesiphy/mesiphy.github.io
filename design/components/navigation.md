# 顶栏与页脚

[Header](../../src/components/Header.astro) 的桌面网格是 `1fr auto 1fr`。站标靠左，导航以页面中线居中，工具区靠右。首页 `.immersive` 绝对定位叠在画面上，普通内页顶栏占据文档空间。两者随页面滚动离开。

| 部件 | 桌面基准 | 窄屏变化 |
| --- | --- | --- |
| 顶栏 | 普通最小高 85px，首页 92px | ≤800 为 76px，≤620 为 68px，特定矮横屏首页 62px |
| 站标 | 中文 2.1875rem，字距 .1em，英文斜体 1.25rem，间隔 10px | ≤800 隐藏英文，≤620 中文 1.8125rem，≤360 为 1.5625rem |
| 主导航 | 1.625rem，字距 .1em，最小高 46px，项距 `clamp(34px, 4.5vw, 80px)` | ≤620 改 `auto 1fr auto` 网格，字 1.375rem。≤360 为 1.1875rem |
| 搜索 | 图标 21px，操作区 44×44px | ≤620 图标 19px、操作区宽 42px，≤360 宽 35px，高仍 44px |

- **墨色共用。** [BaseLayout](../../src/layouts/BaseLayout.astro) 把 `.header-row` 和 `.choices-inner` 的默认色设为 64% 的 `--ink` 与纸色混合。鼠标经过、键盘焦点可见或按下时回到 `--ink`。这是文字颜色的混合比例，整行淡入另用 `opacity`。改背景时仍在真实画面检查可读性。
- **当前栏目。** 顶栏通过 `aria-current="page"` 画 5px 樱桃圆点（`--ember`）。文章、分类、编年、标签、星图归「有象」，作品详情归「有物」。首页没有栏目圆点。主导航来自 `NAV_LINKS`。给新路径加入口时，同时检查子页面归属。
- **页脚。** [Footer](../../src/components/Footer.astro) 合并 `CONTENT_NAV_LINKS` 和 `FOOTER_LINKS`，去重星图。当前顺序为编年、标签、星图、留声、RSS、GitHub。普通页保留一个正文外的页脚 RSS 链接及头部自动发现声明。打印时隐藏公共导航。
- **跳到正文。** 键盘首次 Tab 可到 `.skip-link`，目标是带 `tabindex="-1"` 的 `#main`。改外框或重排首页时，检查跳过首屏后能否直接进入内容。

[导航配置](../../src/consts.ts) · [检索弹窗](overlays.md) · [首页首屏](../pages/home.md) · [键盘与动效](../foundations/motion.md)

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
