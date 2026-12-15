#!/usr/bin/env python3
"""Streamlines of a vector field with gradient-driven density."""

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

    def contains(self, x: float, y: float, pad: float = 0.0) -> bool:
        if self.kind == "circle":
            if self.radius is None:
                return False
            return math.hypot(x - self.cx, y - self.cy) + pad <= self.radius
        return (
            (x - pad) >= self.left
            and (x + pad) <= self.right
            and (y - pad) >= self.top
            and (y + pad) <= self.bottom
        )

    def sample_point(self, rng: random.Random) -> tuple[float, float]:
        if self.kind == "circle":
            if self.radius is None:
                return (self.cx, self.cy)
            r = math.sqrt(rng.random()) * self.radius
            theta = rng.uniform(0.0, math.tau)
            return (self.cx + math.cos(theta) * r, self.cy + math.sin(theta) * r)
        return (rng.uniform(self.left, self.right), rng.uniform(self.top, self.bottom))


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


def biased_value(u: float, bias: float, invert: bool) -> float:
    if bias == 1.0:
        return u
    if invert:
        return u**bias
    return 1.0 - (1.0 - u) ** bias


def separation_for_tone(
    tone: float,
    min_sep: float,
    max_sep: float,
    gamma: float,
    density_mode: str,
) -> float:
    tone = clamp(tone, 0.0, 1.0)
    weight = tone if density_mode == "dark" else (1.0 - tone)
    return max_sep - (max_sep - min_sep) * (weight**gamma)


@dataclass(frozen=True)
class HashPoint:
    x: float
    y: float
    sep: float


class SpatialHash:
    def __init__(self, cell_size: float) -> None:
        self.cell_size = cell_size
        self.cells: dict[tuple[int, int], list[int]] = {}

    def _cell(self, x: float, y: float) -> tuple[int, int]:
        return (int(math.floor(x / self.cell_size)), int(math.floor(y / self.cell_size)))

    def insert(self, idx: int, point: HashPoint) -> None:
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


def normalize(vx: float, vy: float) -> tuple[float, float]:
    mag = math.hypot(vx, vy)
    if mag <= 1e-9:
        return 0.0, 0.0
    return vx / mag, vy / mag


def vector_field(
    x: float,
    y: float,
    field: str,
    boundary: Boundary,
    frequency: float,
    angle: float,
) -> tuple[float, float]:
    if field == "uniform":
        return math.cos(angle), math.sin(angle)
    if field == "swirl":
        vx = -(y - boundary.cy)
        vy = x - boundary.cx
        return normalize(vx, vy)
    if field == "radial":
        return normalize(x - boundary.cx, y - boundary.cy)
    if field == "saddle":
        return normalize(x - boundary.cx, -(y - boundary.cy))
    # waves
    vx = math.sin((y - boundary.cy) * frequency)
    vy = math.cos((x - boundary.cx) * frequency)
    return normalize(vx, vy)


def sample_point_for_gradient(
    boundary: Boundary,
    gradient: Gradient,
    bias: float,
    invert: bool,
    rng: random.Random,
    max_tries: int = 10,
) -> tuple[float, float]:
    if gradient.kind == "vertical":
        height = gradient.bottom - gradient.top
        if height <= 0:
            return boundary.sample_point(rng)
        for _ in range(max_tries):
            y_norm = biased_value(rng.random(), bias, invert)
            y = gradient.top + y_norm * height
            if boundary.kind == "circle":
                if boundary.radius is None:
                    continue
                dy = y - boundary.cy
                if abs(dy) > boundary.radius:
                    continue
                dx = math.sqrt(max(0.0, boundary.radius * boundary.radius - dy * dy))
                x = rng.uniform(boundary.cx - dx, boundary.cx + dx)
            else:
                x = rng.uniform(boundary.left, boundary.right)
            return x, y
    if gradient.kind == "radial":
        for _ in range(max_tries):
            r_norm = biased_value(rng.random(), bias, invert)
            r = math.sqrt(clamp(r_norm, 0.0, 1.0)) * gradient.radius
            theta = rng.uniform(0.0, math.tau)
            x = gradient.cx + math.cos(theta) * r
            y = gradient.cy + math.sin(theta) * r
            if boundary.contains(x, y):
                return x, y
    return boundary.sample_point(rng)


def too_close(
    x: float,
    y: float,
    local_sep: float,
    points: list[HashPoint],
    spatial: SpatialHash,
) -> bool:
    reach = local_sep * 1.6
    for idx in spatial.candidates(x, y, reach):
        other = points[idx]
        min_sep = 0.5 * (local_sep + other.sep)
        dx = x - other.x
        dy = y - other.y
        if dx * dx + dy * dy < min_sep * min_sep:
            return True
    return False


