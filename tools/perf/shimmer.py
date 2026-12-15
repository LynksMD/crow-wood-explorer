"""Scores the motion frames cutouts.mjs saved: mean absolute change (0-255) between consecutive
frames of each <variant>-<scale>-mNN.png sequence. Lower is steadier. usage: python3 shimmer.py <dir>"""
import sys, glob, re, collections
from PIL import Image, ImageChops, ImageStat

seqs = collections.defaultdict(list)
for f in sorted(glob.glob(f"{sys.argv[1]}/*-m[0-9][0-9].png")):
    seqs[re.sub(r"-m\d\d\.png$", "", f.split("/")[-1])].append(f)
for tag, files in sorted(seqs.items()):
    frames = [Image.open(f).convert("RGB") for f in files]
    d = [sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3 for a, b in zip(frames, frames[1:])]
    print(f"{tag:18s} shimmer {sum(d) / len(d):5.2f}  (max {max(d):5.2f}, {len(frames)} frames)")
