#!/usr/bin/env python3
"""Find bright clusters in a viewport screenshot (grayscale PNG).

Usage: map_markers.py <png> [threshold]
Prints JSON: {"clusters": [{"cx": float, "cy": float, "n": int}, ...]}
sorted by size descending. Clusters are connected bright regions
(8-connectivity) found by flood fill over thresholded pixels.
"""
import json
import sys

import numpy as np
from PIL import Image


def main() -> None:
    path = sys.argv[1]
    threshold = int(sys.argv[2]) if len(sys.argv) > 2 else 100
    img = np.asarray(Image.open(path).convert("L"))
    mask = img > threshold
    h, w = mask.shape
    visited = np.zeros_like(mask, dtype=bool)
    clusters = []
    ys, xs = np.nonzero(mask)
    points = set(zip(ys.tolist(), xs.tolist()))
    while points:
        seed = points.pop()
        stack = [seed]
        visited[seed] = True
        px = []
        while stack:
            y, x = stack.pop()
            px.append((y, x))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not visited[ny, nx]:
                        visited[ny, nx] = True
                        points.discard((ny, nx))
                        stack.append((ny, nx))
        if len(px) >= 4:
            arr = np.array(px, dtype=float)
            clusters.append(
                {"cx": float(arr[:, 1].mean()), "cy": float(arr[:, 0].mean()), "n": len(px)}
            )
    clusters.sort(key=lambda c: -c["n"])
    print(json.dumps({"clusters": clusters}))


if __name__ == "__main__":
    main()