def trace_streamline(
    start: tuple[float, float],
    boundary: Boundary,
    gradient: Gradient,
    field: str,
    frequency: float,
    angle: float,
    step_size: float,
    max_steps: int,
    min_sep: float,
    max_sep: float,
    sep_gamma: float,
    density_mode: str,
    sampling_factor: float,
    points: list[HashPoint],
    spatial: SpatialHash,
    existing_only: bool,
) -> list[tuple[float, float]]:
    sx, sy = start
    if not boundary.contains(sx, sy):
        return []

    line: list[tuple[float, float]] = [(sx, sy)]
    for direction in (1.0, -1.0):
        x = sx
        y = sy
        for _ in range(max_steps):
            vx, vy = vector_field(x, y, field, boundary, frequency, angle)
            if vx == 0.0 and vy == 0.0:
                break
            nx = x + vx * step_size * direction
            ny = y + vy * step_size * direction
            if not boundary.contains(nx, ny):
                break
            tone = gradient.tone(nx, ny)
            local_sep = separation_for_tone(tone, min_sep, max_sep, sep_gamma, density_mode)
            if too_close(nx, ny, local_sep * sampling_factor, points, spatial):
                break
            if direction < 0:
                line.insert(0, (nx, ny))
            else:
                line.append((nx, ny))
            if not existing_only:
                points.append(HashPoint(nx, ny, local_sep))
                spatial.insert(len(points) - 1, points[-1])
            x = nx
            y = ny
    return line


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
            f'<g fill="none" stroke="{stroke}" stroke-width="{stroke_width:.2f}" stroke-linecap="round" stroke-linejoin="round">'
        )
        for d in paths:
            if d:
                parts.append(f'<path d="{d}" />')
        parts.append("</g>")
    parts.append("</svg>")
    return "\n".join(parts)


def svg_path(points: list[tuple[float, float]]) -> str:
    if len(points) < 2:
        return ""
    d = [f"M {points[0][0]:.2f} {points[0][1]:.2f}"]
    d.extend(f"L {x:.2f} {y:.2f}" for x, y in points[1:])
    return " ".join(d)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Streamlines of a vector field with gradient-driven density."
    )
    parser.add_argument("--width", type=float, default=900.0)
    parser.add_argument("--height", type=float, default=700.0)
    parser.add_argument("--margin", type=float, default=30.0)
    parser.add_argument("--output", type=Path, default=Path("flow_field_streamlines.svg"))

    parser.add_argument("--boundary", choices=["rect", "circle"], default="rect")
    parser.add_argument("--boundary-center-x", type=float, default=None)
    parser.add_argument("--boundary-center-y", type=float, default=None)
    parser.add_argument("--boundary-radius", type=float, default=None)

    parser.add_argument("--gradient", choices=["vertical", "radial"], default="vertical")
    parser.add_argument("--gradient-center-x", type=float, default=None)
    parser.add_argument("--gradient-center-y", type=float, default=None)
    parser.add_argument("--gradient-radius", type=float, default=None)

    parser.add_argument(
        "--field",
        choices=["uniform", "swirl", "radial", "saddle", "waves"],
        default="swirl",
    )
    parser.add_argument("--field-frequency", type=float, default=0.015, help="Used for waves.")
    parser.add_argument("--field-angle", type=float, default=0.0, help="Degrees for uniform field.")

    parser.add_argument("--step-size", type=float, default=4.0)
    parser.add_argument("--max-steps", type=int, default=800)
    parser.add_argument("--min-length", type=int, default=8)

    parser.add_argument("--density-mode", choices=["dark", "light"], default="dark")
    parser.add_argument("--sep-min", type=float, default=6.0)
    parser.add_argument("--sep-max", type=float, default=26.0)
    parser.add_argument("--sep-gamma", type=float, default=1.2)
    parser.add_argument("--sampling-factor", type=float, default=0.65)

    parser.add_argument("--seed-bias", type=float, default=1.2)
    parser.add_argument("--seed-invert", action="store_true")
    parser.add_argument("--seed-tries", type=int, default=60000)
    parser.add_argument("--max-lines", type=int, default=2000)

    parser.add_argument("--stroke", type=str, default="black")
    parser.add_argument("--stroke-width", type=float, default=0.45)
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

    points: list[HashPoint] = []
    spatial = SpatialHash(max(1.0, args.sep_min))
    lines: list[list[tuple[float, float]]] = []

    for _ in range(args.seed_tries):
        if len(lines) >= args.max_lines:
            break
        x, y = sample_point_for_gradient(boundary, gradient, args.seed_bias, args.seed_invert, rng)
        tone = gradient.tone(x, y)
        local_sep = separation_for_tone(tone, args.sep_min, args.sep_max, args.sep_gamma, args.density_mode)
        if too_close(x, y, local_sep * args.sampling_factor, points, spatial):
            continue
        line = trace_streamline(
            (x, y),
            boundary,
            gradient,
            args.field,
            args.field_frequency,
            math.radians(args.field_angle),
            args.step_size,
            args.max_steps,
            args.sep_min,
            args.sep_max,
            args.sep_gamma,
            args.density_mode,
            args.sampling_factor,
            points,
            spatial,
            existing_only=True,
        )
        if len(line) < args.min_length:
            continue
        lines.append(line)
        for px, py in line:
            tone = gradient.tone(px, py)
            sep = separation_for_tone(tone, args.sep_min, args.sep_max, args.sep_gamma, args.density_mode)
            points.append(HashPoint(px, py, sep))
            spatial.insert(len(points) - 1, points[-1])

    paths = [svg_path(line) for line in lines if len(line) > 1]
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
