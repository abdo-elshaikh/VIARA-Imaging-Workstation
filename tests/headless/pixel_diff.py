#!/usr/bin/env python3
"""Count differing pixels between two PNG screenshots.

Usage: pixel_diff.py <a.png> <b.png> [--inset <pixels>]
Prints JSON: {"changed": int, "total": int, "maxDiff": int}
Two pixels count as changed when any channel differs by > 0.
An optional inset excludes an equal border from both images.
"""
import json
import sys

import numpy as np
from PIL import Image


def main() -> None:
    if len(sys.argv) not in (3, 5) or (len(sys.argv) == 5 and sys.argv[3] != "--inset"):
        raise SystemExit("usage: pixel_diff.py <a.png> <b.png> [--inset <pixels>]")
    inset = int(sys.argv[4]) if len(sys.argv) == 5 else 0
    if inset < 0:
        raise SystemExit("inset must be non-negative")

    a = np.asarray(Image.open(sys.argv[1]).convert("RGB")).astype(int)
    b = np.asarray(Image.open(sys.argv[2]).convert("RGB")).astype(int)
    if a.shape != b.shape:
        print(json.dumps({"changed": -1, "total": int(a.size // 3),
                          "maxDiff": -1,
                          "bbox": None,
                          "error": f"shape mismatch {a.shape} vs {b.shape}"}))
        return
    if inset and inset * 2 >= min(a.shape[:2]):
        raise SystemExit("inset must be smaller than half the image dimensions")
    if inset:
        a = a[inset:-inset, inset:-inset]
        b = b[inset:-inset, inset:-inset]

    diff = np.abs(a - b).max(axis=2)
    changed = np.argwhere(diff > 0)
    bbox = None
    if changed.size:
        y0, x0 = changed.min(axis=0)
        y1, x1 = changed.max(axis=0) + 1
        bbox = [int(x0), int(y0), int(x1), int(y1)]
    print(json.dumps({
        "changed": int(changed.shape[0]),
        "total": int(diff.size),
        "maxDiff": int(diff.max()),
        "bbox": bbox,
    }))


if __name__ == "__main__":
    main()
