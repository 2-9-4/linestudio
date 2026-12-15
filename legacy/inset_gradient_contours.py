#!/usr/bin/env python3
"""Inset perimeter contours with spacing driven by a gradient."""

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


def spacing_for_tone(
    tone: float,
    min_spacing: float,
    max_spacing: float,
    gamma: float,
    spacing_mode: str,
) -> float:
    tone = clamp(tone, 0.0, 1.0)
    weight = 1.0 - tone if spacing_mode == "light" else tone
    return min_spacing + (max_spacing - min_spacing) * (weight**gamma)


def polygon_path(points: list[tuple[float, float]]) -> str:
    if not points:
        return ""
    parts = [f"M {points[0][0]:.3f} {points[0][1]:.3f}"]
    for x, y in points[1:]:
        parts.append(f"L {x:.3f} {y:.3f}")
    parts.append("Z")
    return " ".join(parts)


def circle_path(cx: float, cy: float, r: float) -> str:
    return (
        f"M {cx + r:.3f} {cy:.3f} "
        f"A {r:.3f} {r:.3f} 0 1 0 {cx - r:.3f} {cy:.3f} "
        f"A {r:.3f} {r:.3f} 0 1 0 {cx + r:.3f} {cy:.3f}"
    )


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


def build_insets_rect(
    boundary: Boundary,
    gradient: Gradient,
    min_spacing: float,
    max_spacing: float,
    spacing_gamma: float,
    spacing_mode: str,
    max_insets: int | None,
) -> list[str]:
    paths: list[str] = []
    offset_top = 0.0
    offset_bottom = 0.0
    base_top = boundary.top
    base_bottom = boundary.bottom
    height = base_bottom - base_top
    width = boundary.right - boundary.left

    while True:
        y_top = base_top + offset_top
        y_bottom = base_bottom - offset_bottom
        if y_top >= y_bottom:
            break

        tone_top = gradient.tone(boundary.cx, y_top)
        tone_bottom = gradient.tone(boundary.cx, y_bottom)
        step_top = spacing_for_tone(
            tone_top, min_spacing, max_spacing, spacing_gamma, spacing_mode
        )
        step_bottom = spacing_for_tone(
            tone_bottom, min_spacing, max_spacing, spacing_gamma, spacing_mode
        )

        offset_top += step_top
        offset_bottom += step_bottom

        y_top = base_top + offset_top
        y_bottom = base_bottom - offset_bottom

        if y_top >= y_bottom:
            break

        if height <= 0:
            break
        t_top = clamp((y_top - base_top) / height, 0.0, 1.0)
        t_bottom = clamp((y_bottom - base_top) / height, 0.0, 1.0)
        offset_top_edge = offset_top + (offset_bottom - offset_top) * t_top
        offset_bottom_edge = offset_top + (offset_bottom - offset_top) * t_bottom

        x_left_top = boundary.left + offset_top_edge
        x_right_top = boundary.right - offset_top_edge
        x_left_bottom = boundary.left + offset_bottom_edge
        x_right_bottom = boundary.right - offset_bottom_edge

        half_width = width * 0.5
        if offset_top_edge >= half_width:
            x_left_top = boundary.cx
            x_right_top = boundary.cx
        if offset_bottom_edge >= half_width:
            x_left_bottom = boundary.cx
            x_right_bottom = boundary.cx
        if x_left_top == x_right_top and x_left_bottom == x_right_bottom:
            break

        points = [
            (x_left_top, y_top),
            (x_right_top, y_top),
            (x_right_bottom, y_bottom),
            (x_left_bottom, y_bottom),
        ]
        paths.append(polygon_path(points))

        if max_insets is not None and len(paths) >= max_insets:
            break

    return paths


def build_insets_circle(
    boundary: Boundary,
    gradient: Gradient,
    min_spacing: float,
    max_spacing: float,
    spacing_gamma: float,
    spacing_mode: str,
    max_insets: int | None,
) -> list[str]:
    paths: list[str] = []
    if boundary.radius is None:
        return paths
    radius = boundary.radius

    while True:
        tone = gradient.tone(boundary.cx, boundary.cy - radius)
        step = spacing_for_tone(
            tone, min_spacing, max_spacing, spacing_gamma, spacing_mode
        )
        radius -= step
        if radius <= 0:
            break
        paths.append(circle_path(boundary.cx, boundary.cy, radius))
        if max_insets is not None and len(paths) >= max_insets:
            break
    return paths


