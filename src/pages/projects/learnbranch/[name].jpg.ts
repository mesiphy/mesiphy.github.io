import type { APIRoute } from 'astro';
import { readFile } from 'node:fs/promises';

// 旧链接下的原件实际为 JPEG。构建时输出匹配 MIME 的路径，同时保留已分享的 .png 地址。
export function getStaticPaths() {
  return ['workspace', 'create-branch', 'graph-legend', 'markdown-review'].map((name) => ({ params: { name } }));
}

export const GET: APIRoute = async ({ params }) => {
  const file = await readFile(`public/projects/learnbranch/${params.name}.png`);
  return new Response(new Uint8Array(file), { headers: { 'Content-Type': 'image/jpeg' } });
};
