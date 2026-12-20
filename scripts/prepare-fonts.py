"""Regenerate the local WOFF2 caches after changing titles. No build-time Python dependency.
Run after npm ci and npm run build: uv run --with 'fonttools[woff]==4.69.1' scripts/prepare-fonts.py
"""
from pathlib import Path
import re
from functools import cache
from string import ascii_letters, digits

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
MODULES = ROOT / 'node_modules'
OUTPUT = ROOT / 'src/assets/fonts'


@cache
def open_font(path):
    # All source fragments are local files distributed via npm.
    return TTFont(path, recalcTimestamp=False)


def collect(files, characters, name, *, label=None):
    """Collect just the requested outlines, keeping original advances and ascenders."""
    wanted = set(map(ord, characters))
    cmap, glyphs, widths = {}, {}, {}
    files = sorted(files)
    for filename in files:
        font = open_font(filename)
        codepoints = font.getBestCmap()
        hits = (wanted - cmap.keys()) & codepoints.keys()
        if not hits:
            continue
        source = font.getGlyphSet()
        if not glyphs:
            first = font
            glyphs['.notdef'] = TTGlyphPen(None).glyph()
            widths['.notdef'] = font['hmtx']['.notdef']
        for cp in sorted(hits):
            key = f'uni{cp:04X}'
            cmap[cp] = key
            recorder = DecomposingRecordingPen(source)
            source[codepoints[cp]].draw(recorder)
            pen = TTGlyphPen(None)
            recorder.replay(pen)
            glyphs[key] = pen.glyph()
            widths[key] = font['hmtx'][codepoints[cp]]
        if wanted == cmap.keys():
            break

    if not cmap:
        return
    family = 'Huhuang ' + (label or name)
    fb = FontBuilder(first['head'].unitsPerEm, isTTF=True)
    fb.setupGlyphOrder(list(glyphs))
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics(widths)
    h, os = first['hhea'], first['OS/2']
    fb.setupHorizontalHeader(ascent=h.ascent, descent=h.descent, lineGap=h.lineGap)
    fb.setupOS2(sTypoAscender=os.sTypoAscender, sTypoDescender=os.sTypoDescender,
                sTypoLineGap=os.sTypoLineGap, usWinAscent=os.usWinAscent, usWinDescent=os.usWinDescent)
    fb.setupNameTable({'familyName': family, 'styleName': 'Regular',
                       'fullName': family, 'psName': family.replace(' ', '-'),
                       'copyright': first['name'].getDebugName(0),
                       'licenseDescription': 'SIL Open Font License 1.1',
                       'licenseInfoURL': 'https://openfontlicense.org/'})
    fb.setupPost()
    fb.font.flavor = 'woff2'
    fb.font.recalcTimestamp = False
    fb.font['head'].created = fb.font['head'].modified = 3786912000
    output = OUTPUT / (name + '.woff2')
    output.parent.mkdir(parents=True, exist_ok=True)
    fb.save(output)
    print(name, len(cmap), output.stat().st_size, 'fallback:', ''.join(map(chr, sorted(wanted - cmap.keys()))))


def chinese(text):
    return set(re.findall(r'[、。，：；？！《》“”「」（）·—\u4e00-\u9fff]', text))


def interface_text():
    # The production HTML includes labels rendered from data (tags, albums, timeline).
    site = ROOT / 'dist'
    if not (site / 'index.html').exists():
        raise SystemExit('Run npm run build before refreshing font caches.')
    labels = []
    for file in site.rglob('*.html'):
        if file.relative_to(site).parts[0] == 'posts':
            continue
        page = file.read_text(encoding='utf8')
        if '<main' not in page:
            continue
        # The long report uses serif for h3. Only its first two levels use the brush.
        levels = '12' if 'reports' in file.parts else '123'
        labels.extend(re.findall(rf'<h[{levels}]\b[^>]*>(.*?)</h[{levels}]>', page, re.S))
        labels.extend(re.findall(r'<a [^>]*class="btn-[^>]*>(.*?)</a>', page, re.S))
    return chinese(re.sub('<[^>]*>', '', ''.join(labels)))


def main():
    posts = {}
    for file in sorted((ROOT / 'content/posts').glob('*.md')):
        text = file.read_text(encoding='utf8')
        if not re.search(r'^draft:\s*true', text, re.M):
            posts[file.stem] = text
    published = '\n'.join(posts.values())
    titles = chinese(''.join(re.findall(r'^(?:title|cardTitle): (.+)', published, re.M)))
    fixed = chinese(
        '惚恍道之为物惟兮其中有象读观行迹卷首长文全篇一二三四五六七八九十折格论世心'
        '走出稀缺纪元当编码速度超越理解从被支配的人，到自由《德经》逸扉面板这里的文字与器物，都在持续生长。'
        '本文目录工业革命启示录关于我标签编年思想星图站内检索暮色拾音留声返回首页章节'
    )
    cover_line = '积日累思，于混沌深处，涌现秩序，映照道迹。'
    hand = chinese(
        f'有象有物行迹道德经第二十一章{cover_line}'
        '惚兮恍兮，其中有象；恍兮惚兮，其中有物。'
        '形之端倪思考与文章实之根基作品与造物全部篇格物论世观心卷首长文'
        '从智力祛魅、旧序瓦解到“无分别心”的黎明当聪明不再稀缺工业旧序求知与教育何为制度尊严与人性以手指月'
        '个母题栏目搜索星连成脉循着共同跨栏阅读查看关联草稿篇章思想标签编年全部上下一页第'
        '展卷通读全文展开章节收起接着读技术与系统思想与秩序心性与认知返回篇首'
        '体验网页原型查看产品说明看三步操作四个场景行迹与关于邮件联系订阅摘要编年标签星图留声'
    )
    brush = list((MODULES / '@chinese-fonts/ysyrxk/dist/slideyouran-Regular2_0').glob('*.woff2'))
    interface = interface_text()
    collect(brush, fixed, 'Brush')
    collect(brush, interface - fixed - titles, 'Interface')
    collect(brush, titles - fixed, 'Titles')
    latin = MODULES / '@fontsource/caveat-brush/files/caveat-brush-latin-400-normal.woff2'
    collect([latin], ascii_letters + digits + ' ./&+-:#()', 'Latin')
    wenkai = list((MODULES / 'lxgw-wenkai-webfont/files').glob('*regular*.woff2'))
    # 卷首目录只在有象列表页展示，首页只保留阅读入口。
    index = (ROOT / 'dist/posts/index.html').read_text(encoding='utf8')
    chapters = re.findall(r'<a [^>]*data-section-id=[^>]*>(.*?)</a>', index, re.S)
    collect(wenkai, hand | chinese('专题研报读完整研报从头读' + ''.join(chapters)), 'Hand')
    for slug, text in posts.items():
        headings = chinese(''.join(re.findall(r'^(?:title: |## )(.+)', text, re.M)))
        quotes = chinese(''.join(re.findall(r'^> (.+)', text, re.M)))
        collect(brush, headings - fixed, 'articles/' + slug, label='Heading')
        collect(wenkai, quotes - hand, 'quotes/' + slug, label='Quotation')
    collect((MODULES / '@fontsource/ma-shan-zheng/files').glob('*400-normal.woff2'), '惚恍' + cover_line, 'Seal')


if __name__ == '__main__':
    main()
