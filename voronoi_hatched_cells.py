#!/usr/bin/env python3
"""Voronoi cells sized by gradient; filled with hatch lines per cell."""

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


def hsv_to_rgb(h: float, s: float, v: float) -> tuple[int, int, int]:
    h = (h % 1.0) * 6.0
    c = v * s
    x = c * (1.0 - abs((h % 2.0) - 1.0))
    if 0.0 <= h < 1.0:
        r1, g1, b1 = c, x, 0.0
    elif 1.0 <= h < 2.0:
        r1, g1, b1 = x, c, 0.0
    elif 2.0 <= h < 3.0:
        r1, g1, b1 = 0.0, c, x
    elif 3.0 <= h < 4.0:
        r1, g1, b1 = 0.0, x, c
    elif 4.0 <= h < 5.0:
        r1, g1, b1 = x, 0.0, c
    else:
        r1, g1, b1 = c, 0.0, x
    m = v - c
    return (
        int(round((r1 + m) * 255)),
        int(round((g1 + m) * 255)),
        int(round((b1 + m) * 255)),
    )


def palette_colors(count: int) -> list[str]:
    if count <= 1:
        return ["#000000"]
    base = [
        "#4e79a7",
        "#f28e2b",
        "#e15759",
        "#76b7b2",
        "#59a14f",
        "#edc948",
        "#b07aa1",
        "#ff9da7",
        "#9c755f",
        "#bab0ac",
        "#1f77b4",
        "#2ca02c",
    ]
    if count <= len(base):
        return base[:count]
    colors = base[:]
    for i in range(len(base), count):
        hue = (i * 0.61803398875) % 1.0
        r, g, b = hsv_to_rgb(hue, 0.7, 0.9)
        colors.append(f"#{r:02x}{g:02x}{b:02x}")
    return colors


@dataclass(frozen=True)
class Site:
    x: float
    y: float
    min_dist: float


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


def polygon_area(poly: list[tuple[float, float]]) -> float:
    if len(poly) < 3:
        return 0.0
    area = 0.0
    for i in range(len(poly)):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % len(poly)]
        area += x1 * y2 - x2 * y1
    return area * 0.5


def point_segment_distance(
    p: tuple[float, float],
    a: tuple[float, float],
    b: tuple[float, float],
) -> float:
    px, py = p
    ax, ay = a
    bx, by = b
    dx = bx - ax
    dy = by - ay
    if abs(dx) < 1e-12 and abs(dy) < 1e-12:
        return math.hypot(px - ax, py - ay)
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    t = clamp(t, 0.0, 1.0)
    cx = ax + dx * t
    cy = ay + dy * t
    return math.hypot(px - cx, py - cy)


def touches_boundary(
    poly: list[tuple[float, float]],
    boundary_edges: list[tuple[tuple[float, float], tuple[float, float]]],
    eps: float,
) -> bool:
    if eps <= 0:
        return False
    for p in poly:
        for a, b in boundary_edges:
            if point_segment_distance(p, a, b) <= eps:
                return True
    return False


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


def intersect_line_segment(
    p0: tuple[float, float],
    d: tuple[float, float],
    a: tuple[float, float],
    b: tuple[float, float],
) -> float | None:
    # Solve p0 + t d = a + u (b - a)
    dx, dy = d
    sx = b[0] - a[0]
    sy = b[1] - a[1]
    denom = dx * sy - dy * sx
    if abs(denom) < 1e-12:
        return None
    ax = a[0] - p0[0]
    ay = a[1] - p0[1]
    t = (ax * sy - ay * sx) / denom
    u = (ax * dy - ay * dx) / denom
    if 0.0 <= u <= 1.0:
        return t
    return None


