#!/usr/bin/env python3
"""Crackle/cell noise from Voronoi blobs with gradient-driven edge jitter."""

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


@dataclass(frozen=True)
class Site:
    x: float
    y: float
    min_dist: float


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


class Perlin2D:
    def __init__(self, seed: int) -> None:
        rng = random.Random(seed)
        p = list(range(256))
        rng.shuffle(p)
        self.perm = p + p

    def _grad(self, h: int, x: float, y: float) -> float:
        h &= 7
        u = x if h < 4 else y
        v = y if h < 4 else x
        return (u if (h & 1) == 0 else -u) + (v if (h & 2) == 0 else -v)

    def noise(self, x: float, y: float) -> float:
        xi = math.floor(x) & 255
        yi = math.floor(y) & 255
        xf = x - math.floor(x)
        yf = y - math.floor(y)
        u = fade(xf)
        v = fade(yf)
        aa = self.perm[self.perm[xi] + yi]
        ab = self.perm[self.perm[xi] + yi + 1]
        ba = self.perm[self.perm[xi + 1] + yi]
        bb = self.perm[self.perm[xi + 1] + yi + 1]
        x1 = lerp(self._grad(aa, xf, yf), self._grad(ba, xf - 1, yf), u)
        x2 = lerp(self._grad(ab, xf, yf - 1), self._grad(bb, xf - 1, yf - 1), u)
        return lerp(x1, x2, v)


def fade(t: float) -> float:
    return t * t * t * (t * (t * 6 - 15) + 10)


def fbm_noise(
    noise: Perlin2D,
    x: float,
    y: float,
    octaves: int,
    persistence: float,
    lacunarity: float,
) -> float:
    amplitude = 1.0
    frequency = 1.0
    value = 0.0
    amp_sum = 0.0
    for _ in range(max(1, octaves)):
        value += noise.noise(x * frequency, y * frequency) * amplitude
        amp_sum += amplitude
        amplitude *= persistence
        frequency *= lacunarity
    if amp_sum <= 1e-6:
        return 0.0
    return value / amp_sum


class SpatialHash:
    def __init__(self, cell_size: float) -> None:
        self.cell_size = cell_size
        self.cells: dict[tuple[int, int], list[int]] = {}

    def _cell(self, x: float, y: float) -> tuple[int, int]:
        return (int(math.floor(x / self.cell_size)), int(math.floor(y / self.cell_size)))

    def insert(self, idx: int, site: Site) -> None:
        cell = self._cell(site.x, site.y)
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


def boundary_polygon(boundary: Boundary, segments: int) -> list[tuple[float, float]]:
    if boundary.kind == "circle":
        if boundary.radius is None:
            return []
        pts = []
        for i in range(segments):
            theta = (math.tau * i) / segments
            pts.append(
                (boundary.cx + math.cos(theta) * boundary.radius, boundary.cy + math.sin(theta) * boundary.radius)
            )
        return pts
    return [
        (boundary.left, boundary.top),
        (boundary.right, boundary.top),
        (boundary.right, boundary.bottom),
        (boundary.left, boundary.bottom),
    ]


def clip_polygon_halfplane(
    polygon: list[tuple[float, float]],
    normal: tuple[float, float],
    c: float,
) -> list[tuple[float, float]]:
    if not polygon:
        return []
    nx, ny = normal
    output: list[tuple[float, float]] = []
    prev = polygon[-1]
    prev_val = prev[0] * nx + prev[1] * ny - c
    prev_inside = prev_val <= 1e-9
    for curr in polygon:
        curr_val = curr[0] * nx + curr[1] * ny - c
        curr_inside = curr_val <= 1e-9
        if curr_inside != prev_inside:
            dx = curr[0] - prev[0]
            dy = curr[1] - prev[1]
            denom = dx * nx + dy * ny
            if abs(denom) > 1e-12:
                t = (c - (prev[0] * nx + prev[1] * ny)) / denom
                inter = (prev[0] + dx * t, prev[1] + dy * t)
                output.append(inter)
        if curr_inside:
            output.append(curr)
        prev = curr
        prev_inside = curr_inside
    return output


