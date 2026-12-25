"""Regenerate local WOFF2 font subsets and unicode-range CSS after content changes.

No build-time Python dependency. Run after `npm ci` and `npm run build`:
    uv run --with 'fonttools[woff]==4.69.1' scripts/prepare-fonts.py
"""
from __future__ import annotations

from functools import cache
from pathlib import Path
import re

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
MODULES = ROOT / 'node_modules'
OUTPUT = ROOT / 'src/assets/fonts'
LAKE_FONTS_CSS = ROOT / 'src/styles/lake-fonts.css'
NOTEBOOK_FONTS_CSS = ROOT / 'src/styles/notebook-fonts.css'

FIXED_TIMESTAMP = 3786912000
CN_CHAR_RE = re.compile(r'[、。，：；？！《》“”「」『』（）·—…\u4e00-\u9fff]')

# 纯 ASCII 西文/数字与半角符号（刻意排除 U+2014 中文破折号与中文引号，交由中文字体连贯渲染）
LATIN_ASCII_UNICODES = set(range(0x0020, 0x007F)) | {0x2013, 0x2018, 0x2019}
SANS_LATIN_UNICODES = (
    set(range(0x0020, 0x007F))
    | {0x00A0, 0x00B7, 0x00D7, 0x2013, 0x2026, 0x2190, 0x2191, 0x2192, 0x2193, 0x2197, 0x2713}
)


@cache
def open_font(path: Path) -> TTFont:
    return TTFont(path, recalcTimestamp=False)


def chinese(text: str) -> set[str]:
    return set(CN_CHAR_RE.findall(text))


def format_unicode_range(codepoints: set[int]) -> str:
    """将码点集合压缩为紧凑的 CSS unicode-range 字符串。"""
    if not codepoints:
        return ''
    sorted_cps = sorted(codepoints)
    ranges: list[str] = []
    start = prev = sorted_cps[0]
    for cp in sorted_cps[1:]:
        if cp == prev + 1:
            prev = cp
        else:
            ranges.append(f'U+{start:04X}' if start == prev else f'U+{start:04X}-{prev:04X}')
            start = prev = cp
    ranges.append(f'U+{start:04X}' if start == prev else f'U+{start:04X}-{prev:04X}')
    return ', '.join(ranges)


def strip_tags(html: str) -> str:
    return re.sub(r'<[^>]*>', ' ', html)


def collect_ttf_subset(
    files: list[Path],
    characters: set[str],
    name: str,
    *,
    label: str | None = None,
    weight_class: int = 400,
    style_name: str = 'Regular',
) -> set[int]:
    """从分片 WOFF2 中提取指定字符轮廓并组装为确定性单文件 WOFF2。"""
    wanted = set(map(ord, characters))
    cmap: dict[int, str] = {}
    glyphs: dict[str, object] = {}
    widths: dict[str, tuple[int, int]] = {}
    first: TTFont | None = None

    for filename in sorted(files):
        font = open_font(filename)
        codepoints = font.getBestCmap() or {}
        hits = (wanted - cmap.keys()) & codepoints.keys()
        if not hits:
            continue
        source = font.getGlyphSet()
        if first is None:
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

    if not cmap or first is None:
        return set()

    family = 'Huhuang ' + (label or name)
    fb = FontBuilder(first['head'].unitsPerEm, isTTF=True)
    fb.setupGlyphOrder(list(glyphs))
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics(widths)
    h, os2 = first['hhea'], first['OS/2']
    fb.setupHorizontalHeader(ascent=h.ascent, descent=h.descent, lineGap=h.lineGap)
    fb.setupOS2(
        usWeightClass=weight_class,
        sTypoAscender=os2.sTypoAscender,
        sTypoDescender=os2.sTypoDescender,
        sTypoLineGap=os2.sTypoLineGap,
        usWinAscent=os2.usWinAscent,
        usWinDescent=os2.usWinDescent,
    )
    fb.setupNameTable(
        {
            'familyName': family,
            'styleName': style_name,
            'fullName': f'{family} {style_name}'.strip(),
            'psName': f'{family}-{style_name}'.replace(' ', '-'),
            'copyright': first['name'].getDebugName(0) or '',
            'licenseDescription': 'SIL Open Font License 1.1',
            'licenseInfoURL': 'https://openfontlicense.org/',
        }
    )
    fb.setupPost()
    fb.font.flavor = 'woff2'
    fb.font.recalcTimestamp = False
    fb.font['head'].created = fb.font['head'].modified = FIXED_TIMESTAMP
    output = OUTPUT / f'{name}.woff2'
    output.parent.mkdir(parents=True, exist_ok=True)
    fb.save(output)
    missing = ''.join(map(chr, sorted(wanted - cmap.keys())))
    print(f'{name:36s} glyphs={len(cmap):4d} size={output.stat().st_size:7d}B fallback={missing!r}')
    return set(cmap.keys())


