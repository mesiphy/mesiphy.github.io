# 内页刊头

[PageHeading](../../src/components/PageHeading.astro) 把标题、副句、可选补充说明与题图放在一起。无图默认标题 3.5rem、行高 1.24、字距 .14em。有图时文字区最大宽度 46%，标题用 `clamp(3.4375rem, 4.6vw, 4.375rem)`，字距 .08em。题图默认宽 69%，有物 `.workshop` 为 64%，芦苇 `.reeds` 为 49%。≤620 时有图标题通常 2.75rem，芦苇版 2.125rem，文字区也有单独放宽。

**只调「有物」右侧水墨**　先改刊头的 `.workshop :global(.ink-art)`。想让所有题图边缘更柔和，才看 `InkArt` 的共同蒙版。行迹侧图、文章目录芦苇、首页小舟在各自容器里另行定位。

[InkArt](../../src/components/InkArt.astro) 负责题图的呈现。[题图索引与滤镜](../foundations/colors.md#纸纹图像和滤镜分别处理)列出各图的使用场景。注意[行迹](../pages/about.md)侧栏与[阅读页](../pages/reading.md)目录的例外。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
