# 有象、分类、编年与标签

## 四种找文章的办法

| 入口 | 组成与用途 | 容易漏掉的变化 |
| --- | --- | --- |
| [有象](../../src/pages/posts/index.astro) `/posts/` | [WritingIndex](../../src/components/WritingIndex.astro) + [分类筛选](../../src/components/CategoryPills.astro) + 紧凑卷首 + 普通文章行 + [分页](../../src/components/Pagination.astro) | 每页容量见下表，第一页卷首占一个名额。[后续分页](../../src/pages/posts/page/%5Bpage%5D.astro) 不再重复卷首，脉络入口回到第一页的 `#map`。 |
| [三脉](../../src/pages/%5Bcategory%5D.astro) `/gewu/`、`/lunshi/`、`/guanxin/` | 同一刊头框架，列表首列改显示阅读分钟数 | 格物另有专题研报和通往「有物」的入口。用真实研报路径，避免回到旧导读。 |
| [编年](../../src/pages/archive.astro) `/archive/` | 按年月分组，左侧月份吸附，右侧日期、题名、栏目 | 月份链接形如 `#month-YYYY-MM`。≤700px 月份导航移到上方，观察当前月份随滚动切换。 |
| [标签](../../src/components/TagIndex.astro) [`/tags/`](../../src/pages/tags/index.astro)、[`/tags/<tag>/`](../../src/pages/tags/%5Btag%5D.astro) | 侧栏选母题，右侧为匹配文章。根路径初选标签集合的首项 | 标签会编码进 URL。≤700px 移到上方，内容宽度还决定文章行如何重排。 |

**筛选与导航**　分类是有真实地址的链接。「全部、格物、论世、观心」以文字、上标计数、选中下划线区分，当前项加粗并使用强调色。≤620px 隐藏上标，链接的可访问名称仍含篇数。「编年、标签、星图」属于另一路浏览方式。改筛选视觉时，保留键盘访问、地址和当前项标识。翻页时只显示可用方向，保留页码的位置。

| 分页配置 | 当前值 |
| --- | --- |
| `PAGE_SIZE` | `8` |

[分页与导航配置](../../src/consts.ts) · [普通行与紧凑卷首](../components/cards.md#文章行与紧凑卷首) · [首页选文](home.md#选文与显示名) · [文章脉络](graph.md) · [目录与接读](reading.md#目录与接读)

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
