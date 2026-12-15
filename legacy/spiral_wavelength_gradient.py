#!/usr/bin/env python3
"""Spiraling lines with wavelength driven by a gradient."""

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

    def max_radius(self) -> float:
        if self.kind == "circle":
            return self.radius or 0.0
        corners = [
            (self.left, self.top),
            (self.right, self.top),
            (self.right, self.bottom),
            (self.left, self.bottom),
        ]
        return max(math.hypot(x - self.cx, y - self.cy) for x, y in corners)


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
    weight = (1.0 - tone) if spacing_mode == "light" else tone
    return min_spacing + (max_spacing - min_spacing) * (weight**gamma)


def tone_from_radius(
    r: float,
    max_r: float,
    boundary: Boundary,
    gradient: Gradient,
) -> float:
    if max_r <= 0:
        return 0.0
    if gradient.kind == "radial":
        return clamp(r / max(gradient.radius, 1e-6), 0.0, 1.0)
    y = boundary.top + (r / max_r) * (boundary.bottom - boundary.top)
    if gradient.bottom == gradient.top:
        return 0.0
    return clamp((y - gradient.top) / (gradient.bottom - gradient.top), 0.0, 1.0)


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


def build_spiral(
    boundary: Boundary,
    gradient: Gradient,
    min_spacing: float,
    max_spacing: float,
    spacing_gamma: float,
    spacing_mode: str,
    spacing_source: str,
    step: float,
    min_dtheta: float,
    max_dtheta: float,
    start_angle: float,
    arm_count: int,
    max_turns: int,
) -> list[list[tuple[float, float]]]:
    lines: list[list[tuple[float, float]]] = []
    max_r = boundary.max_radius()
    if max_r <= 0:
        return lines

    for arm in range(arm_count):
        theta = start_angle + (arm * (2.0 * math.pi / max(1, arm_count)))
        r = 0.0
        points: list[tuple[float, float]] = []
        turns = 0.0
        outside_count = 0

        while r <= max_r * 1.1 and turns <= max_turns:
            x = boundary.cx + math.cos(theta) * r
            y = boundary.cy + math.sin(theta) * r
            if spacing_source == "local":
                tone = gradient.tone(x, y)
            else:
                tone = tone_from_radius(r, max_r, boundary, gradient)
            spacing = spacing_for_tone(
                tone, min_spacing, max_spacing, spacing_gamma, spacing_mode
            )
            dr_dtheta = spacing / (2.0 * math.pi)

            r_eff = max(r, spacing)
            dtheta = clamp(step / max(r_eff, 1e-6), min_dtheta, max_dtheta)
            theta += dtheta
            r += dr_dtheta * dtheta
            turns = r / max(spacing, 1e-6)

            if boundary.contains(x, y):
                points.append((x, y))
                outside_count = 0
            else:
                outside_count += 1
                if outside_count > 8 and r > max_r * 0.95:
                    break

        if len(points) > 1:
            lines.append(points)

    return lines


def write_svg(
    lines: list[list[tuple[float, float]]],
    width: float,
    height: float,
    stroke: float,
    output: Path,
    background: str,
) -> None:
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.0f} {height:.0f}" width="{width:.0f}" height="{height:.0f}">'
    ]
    if background == "white":
        parts.append('  <rect width="100%" height="100%" fill="white"/>')
    for line in lines:
        if len(line) < 2:
            continue
        pts = " ".join(f"{x:.3f},{y:.3f}" for x, y in line)
        parts.append(
            f'  <polyline points="{pts}" fill="none" stroke="black" stroke-width="{stroke:.3f}" stroke-linecap="round" stroke-linejoin="round"/>'
        )
    parts.append("</svg>")
    output.write_text("\n".join(parts) + "\n", encoding="utf-8")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Spiral lines with gradient-driven wavelength."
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
    parser.add_argument("--max-spacing", type=float, default=24.0)
    parser.add_argument("--spacing-gamma", type=float, default=1.0)
    parser.add_argument(
        "--spacing-mode",
        choices=("light", "dark"),
        default="dark",
        help="Where spacing should be larger.",
    )
    parser.add_argument(
        "--spacing-source",
        choices=("local", "radius"),
        default="radius",
        help="`local` uses gradient at each point; `radius` maps turns across the gradient.",
    )
    parser.add_argument("--step", type=float, default=4.0)
    parser.add_argument("--min-dtheta", type=float, default=0.01)
    parser.add_argument("--max-dtheta", type=float, default=0.35)
    parser.add_argument("--start-angle", type=float, default=0.0)
    parser.add_argument("--arms", type=int, default=1)
    parser.add_argument("--max-turns", type=int, default=200)
    parser.add_argument("--stroke", type=float, default=0.7)
    parser.add_argument(
        "--background",
        choices=("none", "white"),
        default="none",
        help="Optional background fill.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("spiral_wavelength_gradient.svg"),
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
    if args.step <= 0:
        raise ValueError("--step must be > 0.")
    if args.max_turns <= 0:
        raise ValueError("--max-turns must be > 0.")
    if args.arms <= 0:
        raise ValueError("--arms must be > 0.")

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

    lines = build_spiral(
        boundary=boundary,
        gradient=gradient,
        min_spacing=args.min_spacing,
        max_spacing=args.max_spacing,
        spacing_gamma=args.spacing_gamma,
        spacing_mode=args.spacing_mode,
        spacing_source=args.spacing_source,
        step=args.step,
        min_dtheta=args.min_dtheta,
        max_dtheta=args.max_dtheta,
        start_angle=math.radians(args.start_angle),
        arm_count=args.arms,
        max_turns=args.max_turns,
    )
    write_svg(
        lines=lines,
        width=args.width,
        height=args.height,
        stroke=args.stroke,
        output=args.output,
        background=args.background,
    )
    print(f"Wrote {args.output} with {len(lines)} spiral lines.")


if __name__ == "__main__":
    main()
