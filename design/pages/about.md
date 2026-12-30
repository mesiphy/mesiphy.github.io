# 行迹与联系

[行迹页](../../src/pages/about.astro) 把自述当作一封信。宽屏左列 62.2%，与右侧名片相隔 `clamp(60px, 7vw, 115px)`，≤1100px 间距改 4.4cqw。宽 ≥801px 且高 ≥700px 时，`.profile-column` 吸附在距顶 48px 的位置。≤800px 改为上下排列，署名之后是湖岸图，再到名片。

- 名片初始高度关系看 `margin-top`，滚动后停靠看 `top`，图文之间看 `.profile-column` 和 `.footsteps`。举例，「把名片吸附时的上距从 48px 试到 64px，首屏和手机顺序不动」。对照同宽的 699px 与 700px 高窗口。
- 名片简介 `bio` 还用于页面描述。若只是嫌一行太长，先调文字区宽度。首页和行迹共用 [EmailContact](../../src/components/EmailContact.astro) 和 [CopyEmail](../../src/components/CopyEmail.astro)。`PUBLIC_EMAIL` 有值时各显示一处默认收起的「邮件联系」。展开可看地址与复制，失败可手动复制，约 2.5 秒恢复提示。保留折叠与复制行为，站点检查会检查是否误加唤起邮件应用的链接。

---

[设计手册](../README.md) · [验收清单](../maintenance/checklist.md) · [同步规则](../maintenance/workflow.md)
