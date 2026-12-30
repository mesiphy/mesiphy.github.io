# 有物与项目详情

[有物页](../../src/pages/projects/index.astro) 和首页共用 [WorkCards](../../src/components/WorkCards.astro)。改画框、顺序、标题层级或预览时先查[两种卡片变体](../components/cards.md#作品卡片)。改项目名、封面、操作入口或场景先查 [projects.ts](../../src/data/projects.ts)。

## 产品说明页

[ProjectLayout](../../src/layouts/ProjectLayout.astro) 提供返回入口、展示区、正文插槽、其他作品和灯箱，`.project-case` 下有全局样式。[ProjectShowcase](../../src/components/ProjectShowcase.astro) 的桌面左列至少 285px，左右约 1∶2.12，间距 6.5%。≤1070px 左列下限 245px、间距 4.5%。≤900px 纵排，场景按钮改为横向且允许换行。详情截图框比例 1.48，用 `contain` 保全截图。

| [共享变量](../../src/styles/global.css) | 晨雾取值 | 使用范围 |
| --- | --- | --- |
| 截图衬底 `--project-frame-bg` | `color-mix(in srgb, var(--ink) 1.5%, transparent)` | 有物列表的封面与两款作品的详情截图。只影响画框中露出的空边。首页作品、预览灯箱和在线体验另有底色。 |

- [LearnBranch](../../src/pages/projects/learnbranch.astro) 保留四个可放大的实机截图，沿用插件原版浅色。卡片封面与场景第一图是不同资源。详情主操作为「在线体验」，源码指向 `repository`。展示区下方只保留体验边界和折叠的安装说明，点「安装说明」或直达 `#install` 可展开，核对窄屏换行及复制出的命令。
- [逸扉面板](../../src/pages/projects/effipanel.astro) 在展示区的 `views` 前额外加「工作面板」。下方另有四个场景标签页，内容与数据按顺序对应。换序时检查每一张图、说明和 `#scene-clipboard` 等直链。键盘左右、Home、End、浏览器前进后退以及无脚本顺读都要保留。
- **新增项目时的例外。** 当前 `ProjectSummary.slug` 限定两个项目，组件中有 `branch` 与另一项目的分支，包含英文名、图标、快捷键、补封面和操作文案。新增第三件作品先检查这些分支、详情路由及 [站点检查](../../scripts/check-site.mjs)，避免自动继承逸扉的内容。

## 在线体验

[LearnBranch 网页体验](../../public/projects/learnbranch/prototype/index.html) 沿用原地址，独立于主站布局。首页可直达画布，有物页的预览和详情从 `views[].label` 取名，从 `views[].scene` 取入口。进入体验页使用完整页面导航。切换场景后核对预览弹窗和详情页的链接是否都指向相同场景。

| 入口 | 路径或片段 |
| --- | --- |
| 在线体验 | `/projects/learnbranch/prototype/` |
| 知识画布 | `#canvas` |
| 分支追问 | `#branch` |
| 知识笔记 | `#notes` |
| 增量更新 | `#update` |

画布与笔记复用插件客户端。[对话和体验工具](../../scripts/learnbranch-demo/browser.jsx)、[网页样式](../../scripts/learnbranch-demo/demo.css)、[本地数据处理](../../scripts/learnbranch-demo/host.mjs)和[示例问答](../../scripts/learnbranch-demo/examples.mjs)由网站维护。示例不连接在线模型或真实知识库。标签页内可暂存、重置、下载 Markdown 和 Canvas。

上线后单独打开体验页，检查网络请求和控制台。[响应头规则](../../public/_headers)仅匹配体验页，用 `no-transform` 避免代理自动插入统计脚本。主站其他页面沿用原有设置。

改动体验功能时，在 [branchlearning-dsh](https://github.com/mesiphy/branchlearning-dsh) 源码目录安装依赖，回网站根目录运行 `node scripts/learnbranch-demo/build.mjs /path/to/branchlearning-dsh`。将[构建脚本](../../scripts/learnbranch-demo/build.mjs)生成的 [app.js](../../public/projects/learnbranch/prototype/app.js)、[styles.css](../../public/projects/learnbranch/prototype/styles.css) 和 [LICENSES.txt](../../public/projects/learnbranch/prototype/LICENSES.txt) 一起复核。常规网站构建直接使用已生成的静态文件。启动方式见[初始化配置](../../scripts/learnbranch-demo/csp.mjs)，类型检查对打包文件的排除项见 [tsconfig.json](../../tsconfig.json)。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