def hatch_segments_for_polygon(
    polygon: list[tuple[float, float]],
    angle: float,
    spacing: float,
) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    if len(polygon) < 3 or spacing <= 0:
        return []
    dx = math.cos(angle)
    dy = math.sin(angle)
    nx = -dy
    ny = dx

    dots = [p[0] * nx + p[1] * ny for p in polygon]
    min_d = min(dots) - spacing * 2.0
    max_d = max(dots) + spacing * 2.0

    segments: list[tuple[tuple[float, float], tuple[float, float]]] = []
    d = min_d
    edges = list(zip(polygon, polygon[1:] + polygon[:1]))
    while d <= max_d:
        p0 = (nx * d, ny * d)
        ts: list[float] = []
        for a, b in edges:
            t = intersect_line_segment(p0, (dx, dy), a, b)
            if t is not None:
                ts.append(t)
        ts.sort()
        for i in range(0, len(ts) - 1, 2):
            t0 = ts[i]
            t1 = ts[i + 1]
            if t1 - t0 <= 1e-6:
                continue
            p1 = (p0[0] + dx * t0, p0[1] + dy * t0)
            p2 = (p0[0] + dx * t1, p0[1] + dy * t1)
            segments.append((p1, p2))
        d += spacing
    return segments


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
    crackle_mode: str,
    scribble_inertia: float,
    scribble_stiffness: float,
    scribble_overshoot: float,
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
    offset = 0.0
    velocity = 0.0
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
        target = nval * amp
        if crackle_mode == "scribble":
            inertia = clamp(scribble_inertia, 0.0, 0.99)
            stiffness = clamp(scribble_stiffness, 0.0, 1.0)
            velocity = velocity * inertia + (target - offset) * stiffness
            offset += velocity
            max_off = amp * max(1.0, scribble_overshoot)
            offset = clamp(offset, -max_off, max_off)
        else:
            offset = target
        points.append((px + nx * offset, py + ny * offset))
    return points


def cell_angle(
    mode: str,
    site: Site,
    boundary: Boundary,
    gradient: Gradient,
    tone_gamma: float,
    angle_min: float,
    angle_max: float,
    angle_bands: int,
    wave_scale: float,
    wave_amp: float,
    swirl_strength: float,
    noise: Perlin2D | None,
    noise_scale: float,
    noise_octaves: int,
    noise_persistence: float,
    noise_lacunarity: float,
    rng: random.Random,
) -> float:
    if mode == "fixed":
        return math.radians(angle_min)
    if mode == "random":
        return math.radians(rng.uniform(angle_min, angle_max))
    if mode == "radial":
        return math.atan2(site.y - boundary.cy, site.x - boundary.cx)
    if mode == "tangent":
        return math.atan2(site.y - boundary.cy, site.x - boundary.cx) + math.pi * 0.5
    if mode == "noise":
        if noise is None:
            return math.radians(angle_min)
        scale = max(1e-6, noise_scale)
        nx = (site.x - boundary.cx) / scale
        ny = (site.y - boundary.cy) / scale
        eps = 0.35
        f_x1 = fbm_noise(noise, nx + eps, ny, noise_octaves, noise_persistence, noise_lacunarity)
        f_x0 = fbm_noise(noise, nx - eps, ny, noise_octaves, noise_persistence, noise_lacunarity)
        f_y1 = fbm_noise(noise, nx, ny + eps, noise_octaves, noise_persistence, noise_lacunarity)
        f_y0 = fbm_noise(noise, nx, ny - eps, noise_octaves, noise_persistence, noise_lacunarity)
        gx = (f_x1 - f_x0) / (2.0 * eps)
        gy = (f_y1 - f_y0) / (2.0 * eps)
        if gx * gx + gy * gy < 1e-8:
            tone = gradient.tone(site.x, site.y) ** tone_gamma
            angle = lerp(angle_min, angle_max, tone)
            return math.radians(angle)
        return math.atan2(gy, gx) + math.pi * 0.5
    # tone
    tone = gradient.tone(site.x, site.y) ** tone_gamma
    if mode == "tone-bands":
        bands = max(1, angle_bands)
        tone = round(tone * (bands - 1)) / max(1, bands - 1)
    if mode == "tone-waves":
        scale = max(1e-6, wave_scale)
        wave = math.sin((site.x - boundary.cx) / scale) + math.cos((site.y - boundary.cy) / scale)
        tone = clamp(tone + (wave * 0.5) * wave_amp, 0.0, 1.0)
    angle = lerp(angle_min, angle_max, tone)
    if mode == "tone-swirl":
        swirl = math.atan2(site.y - boundary.cy, site.x - boundary.cx)
        angle += math.degrees(swirl) * swirl_strength
    return math.radians(angle)


