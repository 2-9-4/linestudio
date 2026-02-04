#!/usr/bin/env python3
"""Generate a packed-sphere gradient where sphere size controls tone."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import math
from pathlib import Path


@dataclass(frozen=True)
class Sphere:
    cx: float
    cy: float
    radius: float


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def tone_to_radius(
    y_norm: float,
    min_radius: float,
    max_radius: float,
    gamma: float,
    invert: bool,
) -> float:
    t = clamp(y_norm, 0.0, 1.0)
    if invert:
        t = 1.0 - t
    return min_radius + (max_radius - min_radius) * (t**gamma)


def build_hex_centers(
    width: float,
    height: float,
    margin: float,
    pitch: float,
) -> list[tuple[float, float]]:
    draw_w = width - margin * 2.0
    draw_h = height - margin * 2.0
    if draw_w <= 0 or draw_h <= 0:
        raise ValueError("Margins leave no drawable area.")

    row_step = pitch * math.sqrt(3.0) * 0.5
    if row_step <= 0:
        raise ValueError("--pitch must be > 0.")

    rows = max(1, int(draw_h // row_step))
    cols = max(1, int(draw_w // pitch))
    used_h = rows * row_step
    used_w = cols * pitch
    x0 = margin + (draw_w - used_w) * 0.5 + pitch * 0.5
    y0 = margin + (draw_h - used_h) * 0.5 + row_step * 0.5

    centers: list[tuple[float, float]] = []
    for row in range(rows):
        cy = y0 + row * row_step
        offset = (pitch * 0.5) if (row % 2) else 0.0
        for col in range(cols):
            cx = x0 + col * pitch + offset
            if cx < margin or cx > (width - margin):
                continue
            centers.append((cx, cy))
    return centers


def build_spheres(
    width: float,
    height: float,
    margin: float,
    pitch: float,
    min_radius: float,
    max_radius: float,
    gamma: float,
    invert: bool,
) -> list[Sphere]:
    if min_radius <= 0 or max_radius <= 0:
        raise ValueError("Radii must be > 0.")
    if min_radius > max_radius:
        raise ValueError("--min-radius must be <= --max-radius.")
    if gamma <= 0:
        raise ValueError("--gamma must be > 0.")

    max_allowed = pitch * 0.5
    if max_radius > max_allowed:
        raise ValueError(
            f"--max-radius ({max_radius}) must be <= pitch/2 ({max_allowed:.3f}) to avoid overlap."
        )

    centers = build_hex_centers(width, height, margin, pitch)
    draw_h = height - margin * 2.0

    spheres: list[Sphere] = []
    for cx, cy in centers:
        y_norm = (cy - margin) / draw_h
        radius = tone_to_radius(y_norm, min_radius, max_radius, gamma, invert)
        spheres.append(Sphere(cx, cy, radius))
    return spheres


def circle_path(cx: float, cy: float, r: float) -> str:
    # Two 180-degree arcs form one full circle.
    return (
        f"M {cx + r:.3f} {cy:.3f} "
        f"A {r:.3f} {r:.3f} 0 1 0 {cx - r:.3f} {cy:.3f} "
        f"A {r:.3f} {r:.3f} 0 1 0 {cx + r:.3f} {cy:.3f}"
    )


def write_svg(
    spheres: list[Sphere],
    width: float,
    height: float,
    stroke: float,
    output: Path,
    style: str,
    ring_step: float,
) -> None:
    segments: list[str] = []
    for sphere in spheres:
        if style == "outline":
            segments.append(circle_path(sphere.cx, sphere.cy, sphere.radius))
            continue

        r = sphere.radius
        while r >= stroke * 0.75:
            segments.append(circle_path(sphere.cx, sphere.cy, r))
            r -= ring_step

    path_d = " ".join(segments)
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.0f} {height:.0f}" width="{width:.0f}" height="{height:.0f}">
  <rect width="100%" height="100%" fill="white"/>
  <path d="{path_d}" fill="none" stroke="black" stroke-width="{stroke:.3f}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
"""
    output.write_text(svg, encoding="utf-8")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate variable-size packed spheres for top-to-bottom tone control."
    )
    parser.add_argument("--width", type=float, default=1000)
    parser.add_argument("--height", type=float, default=1400)
    parser.add_argument("--margin", type=float, default=30)
    parser.add_argument("--pitch", type=float, default=24.0, help="Center-to-center sphere spacing.")
    parser.add_argument("--min-radius", type=float, default=1.2)
    parser.add_argument("--max-radius", type=float, default=10.0)
    parser.add_argument(
        "--gamma",
        type=float,
        default=1.0,
        help="Gradient exponent. >1 pushes darker values lower; <1 pulls them upward.",
    )
    parser.add_argument(
        "--invert",
        action="store_true",
        help="Flip gradient direction (dark at top, light at bottom).",
    )
    parser.add_argument(
        "--style",
        choices=("rings", "outline"),
        default="rings",
        help="`rings` adds concentric lines inside each sphere for stronger tone.",
    )
    parser.add_argument(
        "--ring-step",
        type=float,
        default=1.6,
        help="Radial step between concentric rings (used when --style rings).",
    )
    parser.add_argument("--stroke", type=float, default=0.45)
    parser.add_argument(
        "--output", type=Path, default=Path("variable_packed_spheres_gradient.svg")
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.ring_step <= 0:
        raise ValueError("--ring-step must be > 0.")

    spheres = build_spheres(
        width=args.width,
        height=args.height,
        margin=args.margin,
        pitch=args.pitch,
        min_radius=args.min_radius,
        max_radius=args.max_radius,
        gamma=args.gamma,
        invert=args.invert,
    )
    write_svg(
        spheres=spheres,
        width=args.width,
        height=args.height,
        stroke=args.stroke,
        output=args.output,
        style=args.style,
        ring_step=args.ring_step,
    )

    print(
        f"Wrote {args.output} with {len(spheres)} spheres "
        f"(r={args.min_radius}..{args.max_radius}, pitch={args.pitch}, style={args.style})."
    )


if __name__ == "__main__":
    main()
