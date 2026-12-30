import type { APIContext } from 'astro';
import {
  CATEGORIES,
  SITE_AUTHOR,
  SITE_DESCRIPTION,
  SITE_MOTTO,
  SITE_TITLE,
  SITE_URL,
} from '../consts';
import { enterpriseAI } from '../data/enterprise-ai';
import { PROJECTS } from '../data/projects';
import { HOME } from '../home.config';
import { selectHomePosts } from '../lib/featured';
import { getPosts, groupByCategory, isoDate, postUrl } from '../lib/posts';

export const prerender = true;

function absoluteUrl(base: URL, pathname: string): string {
  return new URL(pathname, base).toString();
}

// YAML 的多行摘要也要保持每篇一个 Markdown 列表项。
const inline = (value: string) => value.replace(/\s*[\r\n]+\s*/g, ' ').trim();

export async function GET(context: APIContext) {
  const siteBase = context.site ?? new URL(SITE_URL);
  // 开发时 getPosts 也返回草稿，公开索引始终只取已发布文章。
  const publicPosts = (await getPosts()).filter(post => !post.data.draft);
  const { featured, recommended } = selectHomePosts(publicPosts, HOME);
  const grouped = groupByCategory(publicPosts);

  const lines: string[] = [
    `# ${SITE_TITLE} (${siteBase.host})`,
    '',
    `> ${SITE_DESCRIPTION} ${SITE_MOTTO}`,
    '',
    `本站为 ${SITE_AUTHOR} 的个人静态站点，以「有象」（思考与文章）、「有物」（作品与造物）、「行迹」（自述与关于）和「留声」（音乐手记）组织内容。公开文章共 ${publicPosts.length} 篇，按问题域归入三脉：${CATEGORIES.map((c) => `${c.name}（${c.subtitle}）`).join('、')}。以下仅列出已公开发布的页面，未公开草稿不在此列。`,
    '',
  ];

  if (featured) lines.push('## 首页选读', '');
  for (const [role, post] of [['卷首长文', featured], ['首页推荐', recommended]] as const) {
    if (!post) continue;
    lines.push(
      `- [${role} · ${inline(post.data.title)}](${absoluteUrl(siteBase, postUrl(post))}): ${inline(post.data.description)}（${post.data.category}，${isoDate(post.data.date)}）`,
    );
  }

  lines.push(
    '', '## 专题研报', '',
    `- [专题研报 · ${enterpriseAI.title}](${absoluteUrl(siteBase, enterpriseAI.href)}): ${enterpriseAI.lead.join(' ')}`,
    `- [专题研报附录 · 人机交互验收单（Markdown）](${absoluteUrl(siteBase, '/reports/human-ai-interaction-checklist.md')}): 可直接下载复用的交互对比与验收清单。`,
    '',
  );

  for (const { category, posts } of grouped) {
    lines.push(
      `## 有象 · ${category.name}（${category.subtitle}）`,
      '',
      `> ${category.description} 栏目页：${absoluteUrl(siteBase, category.href)}`,
      '',
    );

    for (const post of posts) {
      const metaParts = [isoDate(post.data.date)];
      if (post.data.updated) {
        metaParts.push(`修订 ${isoDate(post.data.updated)}`);
      }
      if (post.data.series) {
        metaParts.push(`连载：${post.data.series}`);
      }
      lines.push(
        `- [${inline(post.data.title)}](${absoluteUrl(siteBase, postUrl(post))}): ${inline(post.data.description)}（${metaParts.join('；')}）`,
      );
    }

    lines.push('');
  }

  lines.push('## 有物（作品与造物）', '');
  for (const project of PROJECTS) {
    const extra =
      project.action.href !== project.href
        ? `；${project.action.label}：${absoluteUrl(siteBase, project.action.href)}`
        : '';
    lines.push(
      `- [${project.name}](${absoluteUrl(siteBase, project.href)}): ${project.tagline}（${project.platform}，${project.status}${extra}）`,
    );
  }
  lines.push('');

  lines.push(
    '## 站点维护与辅助入口',
    '',
    `- [SiteGardener](${absoluteUrl(siteBase, '/sitegardener/')}): 基于目标工程（Goal Engineering）的个人站持续维护 Agent 工作台，涵盖确定性护栏校验、Patch-First 修订与独立 AI 味审校提醒。`,
    `- [有象 · 全部文章与文章脉络](${absoluteUrl(siteBase, '/posts/')}): 全部公开文章列表与基于连载/母题标签的关系图。`,
    `- [思想星图](${absoluteUrl(siteBase, '/graph/')}): 按三脉与跨栏母题标签浏览站内文章关联。`,
    `- [有物 · 作品总览](${absoluteUrl(siteBase, '/projects/')}): 个人桌面效率工具与原型作品集。`,
    `- [留声](${absoluteUrl(siteBase, '/music/')}): 音乐收藏、专辑与听后手记。`,
    `- [行迹与关于](${absoluteUrl(siteBase, '/about/')}): 站主自述、站内足迹与联系方式。`,
    `- [编年归档](${absoluteUrl(siteBase, '/archive/')}): 按年份浏览全部公开文章。`,
    `- [标签索引](${absoluteUrl(siteBase, '/tags/')}): 按跨栏母题标签检索文章。`,
    `- [RSS 订阅](${absoluteUrl(siteBase, '/rss.xml')}): 全部公开文章的 RSS 2.0 订阅源。`,
    `- [站点地图](${absoluteUrl(siteBase, '/sitemap-index.xml')}): 全站公开页面 Sitemap 索引。`,
    '',
  );

  return new Response(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
}
