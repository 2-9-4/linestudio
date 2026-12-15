#!/usr/bin/env python3
"""Meandering loop scribble with forward speed controlled by a gradient."""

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

    def clearance(self, x: float, y: float) -> float:
        if self.kind == "circle":
            if self.radius is None:
                return -1.0
            return self.radius - math.hypot(x - self.cx, y - self.cy)
        return min(x - self.left, self.right - x, y - self.top, self.bottom - y)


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


def step_for_tone(
    tone: float,
    min_step: float,
    max_step: float,
    gamma: float,
    slow_in: str,
) -> float:
    tone = clamp(tone, 0.0, 1.0)
    weight = (1.0 - tone) if slow_in == "dark" else tone
    return min_step + (max_step - min_step) * (weight**gamma)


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


def raster_segments(
    boundary: Boundary,
    heading: float,
    spacing: float,
) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    if spacing <= 0:
        return []
    dx = math.cos(heading)
    dy = math.sin(heading)
    nx = -dy
    ny = dx

    if boundary.kind == "circle":
        if boundary.radius is None:
            return []
        center_dot = boundary.cx * nx + boundary.cy * ny
        d_min = center_dot - boundary.radius
        d_max = center_dot + boundary.radius
    else:
        corners = [
            (boundary.left, boundary.top),
            (boundary.right, boundary.top),
            (boundary.right, boundary.bottom),
            (boundary.left, boundary.bottom),
        ]
        dots = [x * nx + y * ny for x, y in corners]
        d_min = min(dots)
        d_max = max(dots)

    count = int(math.floor((d_max - d_min) / spacing)) + 1
    segments: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for i in range(count):
        d = d_min + i * spacing
        x0 = nx * d
        y0 = ny * d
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
        if seg is not None:
            segments.append(seg)
    return segments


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


def reflect_rect(
    x: float,
    y: float,
    heading: float,
    boundary: Boundary,
    pad: float,
) -> tuple[float, float, float]:
    nx = clamp(x, boundary.left + pad, boundary.right - pad)
    ny = clamp(y, boundary.top + pad, boundary.bottom - pad)
    if x != nx:
        heading = math.pi - heading
    if y != ny:
        heading = -heading
    return nx, ny, heading


def reflect_circle(
    x: float,
    y: float,
    heading: float,
    boundary: Boundary,
    pad: float,
) -> tuple[float, float, float]:
    if boundary.radius is None:
        return x, y, heading
    dx = x - boundary.cx
    dy = y - boundary.cy
    dist = math.hypot(dx, dy)
    if dist <= 1e-6:
        return x, y, heading + math.pi
    max_r = max(0.0, boundary.radius - pad)
    if dist > max_r:
        scale = max_r / dist
        x = boundary.cx + dx * scale
        y = boundary.cy + dy * scale
        heading += math.pi
    return x, y, heading


def build_path(
    boundary: Boundary,
    gradient: Gradient,
    steps: int,
    min_step: float,
    max_step: float,
    step_gamma: float,
    slow_in: str,
    loop_radius: float,
    points_per_loop: int,
    turn_rate: float,
    turn_jitter: float,
    edge_padding: float,
    start_x: float | None,
    start_y: float | None,
    heading_start: float,
    movement: str,
    rect_turn_chance: float,
    rect_reverse_chance: float,
    raster_spacing: float,
    rng: random.Random,
) -> list[tuple[float, float]]:
    if steps <= 1:
        return []

    if movement == "raster":
        heading = heading_start
        segments = raster_segments(boundary, heading, raster_spacing)
        if not segments:
            return []

        points: list[tuple[float, float]] = []
        angle_step = math.tau / max(4, points_per_loop)
        phi = 0.0
        remaining_steps = steps
        for idx, (start, end) in enumerate(segments):
            if remaining_steps <= 0:
                break
            if idx % 2 == 1:
                start, end = end, start
            sx, sy = start
            ex, ey = end
            seg_len = math.hypot(ex - sx, ey - sy)
            if seg_len <= 1e-6:
                continue
            ux = (ex - sx) / seg_len
            uy = (ey - sy) / seg_len
            traveled = 0.0
            bx, by = sx, sy
            while traveled < seg_len and remaining_steps > 0:
                tone = gradient.tone(bx, by)
                step = step_for_tone(tone, min_step, max_step, step_gamma, slow_in)
                if step <= 1e-6:
                    break
                step = min(step, seg_len - traveled)
                bx = sx + ux * (traveled + step)
                by = sy + uy * (traveled + step)
                traveled += step
                remaining_steps -= 1

                clearance = boundary.clearance(bx, by)
                effective_radius = min(loop_radius, max(0.0, clearance - edge_padding))
                phi += angle_step
                px = bx + math.cos(phi) * effective_radius
                py = by + math.sin(phi) * effective_radius
                if boundary.contains(px, py):
                    points.append((px, py))
        return points

    heading = heading_start
    if movement == "rectilinear":
        heading = round(heading / (math.pi * 0.5)) * (math.pi * 0.5)
    phi = 0.0
    if start_x is None or start_y is None:
        if gradient.kind == "vertical":
            bx = boundary.cx
            by = boundary.top + loop_radius + edge_padding
        else:
            bx = boundary.cx
            by = boundary.cy
    else:
        bx = start_x
        by = start_y

    points: list[tuple[float, float]] = []
    angle_step = math.tau / max(4, points_per_loop)

    for _ in range(steps):
        tone = gradient.tone(bx, by)
        step = step_for_tone(tone, min_step, max_step, step_gamma, slow_in)

        if movement == "rectilinear":
            if rng.random() < rect_turn_chance:
                if rng.random() < rect_reverse_chance:
                    heading += math.pi
                else:
                    heading += (math.pi * 0.5) * (1.0 if rng.random() < 0.5 else -1.0)
        else:
            heading += turn_rate + rng.uniform(-turn_jitter, turn_jitter)
        dx = math.cos(heading)
        dy = math.sin(heading)
        next_bx = bx + dx * step
        next_by = by + dy * step

        pad = loop_radius + edge_padding
        if not boundary.contains(next_bx, next_by, pad=pad):
            if boundary.kind == "circle":
                next_bx, next_by, heading = reflect_circle(next_bx, next_by, heading, boundary, pad)
            else:
                next_bx, next_by, heading = reflect_rect(next_bx, next_by, heading, boundary, pad)
        bx, by = next_bx, next_by

        clearance = boundary.clearance(bx, by)
        effective_radius = min(loop_radius, max(0.0, clearance - edge_padding))
        phi += angle_step
        px = bx + math.cos(phi) * effective_radius
        py = by + math.sin(phi) * effective_radius
        if boundary.contains(px, py):
            points.append((px, py))
    return points


