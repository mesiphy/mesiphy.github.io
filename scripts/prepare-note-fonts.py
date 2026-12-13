"""从参考包内的字体生成网站使用的字形缓存。无需解压或执行附件中的代码。

uv run --with 'fonttools[woff]==4.69.1' scripts/prepare-note-fonts.py /path/to/参考包.zip
"""
import argparse
import re
import string
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.ttLib.scaleUpem import scale_upem

ROOT = Path(__file__).resolve().parents[1]
HAND = (
    '本文目录回到篇首阅读进度正文格物论世观心技术与系统思想与秩序心性与认知'
    '全部文章文章脉络文章关系图共篇同一系列共同母题更多读原文连载延伸阅读'
    '工业革命启示录总论蒸汽电气信息上下读到这里从这里读篇章编年与章一二三四五六七八九十'
    '共读上一章下一章三篇分论技术变革人的边界'
    '。、：；「」“”《》！？，（）—…·% /-.'
    + string.ascii_letters + string.digits
)
PEN = (
    '读到这里从这里读从这篇出发当前共篇上一篇下一篇顺着读看关联试着连起来有关联'
    '同一系列共同母题同一主题相关文章读原文条线索篇讲了什么你在这里关联何在'
    '共享标签读到哪了接着读这几篇谈的都是跨栏系列顺序共读 ：，。？%'
    + string.digits
)


def labels():
    for post in sorted((ROOT / 'content/posts').glob('*.md')):
        meta = post.read_text(encoding='utf8').split('---', 2)[1]
        if not re.search(r'^draft:\s*true\s*$', meta, re.M):
            yield from re.findall(r'^(?:title|cardTitle|category|series|tags): (.+)', meta, re.M)
    reading = (ROOT / 'src/lib/reading.ts').read_text(encoding='utf8')
    yield from re.findall(r"^\s*'[^']+': '([^']+)'", reading, re.M)


def build(archive, source, face, text):
    font = TTFont(BytesIO(archive.read('fonts/' + source)), recalcTimestamp=False)
    options = subset.Options()
    options.hinting = False
    options.drop_tables += ['morx', 'feat', 'prop', 'GPOS', 'GSUB', 'GDEF']
    options.name_IDs = [0, 5, 8, 9, 11, 12, 13, 14]
    cutter = subset.Subsetter(options=options)
    cutter.populate(text=text)
    cutter.subset(font)

    # 目录和旁批的小字号可用 400 单位的网格，24 px 字号下取整误差至多 0.03 px。
    scale_upem(font, 400)
    family = 'Huhuang ' + face
    for entry, value in {
        1: family, 2: 'Regular', 3: family + ' Regular', 4: family + ' Regular',
        6: family.replace(' ', '') + '-Regular',
    }.items():
        font['name'].setName(value, entry, 3, 1, 0x409)
    font.flavor = 'woff2'
    result = BytesIO()
    font.save(result)
    result.seek(0)
    missing = set(map(ord, text)) - TTFont(result).getBestCmap().keys()
    if missing:
        raise ValueError(f"{face} 缺字 {''.join(map(chr, sorted(missing)))}")
    output = ROOT / 'src/assets/fonts' / (face + '.woff2')
    output.write_bytes(result.getvalue())
    print(f'{output.name}  {len(set(text))} 字符  {output.stat().st_size:,} B')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    with ZipFile(parser.parse_args().archive) as archive:
        build(archive, 'Yozai-Regular.ttf', 'NoteHand', HAND + ''.join(labels()))
        build(archive, 'LongCang-Regular.woff', 'NotePen', PEN)
        for source in ('Yozai', 'LongCang'):
            filename = f'fonts/LICENSE-{source}-OFL.txt'
            license_text = archive.read(filename).decode('utf8')
            (ROOT / 'public' / filename).write_text(
                '\n'.join(line.rstrip() for line in license_text.splitlines()).rstrip() + '\n', encoding='utf8'
            )