def write_svg(
    paths: list[str],
    width: float,
    height: float,
    stroke: float,
    output: Path,
) -> None:
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.0f} {height:.0f}" width="{width:.0f}" height="{height:.0f}">'
    ]
    for path_d in paths:
        if not path_d:
            continue
        lines.append(
            f'  <path d="{path_d}" fill="none" stroke="black" stroke-width="{stroke:.3f}" stroke-linejoin="round" stroke-linecap="round"/>'
        )
    lines.append("</svg>")
    output.write_text("\n".join(lines) + "\n", encoding="utf-8")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Inset perimeter contours with gradient-driven spacing."
    )
    parser.add_argument("--width", type=float, default=1000)
    parser.add_argument("--height", type=float, default=1400)
    parser.add_argument("--margin", type=float, default=30)
    parser.add_argument("--boundary", choices=("rect", "circle"), default="rect")
    parser.add_argument("--boundary-center-x", type=float, default=None)
    parser.add_argument("--boundary-center-y", type=float, default=None)
    parser.add_argument("--boundary-radius", type=float, default=None)
    parser.add_argument("--gradient", choices=("vertical", "radial"), default="vertical")
    parser.add_argument("--gradient-center-x", type=float, default=None)
    parser.add_argument("--gradient-center-y", type=float, default=None)
    parser.add_argument("--gradient-radius", type=float, default=None)
    parser.add_argument("--min-spacing", type=float, default=6.0)
    parser.add_argument("--max-spacing", type=float, default=18.0)
    parser.add_argument("--spacing-gamma", type=float, default=1.0)
    parser.add_argument(
        "--spacing-mode",
        choices=("light", "dark"),
        default="light",
        help="`light` increases spacing in lighter regions, `dark` increases spacing in darker regions.",
    )
    parser.add_argument("--max-insets", type=int, default=None)
    parser.add_argument("--stroke", type=float, default=0.7)
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("inset_gradient_contours.svg"),
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.min_spacing <= 0 or args.max_spacing <= 0:
        raise ValueError("--min-spacing/--max-spacing must be > 0.")
    if args.min_spacing > args.max_spacing:
        raise ValueError("--min-spacing must be <= --max-spacing.")
    if args.spacing_gamma <= 0:
        raise ValueError("--spacing-gamma must be > 0.")
    if args.max_insets is not None and args.max_insets <= 0:
        raise ValueError("--max-insets must be > 0.")

    boundary = build_boundary(
        width=args.width,
        height=args.height,
        margin=args.margin,
        boundary_kind=args.boundary,
        center_x=args.boundary_center_x,
        center_y=args.boundary_center_y,
        radius=args.boundary_radius,
    )
    gradient = build_gradient(
        boundary=boundary,
        width=args.width,
        height=args.height,
        margin=args.margin,
        gradient_kind=args.gradient,
        center_x=args.gradient_center_x,
        center_y=args.gradient_center_y,
        radius=args.gradient_radius,
    )

    if boundary.kind == "circle":
        paths = build_insets_circle(
            boundary=boundary,
            gradient=gradient,
            min_spacing=args.min_spacing,
            max_spacing=args.max_spacing,
            spacing_gamma=args.spacing_gamma,
            spacing_mode=args.spacing_mode,
            max_insets=args.max_insets,
        )
    else:
        paths = build_insets_rect(
            boundary=boundary,
            gradient=gradient,
            min_spacing=args.min_spacing,
            max_spacing=args.max_spacing,
            spacing_gamma=args.spacing_gamma,
            spacing_mode=args.spacing_mode,
            max_insets=args.max_insets,
        )

    write_svg(
        paths=paths,
        width=args.width,
        height=args.height,
        stroke=args.stroke,
        output=args.output,
    )
    print(f"Wrote {args.output} with {len(paths)} inset contours.")


if __name__ == "__main__":
    main()
