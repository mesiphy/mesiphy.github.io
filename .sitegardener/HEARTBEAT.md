# HEARTBEAT.md · 主动巡检清单与静默告警契约

本文件定义 SiteGardener 在 GitHub Actions 中的定期巡检项目、静默返回 `HEARTBEAT_OK` 的判定条件与升级上报阈值。核心原则是**有真实异常才发声，站点健康则静默留档**，避免无意义的泛化推送打扰。

## 1. 巡检调度

- **自动周期**：每周日 `01:00 UTC`（北京时间周日 `09:00`），由 `.github/workflows/sitegardener-patrol.yml` 触发。
- **手动按需**：支持在 GitHub Actions 页面通过 `workflow_dispatch` 手动触发；仅在勾选 `force_report: true` 时强制执行远端上报。
- **运行约束**：全程零修改仓库源文件，不自动提交、不自动推送 `main` 分支。

## 2. 主动巡检清单

每次巡检按以下顺序执行确定性核验：

1. **类型与单元测试门禁**：`npm run check`（Astro / TypeScript / frontmatter Schema 校验）与 `npm test`（目录、搜索、星图、留声、SiteGardener Harness 与契约回归测试）。
2. **完整构建与站内校验**：`npm run build`（Astro 静态构建 + Pagefind 中文索引）与 `npm run check:site`（主域名 `https://tzujan.me`、RSS、Sitemap、草稿隔离、连载导航、站内链接与 H2 锚点全量检查）。
3. **文章基线与长期品味体检**：运行 `scripts/sitegardener-audit.mjs --json`，同步加载 `.sitegardener/GUARDRAILS.json` 与 `.sitegardener/LESSONS.md`，复核 `content/posts/*.md` 的站内链接、旧站主域名、三脉枚举、摘要、常见笔误与离线 AI 味回测；同时以纯 `info` 级（不扣分、不告警）核查跨栏母题标签受控词表偏离、`description` 65–100 字参考区间及正文未豁免的中文感叹号/弯引号提示。
4. **留声目录体检**：校验 `content/albums/*.md` 与 `content/music/*.md` 的 `neteaseId` 字符串格式、同专辑 `trackNumber` 唯一性、已发布单曲所属专辑状态及 `embed: true` 核验提醒。
5. **本地静态媒体体检**：核验文章、留声、首页配置与项目配置引用的 `/posts/*`、`/music/*`、`/projects/*`、`/home/*` 实体文件是否完整存在于 `public/`。
6. **首页策展与项目资产体检**：核验 `src/home.config.ts` 卷首指向已发布文章、`src/data/projects.ts` 双主题封面与多场景图及详情路由完好。
7. **离线字体子集缓存体检**：比对 `src/assets/fonts/articles/`、`src/assets/fonts/quotes/` 与已发布文章列表，识别缺失缓存或删文残留的孤儿 `.woff2`。
8. **外部死链与文档同步检查**：基于构建产物 `dist/**/*.html` 运行 `lychee` 扫描外部链接，放行已知防爬或限流状态（HTTP 403 / 429），精准捕获真实 404 / 410 / 5xx / DNS / TLS 死链；同时以 `info` 级检查 `WEBSITE-UPDATES.md` 与 `README.md` 的模块文档同步状态。

## 3. 静默条件（`HEARTBEAT_OK`）

在定时巡检中，同时满足以下全部条件时视为站点健康：

- `audit.summary.errors === 0`
- `audit.summary.warnings === 0`
- `externalLinks.brokenCount === 0`
- 未勾选 `force_report`

满足上述条件时：

- **严禁向 Worker `/api/sitegardener/patrol` 发送告警请求**；
- 仅在工作流日志打印 `HEARTBEAT_OK`，并在 `$GITHUB_STEP_SUMMARY` 输出简洁的巡检记录表；
- 纯 `info` 级提示（如待评估草稿、品味参考提示、文档同步建议、`embed: true` 人工自查备注）绝不触发告警升级。

## 4. 升级告警阈值与上报规范

满足任一升级条件时，才向 Worker `/api/sitegardener/patrol` 发送 **1 次**带 HMAC-SHA256 签名（`x-patrol-signature`）与防重放时间戳（`x-patrol-timestamp`）的 POST 上报：

- **P0 阻断异常（`errors > 0`）**：站内死链、旧站主域名残留、Schema 非法、缺失已发布媒体、留声专辑引用断裂、首页卷首失效、项目资产缺失。
- **P1 退化警示（`warnings > 0` 或 `brokenExternalLinks > 0`）**：文章摘要缺失、疑似笔误、摘要命中禁用 AI/流程腔、离线字体缓存缺失或孤儿文件、真实外部死链（404 / 失效）。
- **人工强制演练（`force_report === true`）**：站主手动触发并显式请求同步当前巡检快照。

若仓库尚未配置 `SITEGARDENER_PATROL_URL` 或 `SITEGARDENER_PATROL_SECRET`，巡检流程正常完成并在 GitHub Actions Summary 完整保留发现清单，不制造误报失败。
