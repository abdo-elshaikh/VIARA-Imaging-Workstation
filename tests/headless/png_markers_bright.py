#!/usr/bin/env python3
"""Count bright pixels inside small boxes around expected marker
positions in a viewport screenshot.

Usage:
    png_markers_bright.py <png> <x1> <y1> <x2> <y2> <box> <threshold> <min_bright>

Coordinates are in screenshot pixels (the element screenshot is the
reference frame). Two boxes of size <box> centred on (x1,y1) and
(x2,y2) are sampled; pixels with grey value > <threshold> are counted.
Prints the count and exits 0 iff count >= <min_bright>.

Used by tests/headless/modes-check.mjs (M-g) to prove the patient
viewport renders real phantom pixels (the two HU-76 markers on the
middle slice), not just a black canvas with white overlay letters.
The marker positions are computed at runtime from the element's
bounding box, so the check does not depend on a fixed layout.
"""

import sys

from PIL import Image


def main() -> int:
    png, x1, y1, x2, y2, box, threshold, min_bright = sys.argv[1:9]
    x1, y1, x2, y2 = float(x1), float(y1), float(x2), float(y2)
    box, threshold, min_bright = int(box), int(threshold), int(min_bright)
    im = Image.open(png).convert("L")
    w, h = im.size
    px = im.load()
    bright = 0
    half = box // 2
    for cx, cy in ((x1, y1), (x2, y2)):
        for yy in range(max(0, int(cy) - half), min(h, int(cy) + half + 1)):
            for xx in range(max(0, int(cx) - half), min(w, int(cx) + half + 1)):
                if px[xx, yy] > threshold:
                    bright += 1
    print(f"{bright} bright pixels in marker boxes of {w}x{h} screenshot")
    return 0 if bright >= min_bright else 1


if __name__ == "__main__":
    sys.exit(main())
