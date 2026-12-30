// Regenerate after updating the plugin. The site serves the checked-in static assets
// without fetching DSH, installing a second framework, or running a model service.
// Run npm ci in branchlearning-dsh, then:
// node scripts/learnbranch-demo/build.mjs /path/to/branchlearning-dsh
import { createRequire } from 'node:module';
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

if (!process.argv[2]) throw Error('Pass the path to the LearnBranch plugin checkout.');
const plugin = resolve(process.argv[2]);
const source = import.meta.dirname;
const dest = resolve(source, '../../public/projects/learnbranch/prototype');
const read = path => readFileSync(path, 'utf8');
const meta = JSON.parse(read(join(plugin, 'package.json')));
if (meta.name !== 'dsh-learnbranch') throw Error('Unexpected plugin.');
const { build, transform } = createRequire(join(plugin, 'package.json'))('esbuild');
const banner = '/*! LearnBranch ' + meta.version + ' · MIT · See LICENSES.txt · Source: scripts/learnbranch-demo */';
const output = await build({
  absWorkingDir: plugin, entryPoints: [join(source, 'browser.jsx')], bundle: true, write: false,
  format: 'esm', platform: 'browser', target: 'es2022', jsx: 'automatic', minify: true, metafile: true,
  nodePaths: [join(plugin, 'node_modules')], alias: {
    learnbranch: join(plugin, 'src'),
    zod: join(plugin, 'node_modules/zod'),
  },
  // Keep the native canvas layout in the same tab as the rest of the demo.
  define: { 'process.env.NODE_ENV': '"production"', localStorage: 'sessionStorage' },
  banner: { js: banner },
});
const files = ['learnbranch', 'canvas', 'notes'].map(key => join(plugin, 'src/client/styles', key + '.css'));
const css = await transform([...files, join(source, 'demo.css')].map(read).join('\n'), { loader: 'css', minify: true });
const packages = new Map([[meta.name, plugin]]);
for (const [path, info] of Object.entries(Object.values(output.metafile.outputs)[0].inputs)) {
  if (!info.bytesInOutput || !path.includes('node_modules/')) continue;
  let dir = dirname(resolve(plugin, path));
  while (dir !== dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      const { name, version } = JSON.parse(read(manifest));
      if (name && version) { packages.set(name + '@' + version, dir); break; }
    }
    dir = dirname(dir);
  }
}
const licenses = [];
for (const [name, dir] of [...packages].sort(([a], [b]) => a < b ? -1 : 1)) {
  const file = readdirSync(dir).find(k => /^(license|licence|copying)(\.(md|txt))?$/i.test(k));
  if (!file) throw Error('Missing license in ' + basename(dir));
  licenses.push(name + '\n\n' + read(join(dir, file)).trim());
}
// Drop trailing whitespace in the bundled graph library's inline shaders.
const bundle = output.outputFiles[0].text.replace(/[ \t]+$/gm, '');
writeFileSync(join(dest, 'app.js'), bundle);
writeFileSync(join(dest, 'styles.css'), banner + '\n' + css.code);
writeFileSync(join(dest, 'LICENSES.txt'), licenses.join('\n\n----\n\n').replace(/[ \t]+$/gm, '') + '\n');
console.log('Bundled LearnBranch', meta.version, packages.size, 'license notices.', gzipSync(bundle).length, 'bytes gzipped.');