def angle_color_index(
    angle: float,
    count: int,
    angle_min: float,
    angle_max: float,
) -> int:
    if count <= 1:
        return 0
    if angle_max > angle_min:
        span = math.radians(angle_max - angle_min)
        if span <= 1e-6:
            return 0
        a0 = math.radians(angle_min)
        t = (angle - a0) / span
        t = t - math.floor(t)
        return min(count - 1, max(0, int(t * count)))
    wrapped = angle % (math.tau)
    return min(count - 1, max(0, int((wrapped / math.tau) * count)))


def render_svg(
    width: float,
    height: float,
    line_segments: list[tuple[tuple[float, float], tuple[float, float], str]],
    crackle_paths: list[tuple[str, str]],
    outline_paths: list[tuple[str, str]],
    stroke: str,
    stroke_width: float,
    crackle_stroke: str,
    crackle_width: float,
    outline_stroke: str,
    outline_width: float,
    add_background: bool,
) -> str:
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width:.2f}" height="{height:.2f}" viewBox="0 0 {width:.2f} {height:.2f}">',
    ]
    if add_background:
        parts.append(
            f'<rect x="0" y="0" width="{width:.2f}" height="{height:.2f}" fill="white" />'
        )
    if line_segments:
        parts.append(f'<g fill="none" stroke-linecap="round">')
        for a, b, color in line_segments:
            parts.append(
                f'<line x1="{a[0]:.2f}" y1="{a[1]:.2f}" x2="{b[0]:.2f}" y2="{b[1]:.2f}" '
                f'stroke="{color}" stroke-width="{stroke_width:.2f}" />'
            )
        parts.append("</g>")
    if crackle_paths:
        parts.append(
            f'<g fill="none" stroke-width="{crackle_width:.2f}" stroke-linejoin="round">'
        )
        for d, color in crackle_paths:
            if d:
                parts.append(f'<path d="{d}" stroke="{color}" />')
        parts.append("</g>")
    if outline_paths:
        parts.append(
            f'<g fill="none" stroke-linejoin="round" stroke-width="{outline_width:.2f}">'
        )
        for d, color in outline_paths:
            if d:
                parts.append(f'<path d="{d}" stroke="{color}" />')
        parts.append("</g>")
    parts.append("</svg>")
    return "\n".join(parts)


