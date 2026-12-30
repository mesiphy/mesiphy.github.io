# 企业 AI 研报

[研报页](../../src/pages/reports/enterprise-ai-interaction.astro) 使用主站外框，正文布局、筛选、阅读进度、移动目录、SVG 灯箱和打印规则都在独立实现中。想统一研报和普通文章的文字，先把两者的计算样式并排比较。

| 部位 | 实现与边界 | 验收动作 |
| --- | --- | --- |
| 目录与主栏 | 双栏时正文上限 735px，侧栏至少 230px，吸附上距 1.25rem。≤65rem 为单栏与悬浮目录按钮，正文随版心。脚本也查 65rem | 跨过断点，检查弹层关闭、章节高亮、滚动位置。核对 [tocItems](../../src/data/enterprise-ai.ts) 与手写章节 ID |
| 分类色与筛选 | `.report-page` 的 `--r-signal`、`--r-scaffold`、`--r-noise`、`--r-dual` 是研报局部颜色 | 先筛选一类，再从目录跳到被隐藏的项目，确认恢复显示和筛选计数 |
| 图表 | [ReportFigure](../../src/components/reports/ReportFigure.astro) 管标题、图框、来源与放大入口。图形在 [ChartsPart1](../../src/components/reports/enterprise-ai/ChartsPart1.astro)、[ChartsPart2](../../src/components/reports/enterprise-ai/ChartsPart2.astro) | ≤68rem 允许图框内横滚，最小宽度默认 640px，可单图覆盖。图中标注、图例和来源不能被裁掉 |
| SVG 灯箱 | 适应、1.6×、2.2×。宽度 ≤680px 初开为 1.6× | 鼠标、Enter、空格打开，切换倍率、滚动、关闭，再开另一张图 |
| 打印 | A4，上下页边距 12mm、左右 14mm，隐藏浮动操作与目录等界面 | 从有筛选的状态打开打印预览，确认被筛掉的内容重新出现，图表完整，标题和首段不意外分离 |

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