def svg_path(points: list[tuple[float, float]]) -> str:
    if not points:
        return ""
    d = [f"M {points[0][0]:.2f} {points[0][1]:.2f}"]
    d.extend(f"L {x:.2f} {y:.2f}" for x, y in points[1:])
    return " ".join(d)


def render_svg(
    width: float,
    height: float,
    path_d: str,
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
    if path_d:
        parts.append(
            f'<path d="{path_d}" fill="none" stroke="{stroke}" stroke-width="{stroke_width:.2f}" stroke-linecap="round" stroke-linejoin="round" />'
        )
    parts.append("</svg>")
    return "\n".join(parts)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Meandering loop scribble with gradient-controlled forward speed."
    )
    parser.add_argument("--width", type=float, default=800.0)
    parser.add_argument("--height", type=float, default=800.0)
    parser.add_argument("--margin", type=float, default=40.0)
    parser.add_argument("--output", type=Path, default=Path("meandering_loop_gradient.svg"))

    parser.add_argument("--boundary", choices=["rect", "circle"], default="rect")
    parser.add_argument("--boundary-center-x", type=float, default=None)
    parser.add_argument("--boundary-center-y", type=float, default=None)
    parser.add_argument("--boundary-radius", type=float, default=None)

    parser.add_argument("--gradient", choices=["vertical", "radial"], default="vertical")
    parser.add_argument("--gradient-center-x", type=float, default=None)
    parser.add_argument("--gradient-center-y", type=float, default=None)
    parser.add_argument("--gradient-radius", type=float, default=None)

    parser.add_argument("--steps", type=int, default=45000)
    parser.add_argument("--step-min", type=float, default=0.25)
    parser.add_argument("--step-max", type=float, default=1.6)
    parser.add_argument("--step-gamma", type=float, default=1.2)
    parser.add_argument("--slow-in", choices=["dark", "light"], default="dark")

    parser.add_argument("--loop-radius", type=float, default=5.0)
    parser.add_argument("--points-per-loop", type=int, default=36)
    parser.add_argument("--turn-rate", type=float, default=0.02, help="Radians per step.")
    parser.add_argument("--turn-jitter", type=float, default=0.06, help="Random heading jitter (radians).")
    parser.add_argument("--movement", choices=["free", "rectilinear", "raster"], default="free")
    parser.add_argument("--rect-turn-chance", type=float, default=0.18)
    parser.add_argument("--rect-reverse-chance", type=float, default=0.02)
    parser.add_argument("--raster-spacing", type=float, default=10.0)
    parser.add_argument("--edge-padding", type=float, default=2.0)
    parser.add_argument("--start-x", type=float, default=None)
    parser.add_argument("--start-y", type=float, default=None)
    parser.add_argument("--heading", type=float, default=90.0, help="Degrees.")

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

    points = build_path(
        boundary,
        gradient,
        args.steps,
        args.step_min,
        args.step_max,
        args.step_gamma,
        args.slow_in,
        args.loop_radius,
        args.points_per_loop,
        args.turn_rate,
        args.turn_jitter,
        args.edge_padding,
        args.start_x,
        args.start_y,
        math.radians(args.heading),
        args.movement,
        args.rect_turn_chance,
        args.rect_reverse_chance,
        args.raster_spacing,
        rng,
    )

    path_d = svg_path(points)
    svg = render_svg(
        args.width,
        args.height,
        path_d,
        args.stroke,
        args.stroke_width,
        args.white_background,
    )
    args.output.write_text(svg, encoding="utf-8")


if __name__ == "__main__":
    main()