def polygon_path(poly: list[tuple[float, float]]) -> str:
    if len(poly) < 2:
        return ""
    d = [f"M {poly[0][0]:.2f} {poly[0][1]:.2f}"]
    d.extend(f"L {x:.2f} {y:.2f}" for x, y in poly[1:])
    d.append("Z")
    return " ".join(d)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Voronoi cells sized by gradient; hatch direction per cell."
    )
    parser.add_argument("--width", type=float, default=900.0)
    parser.add_argument("--height", type=float, default=700.0)
    parser.add_argument("--margin", type=float, default=30.0)
    parser.add_argument("--output", type=Path, default=Path("voronoi_hatched_cells.svg"))

    parser.add_argument("--boundary", choices=["rect", "circle"], default="rect")
    parser.add_argument("--boundary-center-x", type=float, default=None)
    parser.add_argument("--boundary-center-y", type=float, default=None)
    parser.add_argument("--boundary-radius", type=float, default=None)
    parser.add_argument("--boundary-circle-segments", type=int, default=96)

    parser.add_argument("--gradient", choices=["vertical", "radial"], default="vertical")
    parser.add_argument("--gradient-center-x", type=float, default=None)
    parser.add_argument("--gradient-center-y", type=float, default=None)
    parser.add_argument("--gradient-radius", type=float, default=None)

    parser.add_argument("--site-target", type=int, default=220)
    parser.add_argument("--site-tries", type=int, default=40000)
    parser.add_argument("--site-min-dist", type=float, default=14.0)
    parser.add_argument("--site-max-dist", type=float, default=52.0)
    parser.add_argument("--site-gamma", type=float, default=1.2)
    parser.add_argument("--site-mode", choices=["dark", "light"], default="dark")

    parser.add_argument("--cell-style", choices=["hatch", "crackle", "both"], default="hatch")

    parser.add_argument("--hatch-spacing-min", type=float, default=2.4)
    parser.add_argument("--hatch-spacing-max", type=float, default=7.5)
    parser.add_argument("--hatch-spacing-gamma", type=float, default=1.2)
    parser.add_argument("--hatch-spacing-mode", choices=["dark", "light"], default="dark")

    parser.add_argument(
        "--hatch-angle-mode",
        choices=[
            "fixed",
            "random",
            "tone",
            "tone-bands",
            "tone-waves",
            "tone-swirl",
            "noise",
            "radial",
            "tangent",
        ],
        default="random",
    )
    parser.add_argument("--hatch-angle-min", type=float, default=0.0)
    parser.add_argument("--hatch-angle-max", type=float, default=180.0)
    parser.add_argument("--hatch-angle-gamma", type=float, default=1.0)
    parser.add_argument("--hatch-angle-bands", type=int, default=5)
    parser.add_argument("--hatch-angle-wave-scale", type=float, default=120.0)
    parser.add_argument("--hatch-angle-wave-amp", type=float, default=0.25)
    parser.add_argument("--hatch-angle-swirl-strength", type=float, default=0.35)
    parser.add_argument("--hatch-angle-noise-scale", type=float, default=180.0)
    parser.add_argument("--hatch-angle-noise-octaves", type=int, default=3)
    parser.add_argument("--hatch-angle-noise-persistence", type=float, default=0.5)
    parser.add_argument("--hatch-angle-noise-lacunarity", type=float, default=2.0)
    parser.add_argument("--hatch-angle-noise-seed", type=int, default=None)

    parser.add_argument("--colors", type=int, default=1)
    parser.add_argument("--color-mode", choices=["random", "direction"], default="random")

    parser.add_argument("--jitter-min", type=float, default=0.4)
    parser.add_argument("--jitter-max", type=float, default=6.0)
    parser.add_argument("--jitter-gamma", type=float, default=1.2)
    parser.add_argument("--jitter-mode", choices=["dark", "light"], default="dark")
    parser.add_argument("--jitter-segment", type=float, default=6.0)
    parser.add_argument(
        "--crackle-mode",
        choices=["noise", "scribble"],
        default="noise",
        help="Edge jitter mode for crackle outlines.",
    )
    parser.add_argument("--crackle-scribble-inertia", type=float, default=0.8)
    parser.add_argument("--crackle-scribble-stiffness", type=float, default=0.35)
    parser.add_argument("--crackle-scribble-overshoot", type=float, default=1.5)
    parser.add_argument("--crackle-noise-scale", type=float, default=120.0)
    parser.add_argument("--crackle-noise-octaves", type=int, default=3)
    parser.add_argument("--crackle-noise-persistence", type=float, default=0.5)
    parser.add_argument("--crackle-noise-lacunarity", type=float, default=2.0)
    parser.add_argument("--crackle-noise-seed", type=int, default=None)

    parser.add_argument("--stroke", type=str, default="black")
    parser.add_argument("--stroke-width", type=float, default=0.5)
    parser.add_argument("--crackle-stroke", type=str, default="black")
    parser.add_argument("--crackle-width", type=float, default=0.6)
    parser.add_argument(
        "--crackle-color-mode",
        choices=["black", "palette"],
        default="black",
        help="Use black crackle outlines or random palette colors per cell.",
    )
    parser.add_argument(
        "--outline",
        "--cell-outline",
        dest="outline",
        action="store_true",
        help="Draw black outlines around each cell.",
    )
    parser.add_argument("--outline-stroke", type=str, default="black")
    parser.add_argument("--outline-width", type=float, default=0.4)
    parser.add_argument(
        "--outline-color-mode",
        choices=["black", "palette"],
        default="black",
        help="Use black outlines or random palette colors per cell.",
    )
    parser.add_argument(
        "--truncate",
        action="store_true",
        help="Clip cells that intersect the boundary (default).",
    )
    parser.add_argument(
        "--drop-clipped",
        action="store_true",
        help="Drop cells that intersect the boundary instead of clipping.",
    )
    parser.add_argument("--drop-clipped-epsilon", type=float, default=0.6)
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
    boundary_edges = list(zip(base_poly, base_poly[1:] + base_poly[:1]))
    line_segments: list[tuple[tuple[float, float], tuple[float, float], str]] = []
    crackle_paths: list[tuple[str, str]] = []
    outline_paths: list[tuple[str, str]] = []
    palette = palette_colors(args.colors)
    noise = None
    if args.hatch_angle_mode == "noise":
        noise_seed = args.hatch_angle_noise_seed
        if noise_seed is None:
            noise_seed = seed
        noise = Perlin2D(noise_seed)
    crackle_noise = None
    if args.cell_style in ("crackle", "both"):
        crackle_seed = args.crackle_noise_seed
        if crackle_seed is None:
            crackle_seed = seed + 1
        crackle_noise = Perlin2D(crackle_seed)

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
        if args.drop_clipped:
            if touches_boundary(cell, boundary_edges, args.drop_clipped_epsilon):
                continue
        if args.outline:
            if args.outline_color_mode == "palette" and len(palette) > 1:
                outline_color = palette[rng.randrange(0, len(palette))]
            else:
                outline_color = args.outline_stroke
            outline_paths.append((polygon_path(cell), outline_color))

        if args.cell_style in ("hatch", "both"):
            tone = gradient.tone(site.x, site.y)
            spacing = spacing_for_tone(
                tone,
                args.hatch_spacing_min,
                args.hatch_spacing_max,
                args.hatch_spacing_gamma,
                args.hatch_spacing_mode,
            )
            angle = cell_angle(
                args.hatch_angle_mode,
                site,
                boundary,
                gradient,
                args.hatch_angle_gamma,
                args.hatch_angle_min,
                args.hatch_angle_max,
                args.hatch_angle_bands,
                args.hatch_angle_wave_scale,
                args.hatch_angle_wave_amp,
                args.hatch_angle_swirl_strength,
                noise,
                args.hatch_angle_noise_scale,
                args.hatch_angle_noise_octaves,
                args.hatch_angle_noise_persistence,
                args.hatch_angle_noise_lacunarity,
                rng,
            )
            if args.color_mode == "direction":
                idx = angle_color_index(
                    angle,
                    len(palette),
                    args.hatch_angle_min,
                    args.hatch_angle_max,
                )
                color = palette[idx]
            else:
                color = palette[rng.randrange(0, len(palette))]
            segments = hatch_segments_for_polygon(cell, angle, spacing)
            for seg in segments:
                line_segments.append((seg[0], seg[1], color))

        if args.cell_style in ("crackle", "both") and crackle_noise is not None:
            jittered: list[tuple[float, float]] = []
            edges = list(zip(cell, cell[1:] + cell[:1]))
            for idx, (a, b) in enumerate(edges):
                pts = jitter_edge(
                    a,
                    b,
                    gradient,
                    crackle_noise,
                    args.crackle_noise_scale,
                    args.crackle_noise_octaves,
                    args.crackle_noise_persistence,
                    args.crackle_noise_lacunarity,
                    args.jitter_min,
                    args.jitter_max,
                    args.jitter_gamma,
                    args.jitter_mode,
                    args.jitter_segment,
                    args.crackle_mode,
                    args.crackle_scribble_inertia,
                    args.crackle_scribble_stiffness,
                    args.crackle_scribble_overshoot,
                )
                if idx > 0 and pts:
                    pts = pts[1:]
                jittered.extend(pts)
            if len(jittered) > 2:
                if args.crackle_color_mode == "palette" and len(palette) > 1:
                    crackle_color = palette[rng.randrange(0, len(palette))]
                else:
                    crackle_color = args.crackle_stroke
                crackle_paths.append((polygon_path(jittered), crackle_color))

    svg = render_svg(
        args.width,
        args.height,
        line_segments,
        crackle_paths,
        outline_paths,
        args.stroke,
        args.stroke_width,
        args.crackle_stroke,
        args.crackle_width,
        args.outline_stroke,
        args.outline_width,
        args.white_background,
    )
    args.output.write_text(svg, encoding="utf-8")


if __name__ == "__main__":
    main()
