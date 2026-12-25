#!/bin/sh
# Makes the website's Chinese fonts: only the characters the pages use, so they stay small.
# Run it again after changing words on the website. Needs Python with fonttools and brotli.
#   sh tools/website-fonts.sh SmileySans-Oblique.ttf 'NotoSansSC[wght].ttf'
# Smiley Sans 2.0.1: https://github.com/atelier-anchor/smiley-sans
# Noto Sans SC:      https://github.com/google/fonts/tree/main/ofl/notosanssc
# Both are under the OFL. Its rules for changed fonts ask for another name, hence "Anest".
set -eu
cd "$(dirname "$0")/../website"
words=$(mktemp); cat ./*.html en/*.html ./*.js > "$words"
python3 - "$1" "$2" "$words" <<'PY'
import sys
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
display, text, words = sys.argv[1:]
used = {ord(c) for c in open(words, encoding='utf-8').read()} | set(range(32, 127)) | {0xB7, 0x2013, 0x2019, 0x201C, 0x201D}
def make(source, codes, name, out, limits=None):
    font = TTFont(source)
    if limits: font = instancer.instantiateVariableFont(font, limits)
    options = subset.Options(layout_features=['*'], name_IDs=[0, 1, 2, 3, 4, 5, 6, 13, 14], hinting=False)
    cut = subset.Subsetter(options); cut.populate(unicodes=codes); cut.subset(font)
    for record in font['name'].names:
        if record.nameID in (1, 3, 4, 16): record.string = name
        if record.nameID == 6: record.string = name.replace(' ', '')
    font.flavor = 'woff2'; font.save(out)
make(display, used, 'Anest Display', 'display.woff2')
make(text, {c for c in used if c > 0x2000}, 'Anest Text', 'text.woff2', {'wght': (300, 600)})
PY
rm "$words"; ls -l display.woff2 text.woff2