def polygon_area(poly: list[tuple[float, float]]) -> float:
    if len(poly) < 3:
        return 0.0
    area = 0.0
    for i in range(len(poly)):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % len(poly)]
        area += x1 * y2 - x2 * y1
    return area * 0.5


def spacing_for_tone(
    tone: float,
    min_spacing: float,
    max_spacing: float,
    gamma: float,
    mode: str,
) -> float:
    tone = clamp(tone, 0.0, 1.0)
    weight = tone if mode == "dark" else (1.0 - tone)
    return min_spacing + (max_spacing - min_spacing) * (weight**gamma)


def sample_sites(
    boundary: Boundary,
    gradient: Gradient,
    min_dist: float,
    max_dist: float,
    gamma: float,
    mode: str,
    target: int,
    tries: int,
    rng: random.Random,
) -> list[Site]:
    if target <= 0 or tries <= 0:
        return []
    min_dist = max(0.5, min_dist)
    max_dist = max(min_dist, max_dist)
    spatial = SpatialHash(min_dist)
    sites: list[Site] = []

    for _ in range(tries):
        if len(sites) >= target:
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
        local_min = spacing_for_tone(tone, min_dist, max_dist, gamma, mode)
        ok = True
        for idx in spatial.candidates(x, y, max_dist):
            other = sites[idx]
            req = 0.5 * (local_min + other.min_dist)
            if (x - other.x) * (x - other.x) + (y - other.y) * (y - other.y) < req * req:
                ok = False
                break
        if not ok:
            continue
        site = Site(x=x, y=y, min_dist=local_min)
        sites.append(site)
        spatial.insert(len(sites) - 1, site)
    return sites


def jitter_amplitude(
    x: float,
    y: float,
    gradient: Gradient,
    min_amp: float,
    max_amp: float,
    gamma: float,
    mode: str,
) -> float:
    tone = gradient.tone(x, y)
    weight = tone if mode == "dark" else (1.0 - tone)
    return min_amp + (max_amp - min_amp) * (weight**gamma)


def jitter_edge(
    a: tuple[float, float],
    b: tuple[float, float],
    gradient: Gradient,
    noise: Perlin2D,
    noise_scale: float,
    noise_octaves: int,
    noise_persistence: float,
    noise_lacunarity: float,
    min_amp: float,
    max_amp: float,
    gamma: float,
    mode: str,
    segment: float,
) -> list[tuple[float, float]]:
    ax, ay = a
    bx, by = b
    dx = bx - ax
    dy = by - ay
    length = math.hypot(dx, dy)
    if length <= 1e-6:
        return [a]
    ux = dx / length
    uy = dy / length
    nx = -uy
    ny = ux

    step = max(1.0, segment)
    steps = max(2, int(length / step) + 1)
    points: list[tuple[float, float]] = []
    for i in range(steps):
        t = i / (steps - 1)
        px = ax + dx * t
        py = ay + dy * t
        amp = jitter_amplitude(px, py, gradient, min_amp, max_amp, gamma, mode)
        scale = max(1e-6, noise_scale)
        nval = fbm_noise(
            noise,
            px / scale,
            py / scale,
            noise_octaves,
            noise_persistence,
            noise_lacunarity,
        )
        offset = nval * amp
        points.append((px + nx * offset, py + ny * offset))
    return points


def polygon_to_path(points: list[tuple[float, float]]) -> str:
    if len(points) < 2:
        return ""
    d = [f"M {points[0][0]:.2f} {points[0][1]:.2f}"]
    d.extend(f"L {x:.2f} {y:.2f}" for x, y in points[1:])
    d.append("Z")
    return " ".join(d)


