# 动效与交互

主站的过渡变量来自 [global.css](../../src/styles/global.css)。实际生效的时长还可能来自 [BaseLayout](../../src/layouts/BaseLayout.astro) 或页面组件。

| 变量 | 当前值 | 用途 |
| --- | --- | --- |
| `--dur-fast` | `180ms` | 链接颜色、箭头和短反馈 |
| `--dur-mid` | `380ms` | 顶栏和首屏入口的文字颜色 |
| `--dur-reveal` | `650ms` | 渐显的候选值。看组件是否实际引用 |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | 先快后慢的缓动曲线 |

- **键盘与读屏。** 当前全局 `:focus-visible` 为 2px 强调色轮廓、向外偏移 3px。保留链接与按钮的自然语义、图标按钮名称、当前项、可感知的反馈和逃离弹层的路径。检查聚焦时轮廓有没有被 `overflow` 截掉。仅靠悬停才出现的功能还要能用键盘和触屏操作。
- **动效。** 组件可单独定义时长。根页面转场 240ms，内页顶栏淡入 900ms，聚焦时取消等待。首页顶栏和底部入口随[六秒入场](../pages/home.md#六秒入场)的题字同步显现。改动后测系统减少动态效果模式，确认内容无需等动画结束即可使用。
- **跨页切换。** 主站有 Astro `ClientRouter`。新页面的初始化看 `astro:page-load`，清理看 `astro:before-swap`、`AbortController` 或自定义元素的断开回调。检索弹窗用 `transition:persist`，作品标题和首图用配对的 `transition:name`。从首页进内页再返回两次，检查是否多次绑定、重复弹窗、残留滚动锁或丢失当前项。
- **反馈与退路。** 图片缺失时仍有可读信息，复制失败应反馈，搜索不可用时可通过栏目找文。脚本关闭后不应留下一排点不动的增强控件。触屏检查实际热区和间距，常见控件以 44px 为参考，当前小屏顶栏有更窄的例外。

检索、图片和目录弹层见[弹窗与灯箱](../components/overlays.md)。[Arrow](../../src/components/Arrow.astro) 以当前文字色描边，站内向右、外部样式斜向上。箭头的位置动画由使用它的组件控制。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
