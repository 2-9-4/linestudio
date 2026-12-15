#!/usr/bin/env python3
"""
Check how close SVG polygon paths are to a circle.

Usage:
  python3 scripts/check_roundness.py output-f1.svg

Exit code:
  0 = every path passes
  1 = at least one path exceeds the error thresholds
"""

import argparse
import math
import re
import sys


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("svg_file")
    parser.add_argument("--max-radial-pct", type=float, default=1.0,
                        help="maximum allowed absolute radial deviation as a percent of fitted radius")
    parser.add_argument("--max-rms-pct", type=float, default=0.5,
                        help="maximum allowed RMS radial deviation as a percent of fitted radius")
    return parser.parse_args()


def parse_path_points(d_attr):
    nums = [float(x) for x in re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", d_attr)]
    pts = [(nums[i], nums[i + 1]) for i in range(0, len(nums) - 1, 2)]
    if len(pts) > 1:
        dx = pts[-1][0] - pts[0][0]
        dy = pts[-1][1] - pts[0][1]
        if dx * dx + dy * dy < 1e-12:
            pts.pop()
    return pts


def parse_svg_paths(svg_text):
    paths = []
    for match in re.finditer(r'\bd="([^"]*)"', svg_text):
        pts = parse_path_points(match.group(1))
        if len(pts) >= 3:
            paths.append(pts)
    return paths


def solve_3x3(a, b):
    m = [row[:] + [rhs] for row, rhs in zip(a, b)]
    n = 3

    for col in range(n):
        pivot = max(range(col, n), key=lambda row: abs(m[row][col]))
        if abs(m[pivot][col]) < 1e-12:
            raise ValueError("singular system")
        if pivot != col:
            m[col], m[pivot] = m[pivot], m[col]

        scale = m[col][col]
        for j in range(col, n + 1):
            m[col][j] /= scale

        for row in range(n):
            if row == col:
                continue
            factor = m[row][col]
            if factor == 0:
                continue
            for j in range(col, n + 1):
                m[row][j] -= factor * m[col][j]

    return [m[i][n] for i in range(n)]


def fit_circle(points):
    sx = sy = sxx = syy = sxy = sz = sxz = syz = 0.0
    n = float(len(points))

    for x, y in points:
        z = x * x + y * y
        sx += x
        sy += y
        sxx += x * x
        syy += y * y
        sxy += x * y
        sz += z
        sxz += x * z
        syz += y * z

    a = [
        [sxx, sxy, sx],
        [sxy, syy, sy],
        [sx, sy, n],
    ]
    b = [-sxz, -syz, -sz]
    coef_a, coef_b, coef_c = solve_3x3(a, b)
    cx = -0.5 * coef_a
    cy = -0.5 * coef_b
    radius = math.sqrt(max(0.0, cx * cx + cy * cy - coef_c))
    return cx, cy, radius


def evaluate_path(points):
    cx, cy, radius = fit_circle(points)
    samples = list(points)
    for i in range(len(points)):
        x0, y0 = points[i]
        x1, y1 = points[(i + 1) % len(points)]
        for step in range(1, 8):
            t = step / 8.0
            samples.append((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t))

    residuals = [math.hypot(x - cx, y - cy) - radius for x, y in samples]
    abs_max = max(abs(v) for v in residuals)
    rms = math.sqrt(sum(v * v for v in residuals) / len(residuals))
    bbox_w = max(x for x, _ in points) - min(x for x, _ in points)
    bbox_h = max(y for _, y in points) - min(y for _, y in points)
    return {
        "cx": cx,
        "cy": cy,
        "radius": radius,
        "abs_max": abs_max,
        "rms": rms,
        "bbox_w": bbox_w,
        "bbox_h": bbox_h,
    }


def main():
    args = parse_args()
    with open(args.svg_file, "r", encoding="utf-8") as handle:
        svg_text = handle.read()

    paths = parse_svg_paths(svg_text)
    if not paths:
        print("No polygon paths found.")
        return 1

    ok = True
    for index, points in enumerate(paths):
        metrics = evaluate_path(points)
        radius = metrics["radius"]
        abs_max_pct = 100.0 * metrics["abs_max"] / radius if radius > 1e-9 else float("inf")
        rms_pct = 100.0 * metrics["rms"] / radius if radius > 1e-9 else float("inf")
        aspect = metrics["bbox_w"] / metrics["bbox_h"] if metrics["bbox_h"] > 1e-9 else float("inf")

        print(
            f"path {index}: center=({metrics['cx']:.4f}, {metrics['cy']:.4f}) "
            f"radius={radius:.4f} max_dev={metrics['abs_max']:.4f} ({abs_max_pct:.2f}%) "
            f"rms={metrics['rms']:.4f} ({rms_pct:.2f}%) bbox_aspect={aspect:.4f}"
        )

        if abs_max_pct > args.max_radial_pct or rms_pct > args.max_rms_pct:
            ok = False

    print("RESULT: PASS" if ok else "RESULT: FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
