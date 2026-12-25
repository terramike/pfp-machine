#!/usr/bin/env python3
"""PFP Machine headless compositor.

Reads a jobs file (JSON): [{"out": "<output png path>", "files": ["<layer png>", ...]}, ...]
Files are listed back-to-front (background first). Each job's images are
alpha-composited in order with PIL and saved to its output path.

Usage: python3 composite.py jobs.json
Requires: Pillow (pip install pillow). Everything else is the stock library.
"""
import json
import sys

from PIL import Image


def main() -> int:
    with open(sys.argv[1], encoding="utf-8") as fh:
        jobs = json.load(fh)
    for job in jobs:
        files = job["files"]
        if not files:
            print(f"SKIP {job['out']}: piece drew no layers", file=sys.stderr)
            continue
        base = Image.open(files[0]).convert("RGBA")
        for path in files[1:]:
            base.alpha_composite(Image.open(path).convert("RGBA"))
        base.save(job["out"])
    print(f"composited {len(jobs)} piece(s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