def build_latin_subset(
    source_path: Path,
    unicodes: set[int],
    output_name: str,
    *,
    instance_axes: dict[str, float] | None = None,
    layout_features: list[str] | None = None,
) -> set[int]:
    """裁剪拉丁可变或静态字体为轻量 WOFF2（可选实例化为固定字重/光学尺寸）。"""
    font = TTFont(source_path, recalcTimestamp=False)
    if instance_axes:
        font = instantiateVariableFont(font, instance_axes, inplace=True)
        # 展示斜体西文作为 --font-display 的默认西文，标记为常规权重/样式防止浏览器二次倾斜
        font['OS/2'].usWeightClass = 400
        font['OS/2'].fsSelection = (font['OS/2'].fsSelection & ~0x0021) | 0x0040
        font['head'].macStyle = font['head'].macStyle & ~0x0003

    opts = Options()
    opts.flavor = 'woff2'
    opts.layout_features = layout_features or ['kern', 'liga', 'tnum', 'lnum']
    opts.hinting = False
    opts.desubroutinize = False
    opts.recalc_timestamp = False
    subsetter = Subsetter(options=opts)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)

    font.recalcTimestamp = False
    font['head'].created = font['head'].modified = FIXED_TIMESTAMP
    output = OUTPUT / f'{output_name}.woff2'
    output.parent.mkdir(parents=True, exist_ok=True)
    font.save(output)
    cmap = set((font.getBestCmap() or {}).keys())
    print(f'{output_name:36s} glyphs={len(cmap):4d} size={output.stat().st_size:7d}B')
    return cmap


def load_published_posts() -> dict[str, str]:
    posts: dict[str, str] = {}
    for file in sorted((ROOT / 'content/posts').glob('*.md')):
        text = file.read_text(encoding='utf8')
        if not re.search(r'^draft:\s*true', text, re.M):
            posts[file.stem] = text
    return posts


