// 只读比较发文前后，旧版本只解析字面量，不执行历史脚本。
import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { CATEGORIES } from '../src/consts.ts';
import { HOME, FEATURED_LEADS } from '../src/home.config.ts';
import { selectHomePosts } from '../src/lib/featured.ts';
import { frontmatter } from './site-files.mjs';

const configPath = 'src/home.config.ts';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const slug = file => file.replaceAll('\\', '/').split('/').at(-1).slice(0, -3);

function pastConfig(source) {
  const tree = ts.createSourceFile(configPath, source, ts.ScriptTarget.Latest);
  const selection = {};
  const leads = {};
  for (const stmt of tree.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      const name = decl.name.getText(tree);
      let obj = decl.initializer;
      if (obj && ts.isAsExpression(obj)) obj = obj.expression;
      if (!obj || !ts.isObjectLiteralExpression(obj)) continue;
      for (const p of obj.properties) {
        if (!ts.isPropertyAssignment(p)) continue;
        const key = p.name.text;
        if (name === 'HOME' && ['featured', 'recommended'].includes(key) && ts.isStringLiteralLike(p.initializer)) {
          selection[key] = p.initializer.text;
        }
        if (name === 'FEATURED_LEADS' && ts.isArrayLiteralExpression(p.initializer)) {
          leads[key] = p.initializer.elements.map(e => e.text);
        }
      }
    }
  }
  return { selection, leads };
}

function snapshot(ref) {
  const read = file => ref ? git('show', ref + ':' + file) : readFileSync(file, 'utf8');
  const files = ref
    ? git('ls-tree', '-rz', '--name-only', ref, '--', 'content/posts/', configPath).split('\0')
    : globSync('content/posts/*.md');
  const posts = new Map();
  for (const file of files.filter(file => file.endsWith('.md'))) {
    const raw = read(file);
    posts.set(slug(file), { id: slug(file), data: frontmatter(raw, file), raw });
  }
  if (!ref) return { posts, selection: HOME, leads: FEATURED_LEADS };
  return { posts, ...pastConfig(files.includes(configPath) ? read(configPath) : '') };
}

function slots({ posts, selection }) {
  const live = [...posts.values()].filter(p => !p.data.draft)
    .sort((a, b) => Date.parse(b.data.date) - Date.parse(a.data.date) || a.id.localeCompare(b.id));
  const { featured, recommended, recent } = selectHomePosts(live, selection);
  return new Map([
    ['卷首', featured?.id], ['首页推荐', recommended?.id],
    ...CATEGORIES.map(c => [c.name + '近作', recent.find(p => p.data.category === c.name)?.id]),
  ]);
}

export function contentImpact(before, after, requested = []) {
  const notes = [];
  const checks = new Set();
  const explicit = new Set(requested.filter(file => file.endsWith('.md')).map(slug));
  const ids = new Set([...before.posts.keys(), ...after.posts.keys(), ...explicit]);
  const touched = new Set();
  const showSelection = requested.includes(configPath);
  const changedConfig = ['featured', 'recommended'].some(k => before.selection[k] !== after.selection[k]);
  for (const id of ids) {
    const a = before.posts.get(id);
    const b = after.posts.get(id);
    const leadChanged = !isDeepStrictEqual(before.leads[id], after.leads[id]);
    const selected = [before, after].some(({ selection }) => id === selection.featured || id === selection.recommended);
    if (requested.length && !explicit.has(id) && !(showSelection && (selected || leadChanged))) continue;
    if (!requested.length && a?.raw === b?.raw && !leadChanged && !(changedConfig && selected)) continue;
    touched.add(id);
    if (!a && !b) {
      notes.push(id + ' · 未找到原稿，请核对路径');
      continue;
    }
    const status = !b ? '移除' : !a ? (b.data.draft ? '新草稿' : '新增公开文章')
      : a.data.draft && !b.data.draft ? '转公开' : !a.data.draft && b.data.draft ? '转草稿'
      : a.raw !== b.raw ? '修订' : '核对';
    const fields = Object.keys({ ...a?.data, ...b?.data })
      .filter(key => !isDeepStrictEqual(a?.data[key], b?.data[key]));
    if (leadChanged) fields.push('FEATURED_LEADS');
    notes.push(`${status} · content/posts/${id}.md${fields.length ? ' · ' + fields.join('、') : ''}`);
    if (a && b && !a.data.draft && fields.includes('date')) notes.push('  原发布日期变动，请保留 date，显著修订用 updated。');
    if (b && !b.data.draft) {
      notes.push(`  /posts/${id}/ · ${b.data.category} · ${b.data.title}`);
      if (before.leads[id] || after.leads[id]) notes.push('  有卷首专用导语，核对 FEATURED_LEADS 首段是否仍切题。');
      if (a && a.raw !== b.raw && !fields.includes('description')) {
        notes.push('  description 未变，请对照题意复核原摘要、短题与导读，仍准确就保留。');
      }
      checks.add('题名、description、cardTitle、cardLead、分享图、阅读时长、目录和旧章节直链、接着读');
      checks.add('新字形与标题、引文字体子集，按需复核字体缓存');
    } else {
      checks.add('草稿或撤下文章不进入公开页面、首页、搜索、订阅或索引，复核旧链接和遗留选文');
    }
    for (const post of [a, b]) {
      if (!post || post.data.draft) continue;
      const category = CATEGORIES.find(c => c.name === post.data.category);
      checks.add('栏目 ' + (category?.href ?? post.data.category) + '、同栏上下篇、标签和星图关联');
      if (post.data.series) checks.add('连载「' + post.data.series + '」的篇序、前后篇和目录');
    }
  }
  const previous = slots(before);
  for (const [role, next] of slots(after)) {
    const old = previous.get(role);
    if (requested.length && !showSelection && !explicit.has(old) && !explicit.has(next)) continue;
    if (old === next && !showSelection && !touched.has(next)) continue;
    const empty = role === '首页推荐' ? '未选文章' : '无候选';
    notes.push(`${role} · ${old === next ? '' : (old ?? empty) + ' → '}${next ?? empty}`);
    checks.add('首页卷首与有象首篇、推荐悬停导读、三脉补位与去重、原推荐的正常入口');
  }
  if (!notes.length && !showSelection && !changedConfig) return [];
  const count = state => [...state.posts.values()].filter(post => !post.data.draft).length;
  const oldCount = count(before), newCount = count(after);
  if (oldCount !== newCount) notes.unshift(`公开文章总数 · ${oldCount} → ${newCount}`);
  checks.add('首页及行迹计数、有象分页、编年、标签、脉络与星图、站点地图、Pagefind 搜索摘录');
  checks.add('页面及分享摘要、JSON-LD、RSS、llms.txt 首页选读与分类条目，复核更新指南');
  return [...notes, '待复核', ...[...checks].map(s => '  · ' + s)];
}

if (import.meta.main) {
  const args = process.argv.slice(2).map(s => s.replaceAll('\\', '/').replace(/^\.\//, ''));
  const since = args[0] === '--since';
  if (since ? args.length !== 2 : args.some(s => s !== configPath && !/^content\/posts\/[^/]+\.md$/.test(s))) {
    throw Error('请指定 content/posts/<id>.md、src/home.config.ts 或 --since <本地提交>');
  }
  const base = since ? git('rev-parse', '--verify', '--end-of-options', args[1] + '^{commit}').trim() : 'HEAD';
  const notes = contentImpact(snapshot(base), snapshot(since ? 'HEAD' : null), since ? [] : args);
  console.log(notes.length ? notes.join('\n') : '没有检测到文章或首页选文变化。可传入文章路径主动复核。');
}
