#!/usr/bin/env python3
"""Halftone-style dithering with configurable patterns and gradients."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import math
from pathlib import Path
import random


@dataclass(frozen=True)
class Boundary:
    kind: str
    left: float
    right: float
    top: float
    bottom: float
    cx: float
    cy: float
    radius: float | None

    def contains(self, x: float, y: float) -> bool:
        if self.kind == "circle":
            if self.radius is None:
                return False
            return math.hypot(x - self.cx, y - self.cy) <= self.radius
        return self.left <= x <= self.right and self.top <= y <= self.bottom


@dataclass(frozen=True)
class Gradient:
    kind: str
    top: float
    bottom: float
    cx: float
    cy: float
    radius: float

    def tone(self, x: float, y: float) -> float:
        if self.kind == "radial":
            if self.radius <= 0:
                return 0.0
            return clamp(math.hypot(x - self.cx, y - self.cy) / self.radius, 0.0, 1.0)
        if self.bottom == self.top:
            return 0.0
        return clamp((y - self.top) / (self.bottom - self.top), 0.0, 1.0)


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


@dataclass(frozen=True)
class StipplePoint:
    x: float
    y: float
    min_dist: float


class SpatialHash:
    def __init__(self, cell_size: float) -> None:
        self.cell_size = cell_size
        self.cells: dict[tuple[int, int], list[int]] = {}

    def _cell(self, x: float, y: float) -> tuple[int, int]:
        return (int(math.floor(x / self.cell_size)), int(math.floor(y / self.cell_size)))

    def insert(self, idx: int, point: StipplePoint) -> None:
        cell = self._cell(point.x, point.y)
        self.cells.setdefault(cell, []).append(idx)

    def candidates(self, x: float, y: float, reach: float) -> list[int]:
        if reach <= 0:
            return []
        radius = int(math.ceil(reach / self.cell_size))
        cx, cy = self._cell(x, y)
        result: list[int] = []
        for j in range(cy - radius, cy + radius + 1):
            for i in range(cx - radius, cx + radius + 1):
                result.extend(self.cells.get((i, j), []))
        return result


def build_boundary(
    width: float,
    height: float,
    margin: float,
    boundary_kind: str,
    center_x: float | None,
    center_y: float | None,
    radius: float | None,
) -> Boundary:
    draw_w = width - margin * 2.0
    draw_h = height - margin * 2.0
    if draw_w <= 0 or draw_h <= 0:
        raise ValueError("Margins leave no drawable area.")

    if boundary_kind == "circle":
        cx = center_x if center_x is not None else width * 0.5
        cy = center_y if center_y is not None else height * 0.5
        r = radius if radius is not None else min(draw_w, draw_h) * 0.5
        if r <= 0:
            raise ValueError("--boundary-radius must be > 0.")
        return Boundary(
            kind="circle",
            left=cx - r,
            right=cx + r,
            top=cy - r,
            bottom=cy + r,
            cx=cx,
            cy=cy,
            radius=r,
        )

    return Boundary(
        kind="rect",
        left=margin,
        right=width - margin,
        top=margin,
        bottom=height - margin,
        cx=width * 0.5,
        cy=height * 0.5,
        radius=None,
    )


def build_gradient(
    boundary: Boundary,
    width: float,
    height: float,
    margin: float,
    gradient_kind: str,
    center_x: float | None,
    center_y: float | None,
    radius: float | None,
) -> Gradient:
    draw_w = width - margin * 2.0
    draw_h = height - margin * 2.0
    if gradient_kind == "radial":
        gx = center_x if center_x is not None else boundary.cx
        gy = center_y if center_y is not None else boundary.cy
        if radius is not None:
            gr = radius
        else:
            gr = boundary.radius if boundary.radius is not None else min(draw_w, draw_h) * 0.5
        if gr <= 0:
            raise ValueError("--gradient-radius must be > 0.")
        return Gradient(
            kind="radial",
            top=boundary.top,
            bottom=boundary.bottom,
            cx=gx,
            cy=gy,
            radius=gr,
        )

    return Gradient(
        kind="vertical",
        top=boundary.top,
        bottom=boundary.bottom,
        cx=boundary.cx,
        cy=boundary.cy,
        radius=boundary.radius if boundary.radius is not None else min(draw_w, draw_h) * 0.5,
    )


def line_rect_segment(
    x0: float,
    y0: float,
    dx: float,
    dy: float,
    left: float,
    right: float,
    top: float,
    bottom: float,
) -> tuple[tuple[float, float], tuple[float, float]] | None:
    intersections: list[tuple[float, float, float]] = []
    if abs(dx) > 1e-9:
        t = (left - x0) / dx
        y = y0 + t * dy
        if top - 1e-6 <= y <= bottom + 1e-6:
            intersections.append((t, left, y))
        t = (right - x0) / dx
        y = y0 + t * dy
        if top - 1e-6 <= y <= bottom + 1e-6:
            intersections.append((t, right, y))
    if abs(dy) > 1e-9:
        t = (top - y0) / dy
        x = x0 + t * dx
        if left - 1e-6 <= x <= right + 1e-6:
            intersections.append((t, x, top))
        t = (bottom - y0) / dy
        x = x0 + t * dx
        if left - 1e-6 <= x <= right + 1e-6:
            intersections.append((t, x, bottom))

    if len(intersections) < 2:
        return None
    intersections.sort(key=lambda v: v[0])
    _, x1, y1 = intersections[0]
    _, x2, y2 = intersections[-1]
    return (x1, y1), (x2, y2)


def line_circle_segment(
    x0: float,
    y0: float,
    dx: float,
    dy: float,
    cx: float,
    cy: float,
    r: float,
) -> tuple[tuple[float, float], tuple[float, float]] | None:
    vx = cx - x0
    vy = cy - y0
    t0 = vx * dx + vy * dy
    dist_sq = (vx * vx + vy * vy) - t0 * t0
    if dist_sq > r * r:
        return None
    dt = math.sqrt(max(0.0, r * r - dist_sq))
    t1 = t0 - dt
    t2 = t0 + dt
    return (x0 + dx * t1, y0 + dy * t1), (x0 + dx * t2, y0 + dy * t2)


def ordered_matrix(name: str) -> list[list[float]] | None:
    if name == "bayer2":
        return [
            [0, 2],
            [3, 1],
        ]
    if name == "bayer4":
        return [
            [0, 8, 2, 10],
            [12, 4, 14, 6],
            [3, 11, 1, 9],
            [15, 7, 13, 5],
        ]
    if name == "bayer8":
        return [
            [0, 32, 8, 40, 2, 34, 10, 42],
            [48, 16, 56, 24, 50, 18, 58, 26],
            [12, 44, 4, 36, 14, 46, 6, 38],
            [60, 28, 52, 20, 62, 30, 54, 22],
            [3, 35, 11, 43, 1, 33, 9, 41],
            [51, 19, 59, 27, 49, 17, 57, 25],
            [15, 47, 7, 39, 13, 45, 5, 37],
            [63, 31, 55, 23, 61, 29, 53, 21],
        ]
    return None


def dither_value(i: int, j: int, matrix: list[list[float]] | None) -> float:
    if matrix is None:
        return 0.5
    n = len(matrix)
    return (matrix[j % n][i % n] + 0.5) / (n * n)


def map_weight(
    tone: float,
    mode: str,
    gamma: float,
) -> float:
    tone = clamp(tone, 0.0, 1.0)
    weight = tone if mode == "dark" else (1.0 - tone)
    return clamp(weight, 0.0, 1.0) ** gamma


def stipple_points(
    boundary: Boundary,
    gradient: Gradient,
    min_dist: float,
    max_dist: float,
    target: int,
    tries: int,
    tone_mode: str,
    tone_gamma: float,
    rng: random.Random,
) -> list[StipplePoint]:
    if target <= 0 or tries <= 0:
        return []
    min_dist = max(0.1, min_dist)
    max_dist = max(min_dist, max_dist)
    cell_size = min_dist
    spatial = SpatialHash(cell_size)
    points: list[StipplePoint] = []
    max_reach = max_dist

    for _ in range(tries):
        if len(points) >= target:
            break
        if boundary.kind == "circle":
            if boundary.radius is None:
                break
            r = math.sqrt(rng.random()) * boundary.radius
            theta = rng.uniform(0.0, math.tau)
            x = boundary.cx + math.cos(theta) * r
            y = boundary.cy + math.sin(theta) * r
        else:
            x = rng.uniform(boundary.left, boundary.right)
            y = rng.uniform(boundary.top, boundary.bottom)

        if not boundary.contains(x, y):
            continue
        tone = gradient.tone(x, y)
        weight = map_weight(tone, tone_mode, tone_gamma)
        local_min = lerp(max_dist, min_dist, weight)
        ok = True
        for idx in spatial.candidates(x, y, max_reach):
            other = points[idx]
            req = 0.5 * (local_min + other.min_dist)
            if (x - other.x) * (x - other.x) + (y - other.y) * (y - other.y) < req * req:
                ok = False
                break
        if not ok:
            continue
        point = StipplePoint(x=x, y=y, min_dist=local_min)
        points.append(point)
        spatial.insert(len(points) - 1, point)
    return points


def grid_points(
    boundary: Boundary,
    angle: float,
    spacing: float,
    grid: str,
) -> list[tuple[int, int, float, float]]:
    if spacing <= 0:
        return []
    cx = boundary.cx
    cy = boundary.cy
    gx = math.cos(angle)
    gy = math.sin(angle)
    px = -gy
    py = gx
    corners = [
        (boundary.left, boundary.top),
        (boundary.right, boundary.top),
        (boundary.right, boundary.bottom),
        (boundary.left, boundary.bottom),
    ]
    projections_u = []
    projections_v = []
    for x, y in corners:
        vx = x - cx
        vy = y - cy
        projections_u.append(vx * gx + vy * gy)
        projections_v.append(vx * px + vy * py)
    min_u = min(projections_u) - spacing * 2.0
    max_u = max(projections_u) + spacing * 2.0
    row_spacing = spacing if grid == "square" else spacing * math.sqrt(3) * 0.5
    min_v = min(projections_v) - row_spacing * 2.0
    max_v = max(projections_v) + row_spacing * 2.0

    i_min = int(math.floor(min_u / spacing)) - 1
    i_max = int(math.ceil(max_u / spacing)) + 1
    j_min = int(math.floor(min_v / row_spacing)) - 1
    j_max = int(math.ceil(max_v / row_spacing)) + 1

    points: list[tuple[int, int, float, float]] = []
    for j in range(j_min, j_max + 1):
        offset = spacing * 0.5 if grid == "hex" and (j % 2 != 0) else 0.0
        v = j * row_spacing
        for i in range(i_min, i_max + 1):
            u = i * spacing + offset
            x = cx + u * gx + v * px
            y = cy + u * gy + v * py
            points.append((i, j, x, y))
    return points


def render_svg(
    width: float,
    height: float,
    shapes: list[str],
    stroke: str,
    stroke_width: float,
    fill: str,
    add_background: bool,
) -> str:
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width:.2f}" height="{height:.2f}" viewBox="0 0 {width:.2f} {height:.2f}">',
    ]
    if add_background:
        parts.append(
            f'<rect x="0" y="0" width="{width:.2f}" height="{height:.2f}" fill="white" />'
        )
    if shapes:
        parts.append(
            f'<g fill="{fill}" stroke="{stroke}" stroke-width="{stroke_width:.2f}" stroke-linecap="round" stroke-linejoin="round">'
        )
        parts.extend(shapes)
        parts.append("</g>")
    parts.append("</svg>")
    return "\n".join(parts)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Halftone-style dithering with configurable patterns."
    )
    parser.add_argument("--width", type=float, default=900.0)
    parser.add_argument("--height", type=float, default=700.0)
    parser.add_argument("--margin", type=float, default=30.0)
    parser.add_argument("--output", type=Path, default=Path("halftone_dither.svg"))

    parser.add_argument("--boundary", choices=["rect", "circle"], default="rect")
    parser.add_argument("--boundary-center-x", type=float, default=None)
    parser.add_argument("--boundary-center-y", type=float, default=None)
    parser.add_argument("--boundary-radius", type=float, default=None)

    parser.add_argument("--gradient", choices=["vertical", "radial"], default="vertical")
    parser.add_argument("--gradient-center-x", type=float, default=None)
    parser.add_argument("--gradient-center-y", type=float, default=None)
    parser.add_argument("--gradient-radius", type=float, default=None)

    parser.add_argument(
        "--pattern",
        choices=["dots", "squares", "diamonds", "lines", "rings", "stipple"],
        default="dots",
    )
    parser.add_argument("--grid", choices=["square", "hex"], default="square")
    parser.add_argument("--cell", type=float, default=18.0)
    parser.add_argument("--angle", type=float, default=30.0, help="Degrees.")

    parser.add_argument("--tone-mode", choices=["dark", "light"], default="dark")
    parser.add_argument("--tone-gamma", type=float, default=1.1)
    parser.add_argument("--size-min", type=float, default=0.1, help="Fraction of cell.")
    parser.add_argument("--size-max", type=float, default=0.95, help="Fraction of cell.")
    parser.add_argument("--line-min-width", type=float, default=0.4)
    parser.add_argument("--line-max-width", type=float, default=6.0)
    parser.add_argument("--ring-width", type=float, default=0.22, help="Fraction of size.")

    parser.add_argument("--dither", choices=["none", "bayer2", "bayer4", "bayer8"], default="bayer4")
    parser.add_argument("--dither-strength", type=float, default=0.7)
    parser.add_argument("--binary", action="store_true", help="Use binary on/off dots.")

    parser.add_argument("--stipple-target", type=int, default=8000)
    parser.add_argument("--stipple-tries", type=int, default=120000)
    parser.add_argument("--stipple-min-dist", type=float, default=2.2)
    parser.add_argument("--stipple-max-dist", type=float, default=10.0)
    parser.add_argument("--stipple-dot-size", type=float, default=1.3)

    parser.add_argument("--stroke", type=str, default="black")
    parser.add_argument("--stroke-width", type=float, default=0.4)
    parser.add_argument("--fill", type=str, default="black")
    parser.add_argument("--white-background", action="store_true")
    parser.add_argument("--seed", type=int, default=None)

    return parser.parse_args()


def main() -> None:
    args = parse_args()
    seed = args.seed
    if seed is None:
        seed = random.randrange(0, 2**32 - 1)
    rng = random.Random(seed)
    print(f"Seed: {seed}")
    boundary = build_boundary(
        args.width,
        args.height,
        args.margin,
        args.boundary,
        args.boundary_center_x,
        args.boundary_center_y,
        args.boundary_radius,
    )
    gradient = build_gradient(
        boundary,
        args.width,
        args.height,
        args.margin,
        args.gradient,
        args.gradient_center_x,
        args.gradient_center_y,
        args.gradient_radius,
    )

    angle = math.radians(args.angle)
    matrix = None if args.dither == "none" else ordered_matrix(args.dither)
    shapes: list[str] = []

    if args.pattern == "lines":
        spacing = args.cell
        dx = math.cos(angle)
        dy = math.sin(angle)
        nx = -dy
        ny = dx

        corners = [
            (boundary.left, boundary.top),
            (boundary.right, boundary.top),
            (boundary.right, boundary.bottom),
            (boundary.left, boundary.bottom),
        ]
        projections = []
        for x, y in corners:
            projections.append((x - boundary.cx) * nx + (y - boundary.cy) * ny)
        min_d = min(projections) - spacing * 2.0
        max_d = max(projections) + spacing * 2.0
        count = int(math.floor((max_d - min_d) / spacing)) + 1

        for j in range(count):
            d = min_d + j * spacing
            x0 = boundary.cx + nx * d
            y0 = boundary.cy + ny * d
            if boundary.kind == "circle":
                if boundary.radius is None:
                    continue
                seg = line_circle_segment(x0, y0, dx, dy, boundary.cx, boundary.cy, boundary.radius)
            else:
                seg = line_rect_segment(
                    x0,
                    y0,
                    dx,
                    dy,
                    boundary.left,
                    boundary.right,
                    boundary.top,
                    boundary.bottom,
                )
            if seg is None:
                continue
            (sx, sy), (ex, ey) = seg
            mx = (sx + ex) * 0.5
            my = (sy + ey) * 0.5
            tone = gradient.tone(mx, my)
            dither = dither_value(j, 0, matrix)
            if args.binary:
                weight = 1.0 if tone > dither else 0.0
            else:
                tone = clamp(tone + (dither - 0.5) * args.dither_strength, 0.0, 1.0)
                weight = map_weight(tone, args.tone_mode, args.tone_gamma)
            width = args.line_min_width + (args.line_max_width - args.line_min_width) * weight
            if width <= 0:
                continue
            shapes.append(
                f'<line x1="{sx:.2f}" y1="{sy:.2f}" x2="{ex:.2f}" y2="{ey:.2f}" '
                f'stroke="{args.stroke}" stroke-width="{width:.2f}" stroke-linecap="round" />'
            )
    elif args.pattern == "stipple":
        points = stipple_points(
            boundary,
            gradient,
            args.stipple_min_dist,
            args.stipple_max_dist,
            args.stipple_target,
            args.stipple_tries,
            args.tone_mode,
            args.tone_gamma,
            rng,
        )
        for point in points:
            r = max(0.1, args.stipple_dot_size)
            shapes.append(f'<circle cx="{point.x:.2f}" cy="{point.y:.2f}" r="{r:.2f}" />')
    else:
        points = grid_points(boundary, angle, args.cell, args.grid)
        for i, j, x, y in points:
            if not boundary.contains(x, y):
                continue
            tone = gradient.tone(x, y)
            dither = dither_value(i, j, matrix)
            if args.binary:
                weight = 1.0 if tone > dither else 0.0
            else:
                tone = clamp(tone + (dither - 0.5) * args.dither_strength, 0.0, 1.0)
                weight = map_weight(tone, args.tone_mode, args.tone_gamma)
            size = args.size_min + (args.size_max - args.size_min) * weight
            size = max(0.0, size) * args.cell
            if size <= 1e-6:
                continue

            if args.pattern == "dots":
                r = size * 0.5
                shapes.append(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{r:.2f}" />')
            elif args.pattern == "squares":
                half = size * 0.5
                shapes.append(
                    f'<rect x="{x - half:.2f}" y="{y - half:.2f}" width="{size:.2f}" height="{size:.2f}" />'
                )
            elif args.pattern == "diamonds":
                half = size * 0.5
                points_str = " ".join(
                    [
                        f"{x:.2f},{(y - half):.2f}",
                        f"{(x + half):.2f},{y:.2f}",
                        f"{x:.2f},{(y + half):.2f}",
                        f"{(x - half):.2f},{y:.2f}",
                    ]
                )
                shapes.append(f'<polygon points="{points_str}" />')
            elif args.pattern == "rings":
                r = size * 0.5
                ring_w = max(0.2, r * args.ring_width)
                shapes.append(
                    f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{r:.2f}" fill="none" '
                    f'stroke="{args.stroke}" stroke-width="{ring_w:.2f}" />'
                )

    svg = render_svg(
        args.width,
        args.height,
        shapes,
        args.stroke,
        args.stroke_width,
        args.fill,
        args.white_background,
    )
    args.output.write_text(svg, encoding="utf-8")


if __name__ == "__main__":
    main()
