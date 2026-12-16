#!/usr/bin/env python3
"""Cuts the Chinese face the engines load out of Noto Sans CJK SC.

Needs fontTools (pip install fonttools) and a craft-fonts checkout (CRAFT_FONTS=...). The result,
fonts/omnitext-hans/OmnitextHans-Regular.otf, is committed: the build does not run this. It keeps
GB 2312 (6763 hanzi and 682 symbols, Simplified Chinese) and the hanzi of Big5 (Traditional Chinese),
those only Big5 has in their Taiwanese shape; no layout features and no hinting. It carries its own
family name because the OFL asks a modified version to rename itself.
"""
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont


def gb2312(rows):
    out = []
    for hi in rows:
        for lo in range(0xA1, 0xFF):
            try:
                out.append(bytes([hi, lo]).decode("gb2312"))
            except UnicodeDecodeError:
                pass
    return out


def big5():
    out = []
    for hi in list(range(0xA4, 0xC7)) + list(range(0xC9, 0xFA)):
        for lo in list(range(0x40, 0x7F)) + list(range(0xA1, 0xFF)):
            try:
                out.append(bytes([hi, lo]).decode("big5"))
            except UnicodeDecodeError:
                pass
    return [c for c in out if "\u4e00" <= c <= "\u9fff"]


def use_taiwanese_shapes(font, chars):
    """Maps `chars` to the glyphs the font's own `locl` feature picks for Traditional Chinese."""
    gsub = font["GSUB"].table
    script = next(s.Script for s in gsub.ScriptList.ScriptRecord if s.ScriptTag == "hani")
    lang = next(r.LangSys for r in script.LangSysRecord if r.LangSysTag == "ZHT ")
    features = [gsub.FeatureList.FeatureRecord[i] for i in lang.FeatureIndex]
    lookups = sorted({i for f in features if f.FeatureTag == "locl" for i in f.Feature.LookupListIndex})
    swap = {}
    for i in lookups:
        for sub in gsub.LookupList.Lookup[i].SubTable:
            sub = getattr(sub, "ExtSubTable", sub)
            for src, dst in getattr(sub, "mapping", {}).items():
                swap.setdefault(src, dst)
    for table in font["cmap"].tables:
        if table.format == 14:
            continue
        for c in chars:
            glyph = table.cmap.get(ord(c))
            if glyph in swap:
                table.cmap[ord(c)] = swap[glyph]


def main():
    source = os.path.join(os.environ["CRAFT_FONTS"], "fonts/noto-sans-cjk-sc/NotoSansCJKsc-Regular.otf")
    out = os.path.join(os.path.dirname(__file__), "..", "fonts/omnitext-hans/OmnitextHans-Regular.otf")
    simplified = gb2312(range(0xA1, 0xAA)) + gb2312(range(0xB0, 0xF8))
    traditional = sorted(set(big5()) - set(simplified))
    options = subset.Options()
    options.layout_features = []
    options.hinting = False
    options.name_IDs = ["*"]
    font = TTFont(source)
    use_taiwanese_shapes(font, traditional)
    subsetter = subset.Subsetter(options)
    subsetter.populate(text="".join(simplified + traditional))
    subsetter.subset(font)
    for record in font["name"].names:
        if record.nameID in (1, 16):
            record.string = "Omnitext Hans"
        elif record.nameID in (4,):
            record.string = "Omnitext Hans Regular"
        elif record.nameID == 6:
            record.string = "OmnitextHans-Regular"
        elif record.nameID in (3,):
            record.string = "OmnitextHans-Regular;subset of Noto Sans CJK SC"
    font.save(out)
    print(out, os.path.getsize(out))


if __name__ == "__main__":
    sys.exit(main())