def extract_site_texts(posts: dict[str, str]) -> dict[str, set[str]]:
    """扫描已构建的 dist/ 页面与 Markdown 源文件，按字体角色精确采集所需汉字与标点。"""
    site = ROOT / 'dist'
    if not (site / 'index.html').exists():
        raise SystemExit('请先执行 npm run build 再运行 scripts/prepare-fonts.py。')

    display_chunks: list[str] = []
    editorial_500_chunks: list[str] = []
    editorial_600_chunks: list[str] = []
    editorial_700_chunks: list[str] = []
    hand_chunks: list[str] = []

    for html_file in sorted(site.rglob('*.html')):
        rel = html_file.relative_to(site)
        if rel.parts[0] in ('sitegardener', 'pagefind'):
            continue
        if rel.parts[:3] == ('projects', 'learnbranch', 'prototype'):
            continue

        page = html_file.read_text(encoding='utf8')
        if '<main' not in page:
            continue

        top = rel.parts[0]
        is_report = top == 'reports'
        is_post = top == 'posts' and len(rel.parts) >= 3 and rel.parts[1] != 'page'

        # 1. 题额展示体（演示悠然小楷）仅覆盖门面大标 H1、首页分区大字、星图三脉、关于页小节等
        if not is_report and not is_post:
            display_chunks.extend(re.findall(r'<h1\b[^>]*>(.*?)</h1>', page, re.S))
        if rel == Path('index.html'):
            display_chunks.extend(re.findall(r'<h2\b[^>]*>(.*?)</h2>', page, re.S))
            display_chunks.extend(re.findall(r'<h3\b[^>]*id="flagship-title"[^>]*>(.*?)</h3>', page, re.S))
            display_chunks.extend(re.findall(r'<a[^>]*class="category"[^>]*><b>(.*?)</b>', page, re.S))
            display_chunks.extend(re.findall(r'<div[^>]*class="caption"[^>]*>.*?<(?:h2|h3)\b[^>]*>(.*?)</(?:h2|h3)>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<h3\b[^>]*>(.*?)</h3>', page, re.S))
        elif top == 'about':
            display_chunks.extend(re.findall(r'<h2\b[^>]*>(.*?)</h2>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<h3\b[^>]*>(.*?)</h3>', page, re.S))
            hand_chunks.extend(re.findall(r'<p[^>]*class="about-motto"[^>]*>(.*?)</p>', page, re.S))
        elif top == 'graph':
            display_chunks.extend(re.findall(r'<h2\b[^>]*>(.*?)</h2>', page, re.S))
            editorial_500_chunks.extend(re.findall(r'<figure\b[^>]*>(.*?)</figure>', page, re.S))
            editorial_500_chunks.extend(re.findall(r'<div[^>]*id="relations"[^>]*>(.*?)</div>', page, re.S))
            editorial_500_chunks.extend(re.findall(r'<header[^>]*class="index-head"[^>]*>(.*?)</header>', page, re.S))
        elif is_report:
            # 专题研报全页使用思源宋体（H1/H2 用 700，H3/摘要/建议/图题用 600，参考文献小标用 500/600）
            editorial_700_chunks.extend(re.findall(r'<h1\b[^>]*>(.*?)</h1>', page, re.S))
            editorial_700_chunks.extend(re.findall(r'<div[^>]*class="chapter-header"[^>]*>.*?<h2\b[^>]*>(.*?)</h2>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<h2\b[^>]*>(.*?)</h2>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<h3\b[^>]*>(.*?)</h3>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<h4\b[^>]*>(.*?)</h4>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<span[^>]*class="rf-title"[^>]*>(.*?)</span>', page, re.S))
        elif top == 'projects':
            display_chunks.extend(re.findall(r'<div[^>]*class="caption"[^>]*>.*?<(?:h2|h3)\b[^>]*>(.*?)</(?:h2|h3)>', page, re.S))
            display_chunks.extend(re.findall(r'<div[^>]*class="dialog-head"[^>]*>.*?<h2\b[^>]*>(.*?)</h2>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<h2\b[^>]*>(.*?)</h2>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<h3\b[^>]*>(.*?)</h3>', page, re.S))
            hand_chunks.extend(re.findall(r'<blockquote\b[^>]*>(.*?)</blockquote>', page, re.S))
        elif top == 'music':
            display_chunks.extend(re.findall(r'<article[^>]*class="[^"]*\bsingle\b[^"]*"[^>]*>.*?<h3\b[^>]*>(.*?)</h3>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<h2\b[^>]*>(.*?)</h2>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<h3\b[^>]*>(.*?)</h3>', page, re.S))
            hand_chunks.extend(re.findall(r'<blockquote\b[^>]*>(.*?)</blockquote>', page, re.S))
        elif top in ('archive', 'tags', 'gewu', 'lunshi', 'guanxin', 'posts') and not is_post:
            editorial_600_chunks.extend(re.findall(r'<h2\b[^>]*>(.*?)</h2>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<h3\b[^>]*>(.*?)</h3>', page, re.S))
            editorial_600_chunks.extend(re.findall(r'<a[^>]*class="entry-title"[^>]*>(.*?)</a>', page, re.S))
            display_chunks.extend(re.findall(r'<h3\b[^>]*id="flagship-title"[^>]*>(.*?)</h3>', page, re.S))
            display_chunks.extend(re.findall(r'<details[^>]*class="chapter-page"[^>]*>.*?<summary\b[^>]*>(.*?)</summary>', page, re.S))
            display_chunks.extend(re.findall(r'<a[^>]*class="category"[^>]*><b>(.*?)</b>', page, re.S))

    # 补充 Markdown 文章源中的标题、H2、连载名、摘要标题与脉络图所需字符
    published_text = '\n'.join(posts.values())
    post_titles = ''.join(re.findall(r'^(?:title|cardTitle): (.+)', published_text, re.M))
    post_h2s = ''.join(re.findall(r'^## (.+)', published_text, re.M))
    post_series = ''.join(re.findall(r'^series: (.+)', published_text, re.M))
    post_tags = ''.join(re.findall(r'^tags:\s*\[([^\]]+)\]', published_text, re.M))
    post_cats = ''.join(re.findall(r'^category: (.+)', published_text, re.M))

    display_chunks.append(post_series)
    editorial_600_chunks.extend([post_titles, post_h2s, post_series, '本文目录研究摘要文章索引全篇一二三四五六七八九十折'])
    editorial_500_chunks.extend([post_titles, post_cats, post_tags, '技术与系统思想与秩序心性与认知星连成脉'])

    # 脉络图专用霞鹜文楷字符（彻底取代外部 Yozai/LongCang zip 依赖）
    reading_ts = (ROOT / 'src/lib/reading.ts').read_text(encoding='utf8')
    map_hand_text = (
        '格物论世观心从这里读读原文选择文章篇文章脉络查看思想星图'
        + post_titles
        + post_series
        + post_tags
        + post_cats
        + reading_ts
    )

    return {
        'display': chinese(strip_tags(' '.join(display_chunks))),
        'editorial_500': chinese(strip_tags(' '.join(editorial_500_chunks))),
        'editorial_600': chinese(strip_tags(' '.join(editorial_600_chunks))),
        'editorial_700': chinese(strip_tags(' '.join(editorial_700_chunks))),
        'hand': chinese(strip_tags(' '.join(hand_chunks))),
        'map_hand': chinese(map_hand_text),
    }


