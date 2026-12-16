// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { satteri } from '@astrojs/markdown-satteri';
import satteriDiagrams from './src/plugins/satteri-diagrams.mjs';
import satteriPublicImages from './src/plugins/satteri-public-images.mjs';
import satteriCredits from './src/plugins/satteri-credits.mjs';

// 纯静态跳转页可同时用于 GitHub Pages 和 Cloudflare 静态托管。
const commonRedirects = {
  '/writing/': '/posts/',
  '/knowledge/': '/lunshi/',
  '/huhuang/': '/guanxin/',
  '/ai/': '/gewu/',
  '/categories/knowledge/': '/lunshi/',
  '/categories/tech/': '/posts/',
  '/categories/ai-product/': '/gewu/',
  '/categories/huxi-huangxi/': '/guanxin/',
  '/posts/enterprise-ai-interaction-report/': '/reports/enterprise-ai-interaction/',
  '/music/albums/douyin-rebo/': '/music/albums/dusk-notes/',
};

// 旧文章转为草稿后，开发时仍需从原地址打开。正式发布仍照顾旧链接。
export const redirects = {
  ...commonRedirects,
  '/posts/emotion-model-training/': '/posts/how-disposition-forms/',
};

// 用户站（仓库名 mesiphy.github.io）部署在域名根路径，因此不需要配置 base。
// 如果将来改成项目仓库（例如 /blog/），必须同时设置 base，否则全站资源 404。
export default defineConfig({
  site: 'https://tzujan.me',
  integrations: [
    {
      name: 'post-redirects',
      hooks: {
        'astro:config:setup'({ command, updateConfig }) {
          updateConfig({ redirects: command === 'dev' ? commonRedirects : redirects });
        },
      },
    },
    sitemap({ filter: (page) => !(new URL(page).pathname in redirects) }),
  ],
  markdown: {
    processor: satteri({
      mdastPlugins: [
        satteriDiagrams({ server: process.env.KROKI_BASE_URL ?? 'https://kroki.io' }),
      ],
      hastPlugins: [
        satteriPublicImages(),
        satteriCredits(),
      ],
    }),
    shikiConfig: {
      themes: {
        light: 'github-light',
        dark: 'github-dark-dimmed',
      },
      defaultColor: false,
      wrap: true,
    },
  },
});
