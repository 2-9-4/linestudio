#!/usr/bin/env python3
"""Equilateral triangle tiling with gradient-driven subdivisions."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import math
from pathlib import Path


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


def clip_segment_rect(
    a: tuple[float, float],
    b: tuple[float, float],
    left: float,
    right: float,
    top: float,
    bottom: float,
) -> tuple[tuple[float, float], tuple[float, float]] | None:
    x0, y0 = a
    x1, y1 = b
    dx = x1 - x0
    dy = y1 - y0
    t0 = 0.0
    t1 = 1.0

    def update(p: float, q: float) -> bool:
        nonlocal t0, t1
        if abs(p) < 1e-12:
            return q >= 0.0
        r = q / p
        if p < 0:
            if r > t1:
                return False
            t0 = max(t0, r)
        else:
            if r < t0:
                return False
            t1 = min(t1, r)
        return True

    if not update(-dx, x0 - left):
        return None
    if not update(dx, right - x0):
        return None
    if not update(-dy, y0 - top):
        return None
    if not update(dy, bottom - y0):
        return None
    if t1 < t0:
        return None
    nx0 = x0 + dx * t0
    ny0 = y0 + dy * t0
    nx1 = x0 + dx * t1
    ny1 = y0 + dy * t1
    return (nx0, ny0), (nx1, ny1)


def clip_segment_circle(
    a: tuple[float, float],
    b: tuple[float, float],
    cx: float,
    cy: float,
    r: float,
) -> tuple[tuple[float, float], tuple[float, float]] | None:
    x0, y0 = a
    x1, y1 = b
    dx = x1 - x0
    dy = y1 - y0
    fx = x0 - cx
    fy = y0 - cy
    a_coeff = dx * dx + dy * dy
    b_coeff = 2.0 * (fx * dx + fy * dy)
    c_coeff = fx * fx + fy * fy - r * r

    if a_coeff <= 1e-12:
        if fx * fx + fy * fy <= r * r:
            return (a, b)
        return None

    disc = b_coeff * b_coeff - 4.0 * a_coeff * c_coeff
    inside0 = fx * fx + fy * fy <= r * r
    inside1 = (x1 - cx) * (x1 - cx) + (y1 - cy) * (y1 - cy) <= r * r
    if disc < 0:
        return (a, b) if inside0 and inside1 else None

    sqrt_disc = math.sqrt(max(0.0, disc))
    t1 = (-b_coeff - sqrt_disc) / (2.0 * a_coeff)
    t2 = (-b_coeff + sqrt_disc) / (2.0 * a_coeff)
    t_enter = min(t1, t2)
    t_exit = max(t1, t2)

    if inside0 and inside1:
        return (a, b)

    if inside0:
        t0 = 0.0
        t1 = min(1.0, t_exit)
    elif inside1:
        t0 = max(0.0, t_enter)
        t1 = 1.0
    else:
        t0 = max(0.0, t_enter)
        t1 = min(1.0, t_exit)

    if t1 < t0:
        return None
    na = (x0 + dx * t0, y0 + dy * t0)
    nb = (x0 + dx * t1, y0 + dy * t1)
    return na, nb

def subdiv_for_tone(
    tone: float,
    min_subdiv: int,
    max_subdiv: int,
    gamma: float,
    subdiv_mode: str,
) -> int:
    tone = clamp(tone, 0.0, 1.0)
    weight = tone if subdiv_mode == "dark" else (1.0 - tone)
    value = min_subdiv + (max_subdiv - min_subdiv) * (weight**gamma)
    return max(1, int(round(value)))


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


def point_on_edge(a: tuple[float, float], b: tuple[float, float], t: float) -> tuple[float, float]:
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)


def internal_lines(
    a: tuple[float, float],
    b: tuple[float, float],
    c: tuple[float, float],
    subdiv: int,
) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    if subdiv <= 1:
        return []
    lines: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for k in range(1, subdiv):
        t = k / subdiv
        # Parallel to BC
        p1 = point_on_edge(a, b, t)
        p2 = point_on_edge(a, c, t)
        lines.append((p1, p2))
        # Parallel to AC
        p3 = point_on_edge(b, a, t)
        p4 = point_on_edge(b, c, t)
        lines.append((p3, p4))
        # Parallel to AB
        p5 = point_on_edge(c, a, t)
        p6 = point_on_edge(c, b, t)
        lines.append((p5, p6))
    return lines


def edge_key(a: tuple[float, float], b: tuple[float, float]) -> tuple[int, int, int, int]:
    ax, ay = a
    bx, by = b
    if (bx, by) < (ax, ay):
        ax, ay, bx, by = bx, by, ax, ay
    return (int(round(ax * 1000)), int(round(ay * 1000)), int(round(bx * 1000)), int(round(by * 1000)))


def clip_segment(
    boundary: Boundary,
    a: tuple[float, float],
    b: tuple[float, float],
) -> tuple[tuple[float, float], tuple[float, float]] | None:
    if boundary.kind == "circle":
        if boundary.radius is None:
            return None
        return clip_segment_circle(a, b, boundary.cx, boundary.cy, boundary.radius)
    return clip_segment_rect(a, b, boundary.left, boundary.right, boundary.top, boundary.bottom)


def build_triangles(
    boundary: Boundary,
    size: float,
) -> list[tuple[tuple[float, float], tuple[float, float], tuple[float, float]]]:
    if size <= 0:
        return []
    h = size * math.sqrt(3) * 0.5
    width = boundary.right - boundary.left
    height = boundary.bottom - boundary.top
    rows = int(math.ceil(height / h)) + 6

    origin_y = boundary.top - h * 2.0
    origin_x = boundary.left - size * 2.0

    triangles: list[tuple[tuple[float, float], tuple[float, float], tuple[float, float]]] = []
    for j in range(rows):
        y0 = origin_y + j * h
        shift = j * (size * 0.5)
        i_min = int(math.floor((boundary.left - size * 2.0 - origin_x - shift) / size)) - 1
        i_max = int(math.ceil((boundary.right + size * 2.0 - origin_x - shift) / size)) + 1
        for i in range(i_min, i_max + 1):
            x0 = origin_x + i * size + shift
            p00 = (x0, y0)
            p10 = (x0 + size, y0)
            p01 = (x0 + size * 0.5, y0 + h)
            p11 = (x0 + size * 1.5, y0 + h)

            tri1 = (p00, p10, p01)
            tri2 = (p10, p11, p01)

            triangles.append(tri1)
            triangles.append(tri2)
    return triangles


def render_svg(
    width: float,
    height: float,
    base_edges: list[tuple[tuple[float, float], tuple[float, float]]],
    internal_edges: list[tuple[tuple[float, float], tuple[float, float]]],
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
    def line_tag(a: tuple[float, float], b: tuple[float, float]) -> str:
        return (
            f'<line x1="{a[0]:.2f}" y1="{a[1]:.2f}" x2="{b[0]:.2f}" y2="{b[1]:.2f}" '
            f'stroke="{stroke}" stroke-width="{stroke_width:.2f}" stroke-linecap="round" />'
        )

    for a, b in base_edges:
        parts.append(line_tag(a, b))
    for a, b in internal_edges:
        parts.append(line_tag(a, b))
    parts.append("</svg>")
    return "\n".join(parts)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Equilateral triangle tiling with gradient-driven subdivision density."
    )
    parser.add_argument("--width", type=float, default=900.0)
    parser.add_argument("--height", type=float, default=700.0)
    parser.add_argument("--margin", type=float, default=30.0)
    parser.add_argument("--output", type=Path, default=Path("triangle_subdivision_gradient.svg"))

    parser.add_argument("--boundary", choices=["rect", "circle"], default="rect")
    parser.add_argument("--boundary-center-x", type=float, default=None)
    parser.add_argument("--boundary-center-y", type=float, default=None)
    parser.add_argument("--boundary-radius", type=float, default=None)

    parser.add_argument("--gradient", choices=["vertical", "radial"], default="vertical")
    parser.add_argument("--gradient-center-x", type=float, default=None)
    parser.add_argument("--gradient-center-y", type=float, default=None)
    parser.add_argument("--gradient-radius", type=float, default=None)

    parser.add_argument("--size", type=float, default=45.0, help="Triangle edge length.")
    parser.add_argument("--min-subdiv", type=int, default=1)
    parser.add_argument("--max-subdiv", type=int, default=6)
    parser.add_argument("--subdiv-gamma", type=float, default=1.2)
    parser.add_argument("--subdiv-mode", choices=["dark", "light"], default="dark")
    parser.add_argument(
        "--truncate",
        action="store_true",
        help="Clip triangles to the boundary instead of dropping triangles that intersect the edge.",
    )

    parser.add_argument("--stroke", type=str, default="black")
    parser.add_argument("--stroke-width", type=float, default=0.6)
    parser.add_argument("--white-background", action="store_true")

    return parser.parse_args()


def main() -> None:
    args = parse_args()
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

    triangles = build_triangles(boundary, args.size)
    base_edges_map: dict[tuple[int, int, int, int], tuple[tuple[float, float], tuple[float, float]]] = {}
    internal_edges: list[tuple[tuple[float, float], tuple[float, float]]] = []

    for a, b, c in triangles:
        if not args.truncate:
            if not (boundary.contains(a[0], a[1]) and boundary.contains(b[0], b[1]) and boundary.contains(c[0], c[1])):
                continue
        centroid = ((a[0] + b[0] + c[0]) / 3.0, (a[1] + b[1] + c[1]) / 3.0)
        tone = gradient.tone(centroid[0], centroid[1])
        subdiv = subdiv_for_tone(tone, args.min_subdiv, args.max_subdiv, args.subdiv_gamma, args.subdiv_mode)

        for edge in ((a, b), (b, c), (c, a)):
            key = edge_key(edge[0], edge[1])
            if key not in base_edges_map:
                base_edges_map[key] = edge

        if subdiv > 1:
            internal_edges.extend(internal_lines(a, b, c, subdiv))

    clipped_base: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for edge in base_edges_map.values():
        if args.truncate:
            seg = clip_segment(boundary, edge[0], edge[1])
        else:
            seg = edge if (boundary.contains(edge[0][0], edge[0][1]) and boundary.contains(edge[1][0], edge[1][1])) else None
        if seg is not None:
            clipped_base.append(seg)

    clipped_internal: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for edge in internal_edges:
        if args.truncate:
            seg = clip_segment(boundary, edge[0], edge[1])
        else:
            seg = edge if (boundary.contains(edge[0][0], edge[0][1]) and boundary.contains(edge[1][0], edge[1][1])) else None
        if seg is not None:
            clipped_internal.append(seg)

    svg = render_svg(
        args.width,
        args.height,
        clipped_base,
        clipped_internal,
        args.stroke,
        args.stroke_width,
        args.white_background,
    )
    args.output.write_text(svg, encoding="utf-8")


if __name__ == "__main__":
    main()