def cleanup_orphans(folder: Path, valid_stems: set[str]) -> None:
    if not folder.exists():
        return
    for file in folder.glob('*.woff2'):
        if file.stem not in valid_stems:
            file.unlink()
            print(f'[CLEANUP] removed orphan {file.relative_to(ROOT)}')


def write_css_files(ranges: dict[str, str]) -> None:
    lake_css = f"""/* 由 scripts/prepare-fonts.py 自动生成，含精准 unicode-range。许可见 /fonts/OFL.txt。 */
@font-face {{
  font-family: 'Huhuang Latin';
  src: url('../assets/fonts/Latin.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
  unicode-range: {ranges['Latin']};
}}
@font-face {{
  font-family: 'Huhuang Brush';
  src: url('../assets/fonts/Brush.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
  unicode-range: {ranges['Brush']};
}}
@font-face {{
  font-family: 'Huhuang Interface';
  src: url('../assets/fonts/Interface.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
  unicode-range: {ranges['Interface']};
}}
@font-face {{
  font-family: 'Huhuang Serif Latin';
  src: url('../assets/fonts/EditorialLatin.woff2') format('woff2');
  font-weight: 400 700;
  font-style: normal;
  font-display: swap;
  unicode-range: {ranges['EditorialLatin']};
}}
@font-face {{
  font-family: 'Huhuang Serif Latin';
  src: url('../assets/fonts/EditorialLatinItalic.woff2') format('woff2');
  font-weight: 400 600;
  font-style: italic;
  font-display: swap;
  unicode-range: {ranges['EditorialLatinItalic']};
}}
@font-face {{
  font-family: 'Huhuang Editorial';
  src: url('../assets/fonts/EditorialMedium.woff2') format('woff2');
  font-weight: 400 500;
  font-style: normal;
  font-display: swap;
  unicode-range: {ranges['EditorialMedium']};
}}
@font-face {{
  font-family: 'Huhuang Editorial';
  src: url('../assets/fonts/Editorial.woff2') format('woff2');
  font-weight: 600;
  font-style: normal;
  font-display: swap;
  unicode-range: {ranges['Editorial']};
}}
@font-face {{
  font-family: 'Huhuang Editorial';
  src: url('../assets/fonts/EditorialBold.woff2') format('woff2');
  font-weight: 700;
  font-style: normal;
  font-display: swap;
  unicode-range: {ranges['EditorialBold']};
}}
@font-face {{
  font-family: 'Huhuang Sans Latin';
  src: url('../assets/fonts/SansLatin.woff2') format('woff2');
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
  unicode-range: {ranges['SansLatin']};
}}
@font-face {{
  font-family: 'Huhuang Hand';
  src: url('../assets/fonts/Hand.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
  unicode-range: {ranges['Hand']};
}}
"""
    LAKE_FONTS_CSS.write_text(lake_css, encoding='utf8')

    notebook_css = f"""/* 由 scripts/prepare-fonts.py 自动生成，供文章脉络图按需加载霞鹜文楷。 */
@font-face {{
  font-family: 'Huhuang MapHand';
  src: url('../assets/fonts/MapHand.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
  unicode-range: {ranges['MapHand']};
}}
"""
    NOTEBOOK_FONTS_CSS.write_text(notebook_css, encoding='utf8')


