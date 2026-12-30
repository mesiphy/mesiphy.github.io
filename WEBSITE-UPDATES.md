# 网站更新指南（Agent）
> 调整页面前先读[项目指令](AGENTS.md)和[设计手册索引](design/README.md)，按画面查相关规范。设计变化后按[维护流程](design/maintenance/workflow.md)同步，运行 `npm run check:design`。

本站为 Astro 静态网站。以下路径均相对项目根目录；修改源文件，不修改 `dist/`。字段规则以 `src/content.config.ts` 为准。主导航的有象、有物、行迹分别通往 `/posts/`、`/projects/`、`/about/`；首页湖景占满首屏，「读有象」和「观有物」分别使用页内链接 `#thoughts` 和 `#works`。继续向下滚动可浏览卷首、推荐文章、三脉近作、作品和联系入口。页脚提供编年、标签、留声、星图、RSS 与 GitHub，链接配置在 `src/consts.ts`。

## 1. 新增或修改文章

发文、改题、转草稿和更换首页选文都按[内容发布与关联更新](design/maintenance/publishing.md)执行。先用 `npm run content:impact` 查受影响的入口，复核正文与摘要的意思，再构建并核对实际输出。

在 `content/posts/` 新建 `小写英文-连字符.md`，或直接编辑现有文件：

```markdown
---
title: 文章标题
date: 2026-09-22
description: 一两句话概括内容。
category: 格物
series: 专题或连载名（可选）
tags: [系统与反馈]
draft: false
---

Markdown 正文。
```

- `category` 只能填 `格物`（技术与系统）、`论世`（思想与秩序）、`观心`（心性与认知）；日期填写实际日期。
- `series` 为可选字段，用于标记多篇连载（如 `工业革命启示录`），与跨栏母题 `tags` 解耦。
- 修改文章时复核 `description`、`cardLead`、`cardTitle` 和卷首专用导语，改正不再切题的内容。显著修订增加 `updated: YYYY-MM-DD`，保留原 `date`。已发布文件名决定 `/posts/<文件名>/` 地址，避免改名。
- 二级标题用于目录、章节直链和接读。改动标题后，一并检查其他文章中指向该章的链接。若只想缩短目录显示，可在 `src/lib/reading.ts` 添加简写，保留原有锚点。
- 正文图片放 `public/`，引用如 `![说明](/图片名.png)`。`draft: true` 仅开发预览可见。

发布后，文章会出现在有象与所属栏目（`/gewu/`、`/lunshi/`、`/guanxin/`；旧地址 `/ai/`、`/knowledge/`、`/huhuang/` 已配置静态重定向）。入口分流处展示「格物 · 技术与系统」「论世 · 思想与秩序」「观心 · 心性与认知」，卡片与尾签展示二字正名。构建会同时更新编年、标签、RSS、思想星图和搜索索引。

## 2. 更新项目、行迹、星图与双主题

| 更新内容 | 修改位置与效果 |
| --- | --- |
| 卷首、推荐与近作 | 在 `src/home.config.ts` 用 `featured` 和 `recommended` 指定两篇不同的已发布文章。排除这两篇后再选各栏最新一篇。核对[字段与展示位置](design/maintenance/publishing.md#字段与展示位置)，包括推荐链接的悬停文字。 |
| 有物卡片 | 编辑 `src/data/projects.ts` 的 `PROJECTS`，摘要、详情页链接和双主题封面同时更新到首页和 `/projects/`。案例正文在 `src/pages/projects/`。 |
| 行迹 | 编辑 `src/pages/about.astro` 中的自述与名片简介；在 `src/consts.ts` 的 `PUBLIC_EMAIL` 填入公开邮箱后，名片底部会自动显示默认收起的邮件联系与一键复制按钮。 |
| 思想星图 | `/graph/` 默认使用构建期 SVG，更新文章日期、栏目或标签即可改变节点或连线。需要手绘图时，以 `knowledge-graph-<栏目slug>.<扩展名>` 放进 `src/assets/graph/`，下次构建会优先展示已有图片。 |
| 主题 | 先核对 `src/consts.ts` 的 `ENABLE_DUSK_THEME`。当前值、配色和恢复切换的步骤见[颜色与纸面](design/foundations/colors.md)。 |
| 首页湖畔 | 在 `src/home.config.ts` 更新实际使用的图片，取景和题跋位置由 `Cover.astro` 控制。参见[底图与题跋对照](design/pages/home.md#首页湖景)。 |
| 留声封面与纸面 | 先分清单曲封面、专辑封面和页面底色。改动位置及回退见[留声规范](design/pages/music.md)。 |
| 长期规则与契约 | 编辑 `.sitegardener/` 下的 `GOAL.md`、`SOUL.md`、`LESSONS.md`、`GUARDRAILS.json` 与 `HEARTBEAT.md`。新规则入库前须经全站已发布文章黄金回归检验（0 误伤），并与 `/sitegardener/` 工作台及 `scripts/sitegardener-audit.mjs` 自动同步。 |
| Agent 公开索引 | `/llms.txt` 从公开文章生成。「首页选读」列出卷首与推荐，「专题研报」单列。三脉分组仍收录完整公开文章。 |

## 3. 曲目、专辑介绍与封面

- 单曲：编辑 `content/music/<id>.md`；专辑：编辑 `content/albums/<id>.md`。顶部元数据控制名称等信息，Markdown 正文就是介绍或感想。
- 将封面放入 `public/music/`，在对应文件顶部的 `---` 区域设置 `cover: /music/图片名.webp`；也支持 HTTPS 图片地址。推荐方形 JPG、PNG 或 WebP。
- 单曲未填 `cover` 时继承专辑封面；均未填写或图片加载失败时显示文字封面。卡片与对应详情页共用此配置。
- 新增内容可复制 `content/music/example-track-one.md`、`content/albums/example-album.md` 并改用新的小写英文连字符文件名。单曲 `album` 指向专辑文件名（不含 `.md`），`trackNumber` 为专辑内不重复的正整数。
- 单曲 `neteaseId` 填真实网易云歌曲链接 `song?id=` 后的数字，并用引号包围；`embed` 默认保持 `false`，确认官方外链可播放后再开启。
- 发布歌曲时，歌曲及所属专辑均须 `draft: false`。地址分别为 `/music/<id>/`、`/music/albums/<id>/`。

## 4. 检查与发布

1. 运行 `npm run dev`，检查内容、桌面与手机布局及当前启用的主题。此时站内检索显示构建提示。
2. 依次运行 `npm run check`、`npm test`、`npm run build`、`npm run check:site` 与 `npm run audit:sitegardener`。Astro 生成 `dist/llms.txt`，随后生成 `dist/pagefind/`。全站检查包含 `npm run check:content` 的核对。巡检另查选文、资产、字体缓存和长期品味提示。
3. 用 `npm run preview` 打开首页，按 `⌘K` / `Ctrl+K` 或点击放大镜。分别搜索「LearnBranch」「尽物之性」和「中庸 朱熹」，检查摘录和章节跳转。再检查独立入口 `/search/`、中途返回列表接读、读完清除书签及星图。草稿仅在开发预览可见。
4. 按用户要求提交相关源文件与图片。推送到 `main` 后，GitHub Actions 会自动部署 GitHub Pages。