def render_svg(
    width: float,
    height: float,
    paths: list[str],
    stroke: str,
    stroke_width: float,
    add_background: bool,
) -> str:
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width:.2f}" height="{height:.2f}" viewBox="0 0 {width:.2f} {height:.2f}">',
    ]
    if add_background:
        parts.append(
            f'<rect x="0" y="0" width="{width:.2f}" height="{height:.2f}" fill="white" />'
        )
    if paths:
        parts.append(
            f'<g fill="none" stroke="{stroke}" stroke-width="{stroke_width:.2f}" stroke-linejoin="round">'
        )
        for d in paths:
            parts.append(f'<path d="{d}" />')
        parts.append("</g>")
    parts.append("</svg>")
    return "\n".join(parts)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Crackle/cell noise via Voronoi cells with gradient-driven edge jitter."
    )
    parser.add_argument("--width", type=float, default=900.0)
    parser.add_argument("--height", type=float, default=700.0)
    parser.add_argument("--margin", type=float, default=30.0)
    parser.add_argument("--output", type=Path, default=Path("crackle_voronoi_jitter.svg"))

    parser.add_argument("--boundary", choices=["rect", "circle"], default="rect")
    parser.add_argument("--boundary-center-x", type=float, default=None)
    parser.add_argument("--boundary-center-y", type=float, default=None)
    parser.add_argument("--boundary-radius", type=float, default=None)
    parser.add_argument("--boundary-circle-segments", type=int, default=96)

    parser.add_argument("--gradient", choices=["vertical", "radial"], default="vertical")
    parser.add_argument("--gradient-center-x", type=float, default=None)
    parser.add_argument("--gradient-center-y", type=float, default=None)
    parser.add_argument("--gradient-radius", type=float, default=None)

    parser.add_argument("--site-target", type=int, default=180)
    parser.add_argument("--site-tries", type=int, default=35000)
    parser.add_argument("--site-min-dist", type=float, default=14.0)
    parser.add_argument("--site-max-dist", type=float, default=58.0)
    parser.add_argument("--site-gamma", type=float, default=1.15)
    parser.add_argument("--site-mode", choices=["dark", "light"], default="dark")

    parser.add_argument("--jitter-min", type=float, default=0.4)
    parser.add_argument("--jitter-max", type=float, default=6.0)
    parser.add_argument("--jitter-gamma", type=float, default=1.2)
    parser.add_argument("--jitter-mode", choices=["dark", "light"], default="dark")
    parser.add_argument("--jitter-segment", type=float, default=6.0)

    parser.add_argument("--noise-scale", type=float, default=120.0)
    parser.add_argument("--noise-octaves", type=int, default=3)
    parser.add_argument("--noise-persistence", type=float, default=0.5)
    parser.add_argument("--noise-lacunarity", type=float, default=2.0)

    parser.add_argument("--stroke", type=str, default="black")
    parser.add_argument("--stroke-width", type=float, default=0.6)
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

    sites = sample_sites(
        boundary,
        gradient,
        args.site_min_dist,
        args.site_max_dist,
        args.site_gamma,
        args.site_mode,
        args.site_target,
        args.site_tries,
        rng,
    )

    base_poly = boundary_polygon(boundary, max(12, args.boundary_circle_segments))
    noise = Perlin2D(seed)

    paths: list[str] = []
    for site in sites:
        cell = base_poly[:]
        for other in sites:
            if other is site:
                continue
            nx = other.x - site.x
            ny = other.y - site.y
            c = (site.x + other.x) * 0.5 * nx + (site.y + other.y) * 0.5 * ny
            cell = clip_polygon_halfplane(cell, (nx, ny), c)
            if len(cell) < 3:
                break
        if len(cell) < 3 or abs(polygon_area(cell)) < 1e-3:
            continue

        jittered: list[tuple[float, float]] = []
        edges = list(zip(cell, cell[1:] + cell[:1]))
        for idx, (a, b) in enumerate(edges):
            pts = jitter_edge(
                a,
                b,
                gradient,
                noise,
                args.noise_scale,
                args.noise_octaves,
                args.noise_persistence,
                args.noise_lacunarity,
                args.jitter_min,
                args.jitter_max,
                args.jitter_gamma,
                args.jitter_mode,
                args.jitter_segment,
            )
            if idx > 0 and pts:
                pts = pts[1:]
            jittered.extend(pts)
        if len(jittered) > 2:
            paths.append(polygon_to_path(jittered))

    svg = render_svg(
        args.width,
        args.height,
        paths,
        args.stroke,
        args.stroke_width,
        args.white_background,
    )
    args.output.write_text(svg, encoding="utf-8")


if __name__ == "__main__":
    main()