def main() -> None:
    posts = load_published_posts()
    extracted = extract_site_texts(posts)

    # 1. 核心固定题额字（全站 preload，小而精）
    fixed_brush = chinese(
        '惚恍道之为物惟兮其中有象读观行迹卷首长文全篇一二三四五六七八九十折格论世心'
        '走出稀缺纪元逸扉面板这里的文字与器物，都在持续生长。'
        '标签编年思想星图站内检索暮色拾音留声文章索引工业革命启示录'
    )
    fixed_hand = chinese(
        '惚兮恍兮，其中有象；恍兮惚兮，其中有物。道之为物，惟恍惟惚。'
        '积日累思，于混沌深处，涌现秩序，映照道迹。'
    )

    brush_files = list((MODULES / '@chinese-fonts/ysyrxk/dist/slideyouran-Regular2_0').glob('*.woff2'))
    wenkai_files = list((MODULES / 'lxgw-wenkai-webfont/files').glob('*regular*.woff2'))
    noto_500_files = list((MODULES / '@fontsource/noto-serif-sc/files').glob('*-500-normal.woff2'))
    noto_600_files = list((MODULES / '@fontsource/noto-serif-sc/files').glob('*-600-normal.woff2'))
    noto_700_files = list((MODULES / '@fontsource/noto-serif-sc/files').glob('*-700-normal.woff2'))

    newsreader_opsz_it = MODULES / '@fontsource-variable/newsreader/files/newsreader-latin-opsz-italic.woff2'
    newsreader_wght_norm = MODULES / '@fontsource-variable/newsreader/files/newsreader-latin-wght-normal.woff2'
    newsreader_wght_it = MODULES / '@fontsource-variable/newsreader/files/newsreader-latin-wght-italic.woff2'
    inter_wght_norm = MODULES / '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'

    ranges: dict[str, str] = {}

    # 2. 西文与数字子集
    ranges['Latin'] = format_unicode_range(
        build_latin_subset(
            newsreader_opsz_it,
            LATIN_ASCII_UNICODES,
            'Latin',
            instance_axes={'wght': 500, 'opsz': 36},
        )
    )
    ranges['EditorialLatin'] = format_unicode_range(
        build_latin_subset(newsreader_wght_norm, LATIN_ASCII_UNICODES, 'EditorialLatin')
    )
    ranges['EditorialLatinItalic'] = format_unicode_range(
        build_latin_subset(newsreader_wght_it, LATIN_ASCII_UNICODES, 'EditorialLatinItalic')
    )
    ranges['SansLatin'] = format_unicode_range(
        build_latin_subset(inter_wght_norm, SANS_LATIN_UNICODES, 'SansLatin')
    )

    # 3. 展示题额毛笔体（演示悠然小楷）
    brush_cps = collect_ttf_subset(brush_files, fixed_brush, 'Brush')
    interface_chars = extracted['display'] - fixed_brush
    interface_cps = collect_ttf_subset(brush_files, interface_chars or {'恍'}, 'Interface')
    ranges['Brush'] = format_unicode_range(brush_cps)
    ranges['Interface'] = format_unicode_range(interface_cps)

    # 4. 思源宋体三档真字重（500 星图索引 / 600 文章 H2 与列表 / 700 研报主章标题）
    ed_500_cps = collect_ttf_subset(
        noto_500_files, extracted['editorial_500'] or {'象'}, 'EditorialMedium', label='Editorial', weight_class=500, style_name='Medium'
    )
    ed_600_cps = collect_ttf_subset(
        noto_600_files, extracted['editorial_600'] or {'象'}, 'Editorial', label='Editorial', weight_class=600, style_name='SemiBold'
    )
    ed_700_cps = collect_ttf_subset(
        noto_700_files, extracted['editorial_700'] or {'象'}, 'EditorialBold', label='Editorial', weight_class=700, style_name='Bold'
    )
    ranges['EditorialMedium'] = format_unicode_range(ed_500_cps)
    ranges['Editorial'] = format_unicode_range(ed_600_cps)
    ranges['EditorialBold'] = format_unicode_range(ed_700_cps)

    # 5. 霞鹜文楷（仅用于引文手记与文章脉络图）
    hand_chars = fixed_hand | extracted['hand']
    hand_cps = collect_ttf_subset(wenkai_files, hand_chars, 'Hand')
    map_hand_cps = collect_ttf_subset(wenkai_files, extracted['map_hand'], 'MapHand')
    ranges['Hand'] = format_unicode_range(hand_cps)
    ranges['MapHand'] = format_unicode_range(map_hand_cps)

    # 6. 按篇拆分：文章 H1 标题子集（不再含 H2，体积大降）+ 文章引用块子集
    article_slugs: set[str] = set()
    quote_slugs: set[str] = set()
    for slug, text in posts.items():
        title_chars = chinese(''.join(re.findall(r'^title: (.+)', text, re.M)))
        # 保留单篇标题字集（即便全在 Brush 中也输出极小文件，确保审计一致性与单篇独立性）
        article_chars = (title_chars - fixed_brush) or title_chars
        if article_chars:
            collect_ttf_subset(brush_files, article_chars, f'articles/{slug}', label='Heading')
            article_slugs.add(slug)

        quote_chars = chinese(''.join(re.findall(r'^> (.+)', text, re.M)))
        if quote_chars:
            needed_quotes = (quote_chars - hand_chars) or quote_chars
            collect_ttf_subset(wenkai_files, needed_quotes, f'quotes/{slug}', label='Quotation')
            quote_slugs.add(slug)

    cleanup_orphans(OUTPUT / 'articles', article_slugs)
    cleanup_orphans(OUTPUT / 'quotes', quote_slugs)

    # 7. 写出带精准 unicode-range 的字体声明 CSS
    write_css_files(ranges)
    print(f'[CSS] updated {LAKE_FONTS_CSS.relative_to(ROOT)} & {NOTEBOOK_FONTS_CSS.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
