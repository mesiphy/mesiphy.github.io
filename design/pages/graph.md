# 文章脉络与思想星图

| | 文章脉络 | 思想星图 |
| --- | --- | --- |
| 从哪里进 | 有象下方「文章脉络」，`/posts/#map` | 页脚或文章索引「星图」，`/graph/` |
| 要回答的问题 | 从这一篇还能读到什么 | 三个栏目中的文章如何通过母题相连 |
| 数据与布局 | [article-map.ts](../../src/lib/article-map.ts)、[note-map-view.ts](../../src/lib/note-map-view.ts) | [graph.ts](../../src/lib/graph.ts)、[star-layout.ts](../../src/lib/star-layout.ts) |
| 显示层 | [MapSwitch](../../src/components/MapSwitch.astro)、[ArticleMap](../../src/components/ArticleMap.astro)、[notebook.css](../../src/styles/notebook.css) | [图谱页](../../src/pages/graph.astro)、[StarAtlas](../../src/components/StarAtlas.astro) 和下方文章索引 |
| 关系规则 | 每篇只展示一次，同系列优先，其他按起点文章的首个共同标签归组 | 栏目内画轨迹，共同母题形成跨栏关联。宽窄画布分别排布。 |

- **文章脉络。** `#map` 显示图，`#list` 返回列表。脚本增强后选篇名会更新起点和连线，读原文另有入口。浏览器返回时尝试用历史状态恢复所选文章。无脚本时原始题名仍是文章链接。字体加载后、容器变化时连线需要重算。检查有多个标签、同连载、无关联三种情况。
- **思想星图。** 鼠标经过或键盘聚焦先预览，点星点或按空格固定关联，点篇名或按 Enter 进入文章。触屏第一次选中，第二次点同一篇进入。Esc 或点空白取消固定。≤1010px 切窄图，≤600px 再缩短图例与已选提示。改标签位置时检查边缘长题、连接端点、索引展开与「显示全部关联」。
- **手绘例外。** `src/assets/graph/` 出现匹配的栏目图片时，当前页面进入 [KnowledgeGraph](../../src/components/KnowledgeGraph.astro) 图像分支。自动星图与其索引整体让位给已找到的图，先核对[资源说明](../../src/assets/graph/README.md)和实际覆盖栏目。不要把加一张图当作只替换一个星点。

**说法示例**　「只把手机思想星图最右侧的篇名向内挪，星点和连线位置不变。文章脉络维持原样。」先查 `StarAtlas` 里的窄屏标签偏移和最大宽度，再判断是否真要改变坐标算法。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
