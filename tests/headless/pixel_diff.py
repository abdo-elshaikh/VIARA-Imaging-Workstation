#!/usr/bin/env python3
"""Count differing pixels between two PNG screenshots.

Usage: pixel_diff.py <a.png> <b.png>
Prints JSON: {"changed": int, "total": int, "maxDiff": int}
Two pixels count as changed when any channel differs by > 0.
"""
import json
import sys

import numpy as np
from PIL import Image


def main() -> None:
    a = np.asarray(Image.open(sys.argv[1]).convert("RGB")).astype(int)
    b = np.asarray(Image.open(sys.argv[2]).convert("RGB")).astype(int)
    if a.shape != b.shape:
        print(json.dumps({"changed": -1, "total": int(a.size // 3),
                          "maxDiff": -1,
                          "bbox": None,
                          "error": f"shape mismatch {a.shape} vs {b.shape}"}))
        return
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
