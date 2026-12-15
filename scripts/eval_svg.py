#!/usr/bin/env python3
"""
Evaluate SVG output for polygon kinks / jagged edges.

Usage: python3 scripts/eval_svg.py <svg_file>

Checks every <path> in the SVG for:
  - Concave (wrong-winding) vertices: these are kink artifacts in an
    otherwise-convex offset result.
  - Suspiciously short edges: an edge whose length is < 5% of the
    polygon's mean edge length is almost always an artifact seam.
  - Reports per-vertex turn angles so you can see the offending spots.

Exit code: 0 = clean, 1 = kinks found.
"""

import sys
import re
import math


# ---------------------------------------------------------------------------
# SVG path parsing
# ---------------------------------------------------------------------------

def parse_path_points(d):
    """Extract (x, y) vertex list from an SVG path 'd' attribute (M/L/Z only)."""
    nums = re.findall(r'[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?', d)
    pts = []
    for i in range(0, len(nums) - 1, 2):
        pts.append((float(nums[i]), float(nums[i + 1])))
    # Drop trailing duplicate of first vertex if present (closed path artefact)
    if len(pts) > 1:
        dx = pts[-1][0] - pts[0][0]
        dy = pts[-1][1] - pts[0][1]
        if dx * dx + dy * dy < 1e-9:
            pts.pop()
    return pts


def parse_svg_paths(svg_text):
    """Return list of vertex lists for every <path> in the SVG."""
    paths = []
    for m in re.finditer(r'\bd="([^"]*)"', svg_text):
        pts = parse_path_points(m.group(1))
        if len(pts) >= 3:
            paths.append(pts)
    return paths


# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------

def signed_area(pts):
    a = 0.0
    n = len(pts)
    for i in range(n):
        x0, y0 = pts[i]
        x1, y1 = pts[(i + 1) % n]
        a += x0 * y1 - x1 * y0
    return a * 0.5


def edge_len(a, b):
    return math.hypot(b[0] - a[0], b[1] - a[1])


def turn_sign(prev, curr, nxt):
    """Cross product sign of vectors (curr-prev) × (nxt-curr). Positive = CCW."""
    ax, ay = curr[0] - prev[0], curr[1] - prev[1]
    bx, by = nxt[0] - curr[0], nxt[1] - curr[1]
    return ax * by - ay * bx


def angle_deg(prev, curr, nxt):
    """Interior turn angle in degrees at curr (0 = straight, ±180 = hairpin)."""
    ax, ay = curr[0] - prev[0], curr[1] - prev[1]
    bx, by = nxt[0] - curr[0], nxt[1] - curr[1]
    la = math.hypot(ax, ay)
    lb = math.hypot(bx, by)
    if la < 1e-12 or lb < 1e-12:
        return 0.0
    cos_a = max(-1.0, min(1.0, (ax * bx + ay * by) / (la * lb)))
    cross = ax * by - ay * bx
    return math.degrees(math.acos(cos_a)) * (1 if cross >= 0 else -1)


# ---------------------------------------------------------------------------
# Kink detection
# ---------------------------------------------------------------------------

CONCAVE_THRESH = 0.0       # any wrong-winding turn counts
SHORT_EDGE_RATIO = 0.05    # edge < 5% of mean = suspicious


def evaluate_path(pts, path_index):
    n = len(pts)
    area = signed_area(pts)
    winding = 1 if area > 0 else -1  # +1 = CCW, -1 = CW

    edges = [edge_len(pts[i], pts[(i + 1) % n]) for i in range(n)]
    mean_edge = sum(edges) / n if n else 1.0
    short_thresh = mean_edge * SHORT_EDGE_RATIO

    kinks = []
    short_edges = []

    for i in range(n):
        prev = pts[(i - 1) % n]
        curr = pts[i]
        nxt = pts[(i + 1) % n]
        cross = turn_sign(prev, curr, nxt)
        ang = angle_deg(prev, curr, nxt)

        # A concave vertex has cross product opposite to polygon winding
        if cross * winding < -1e-9:
            kinks.append((i, curr, ang))

        # Short outgoing edge from this vertex
        if edges[i] < short_thresh and edges[i] > 1e-9:
            short_edges.append((i, pts[i], pts[(i + 1) % n], edges[i]))

    ok = len(kinks) == 0 and len(short_edges) == 0

    print(f"\n--- Path {path_index} ({n} vertices, area={area:.2f}, "
          f"mean_edge={mean_edge:.2f}) ---")

    if kinks:
        print(f"  CONCAVE KINKS ({len(kinks)}):")
        for idx, pt, ang in kinks:
            prev = pts[(idx - 1) % n]
            nxt  = pts[(idx + 1) % n]
            print(f"    vertex {idx:3d}: ({pt[0]:.3f},{pt[1]:.3f})  "
                  f"turn={ang:+.1f}°  "
                  f"prev=({prev[0]:.3f},{prev[1]:.3f})  "
                  f"next=({nxt[0]:.3f},{nxt[1]:.3f})")
    else:
        print("  Concave kinks: none")

    if short_edges:
        print(f"  SHORT EDGES (< {short_thresh:.3f}u, {SHORT_EDGE_RATIO*100:.0f}% of mean):")
        for idx, a, b, L in short_edges:
            print(f"    edge {idx}->{(idx+1)%n}: ({a[0]:.3f},{a[1]:.3f}) → "
                  f"({b[0]:.3f},{b[1]:.3f})  len={L:.4f}")
    else:
        print(f"  Short edges: none")

    # Print all vertices + turn angles for full picture
    print("  All vertices:")
    for i in range(n):
        prev = pts[(i - 1) % n]
        curr = pts[i]
        nxt  = pts[(i + 1) % n]
        ang  = angle_deg(prev, curr, nxt)
        flag = " <-- KINK" if any(k[0] == i for k in kinks) else ""
        print(f"    {i:3d}: ({curr[0]:8.3f}, {curr[1]:8.3f})  "
              f"turn={ang:+7.2f}°  edge_out={edges[i]:.3f}{flag}")

    return ok


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    if len(sys.argv) < 2:
        print("Usage: eval_svg.py <svg_file>")
        sys.exit(1)

    svg_file = sys.argv[1]
    with open(svg_file) as f:
        svg_text = f.read()

    paths = parse_svg_paths(svg_text)
    if not paths:
        print("No paths found in SVG.")
        sys.exit(1)

    print(f"Found {len(paths)} path(s) in {svg_file}")
    all_ok = True
    for i, pts in enumerate(paths):
        ok = evaluate_path(pts, i)
        all_ok = all_ok and ok

    print()
    if all_ok:
        print("RESULT: CLEAN — no kinks detected.")
        sys.exit(0)
    else:
        print("RESULT: KINKS FOUND — polygon is not clean.")
        sys.exit(1)


if __name__ == "__main__":
    main()
