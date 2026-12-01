#!/usr/bin/env python3
"""INDEPENDENT bright-cluster finder for viewport screenshots (auditor-owned).

Usage: python3 map_bright.py <png> <threshold> [min_pixels]
Prints JSON: {"clusters": [{"cx":..,"cy":..,"n":..,"x0":..,"y0":..,"x1":..,"y1":..}, ...]}
Uses PIL + numpy only. Connected components via iterative flood fill
over the thresholded mask (no scipy needed).
"""
import json, sys
import numpy as np
from PIL import Image

png, thr = sys.argv[1], int(sys.argv[2])
min_px = int(sys.argv[3]) if len(sys.argv) > 3 else 3
img = np.asarray(Image.open(png).convert("L"))
mask = img > thr
H, W = mask.shape
seen = np.zeros_like(mask, dtype=bool)
clusters = []
# 8-neighbour flood fill, seeded only on bright pixels
ys, xs = np.nonzero(mask)
bright = set(zip(ys.tolist(), xs.tolist()))
for (sy, sx) in sorted(bright):
    if seen[sy, sx]:
        continue
    stack = [(sy, sx)]
    seen[sy, sx] = True
    pts = []
    while stack:
        y, x = stack.pop()
        pts.append((y, x))
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                ny, nx = y + dy, x + dx
                if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    stack.append((ny, nx))
    if len(pts) < min_px:
        continue
    arr = np.array(pts, dtype=float)
    clusters.append({
        "cx": float(arr[:, 1].mean()), "cy": float(arr[:, 0].mean()),
        "n": len(pts),
        "x0": int(arr[:, 1].min()), "y0": int(arr[:, 0].min()),
        "x1": int(arr[:, 1].max()), "y1": int(arr[:, 0].max()),
    })
clusters.sort(key=lambda c: -c["n"])
print(json.dumps({"clusters": clusters, "size": [W, H]}))
