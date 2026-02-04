#!/usr/bin/env python3
"""Generate randomly packed spheres where radius follows a vertical gradient."""

from __future__ import annotations

import argparse
from collections import defaultdict
from dataclasses import dataclass
import math
from pathlib import Path
import random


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
    if not invert:
        t = 1.0 - t
    return min_radius + (max_radius - min_radius) * (t**gamma)


class SpatialHash:
    def __init__(self, cell_size: float) -> None:
        self.cell_size = cell_size
        self.cells: dict[tuple[int, int], list[int]] = defaultdict(list)

    def _cell(self, x: float, y: float) -> tuple[int, int]:
        return (int(math.floor(x / self.cell_size)), int(math.floor(y / self.cell_size)))

    def insert(self, index: int, sphere: Sphere) -> None:
        self.cells[self._cell(sphere.cx, sphere.cy)].append(index)

    def candidates(self, x: float, y: float, reach: float) -> list[int]:
        min_x = int(math.floor((x - reach) / self.cell_size))
        max_x = int(math.floor((x + reach) / self.cell_size))
        min_y = int(math.floor((y - reach) / self.cell_size))
        max_y = int(math.floor((y + reach) / self.cell_size))
        found: list[int] = []
        for cell_y in range(min_y, max_y + 1):
            for cell_x in range(min_x, max_x + 1):
                found.extend(self.cells.get((cell_x, cell_y), []))
        return found


def overlaps(
    x: float,
    y: float,
    radius: float,
    spheres: list[Sphere],
    spatial_hash: SpatialHash,
    max_radius: float,
) -> bool:
    reach = radius + max_radius
    for idx in spatial_hash.candidates(x, y, reach):
        other = spheres[idx]
        dx = x - other.cx
        dy = y - other.cy
        limit = radius + other.radius
        if dx * dx + dy * dy < limit * limit:
            return True
    return False


def local_clearance(
    x: float,
    y: float,
    local_max_radius: float,
    left: float,
    right: float,
    top: float,
    bottom: float,
    spheres: list[Sphere],
    spatial_hash: SpatialHash,
    max_radius: float,
) -> float:
    clearance = min(x - left, right - x, y - top, bottom - y)
    if clearance <= 0:
        return clearance

    reach = min(clearance, local_max_radius) + max_radius
    for idx in spatial_hash.candidates(x, y, reach):
        other = spheres[idx]
        d = math.hypot(x - other.cx, y - other.cy) - other.radius
        if d < clearance:
            clearance = d
            if clearance <= 0:
                break
    return clearance


def try_add_sphere(
    x: float,
    y: float,
    radius: float,
    left: float,
    right: float,
    top: float,
    bottom: float,
    max_radius: float,
    spheres: list[Sphere],
    spatial_hash: SpatialHash,
) -> bool:
    if radius <= 0:
        return False
    if (x - radius) < left or (x + radius) > right:
        return False
    if (y - radius) < top or (y + radius) > bottom:
        return False
    if overlaps(x, y, radius, spheres, spatial_hash, max_radius):
        return False

    idx = len(spheres)
    spheres.append(Sphere(cx=x, cy=y, radius=radius))
    spatial_hash.insert(idx, spheres[idx])
    return True


def build_spheres(
    width: float,
    height: float,
    margin: float,
    min_radius: float,
    max_radius: float,
    gamma: float,
    invert: bool,
    levels: int,
    attempts_per_level: int,
    fill_attempts: int,
    seed: int | None,
) -> list[Sphere]:
    if min_radius <= 0 or max_radius <= 0:
        raise ValueError("Radii must be > 0.")
    if min_radius > max_radius:
        raise ValueError("--min-radius must be <= --max-radius.")
    if gamma <= 0:
        raise ValueError("--gamma must be > 0.")
    if levels <= 0:
        raise ValueError("--levels must be > 0.")
    if attempts_per_level <= 0:
        raise ValueError("--attempts-per-level must be > 0.")
    if fill_attempts < 0:
        raise ValueError("--fill-attempts must be >= 0.")

    draw_w = width - margin * 2.0
    draw_h = height - margin * 2.0
    if draw_w <= 0 or draw_h <= 0:
        raise ValueError("Margins leave no drawable area.")

    left = margin
    right = width - margin
    top = margin
    bottom = height - margin

    rng = random.Random(seed)
    spheres: list[Sphere] = []
    spatial_hash = SpatialHash(max_radius * 2.0)

    if levels == 1:
        radius_levels = [max_radius]
    else:
        radius_levels = [
            max_radius - i * (max_radius - min_radius) / (levels - 1)
            for i in range(levels)
        ]

    range_r = max(max_radius - min_radius, 1e-9)
    for radius in radius_levels:
        # Smaller radii get more attempts to fill residual pockets.
        detail_weight = 1.0 + ((max_radius - radius) / range_r)
        tries = int(attempts_per_level * detail_weight)
        for _ in range(tries):
            x = rng.uniform(left + radius, right - radius)
            y = rng.uniform(top + radius, bottom - radius)
            y_norm = (y - top) / draw_h
            local_max = tone_to_radius(y_norm, min_radius, max_radius, gamma, invert)
            if radius > local_max:
                continue
            try_add_sphere(
                x=x,
                y=y,
                radius=radius,
                left=left,
                right=right,
                top=top,
                bottom=bottom,
                max_radius=max_radius,
                spheres=spheres,
                spatial_hash=spatial_hash,
            )

    for _ in range(fill_attempts):
        x = rng.uniform(left, right)
        y = rng.uniform(top, bottom)
        y_norm = (y - top) / draw_h
        local_max = tone_to_radius(y_norm, min_radius, max_radius, gamma, invert)
        clearance = local_clearance(
            x=x,
            y=y,
            local_max_radius=local_max,
            left=left,
            right=right,
            top=top,
            bottom=bottom,
            spheres=spheres,
            spatial_hash=spatial_hash,
            max_radius=max_radius,
        )
        radius = min(local_max, clearance)
        if radius < min_radius:
            continue
        try_add_sphere(
            x=x,
            y=y,
            radius=radius,
            left=left,
            right=right,
            top=top,
            bottom=bottom,
            max_radius=max_radius,
            spheres=spheres,
            spatial_hash=spatial_hash,
        )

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
    parser.add_argument("--min-radius", type=float, default=1.2)
    parser.add_argument("--max-radius", type=float, default=12.0)
    parser.add_argument(
        "--gamma",
        type=float,
        default=1.0,
        help="Gradient exponent for radius profile.",
    )
    parser.add_argument(
        "--invert",
        action="store_true",
        help="Flip gradient direction (larger at bottom, smaller at top).",
    )
    parser.add_argument(
        "--levels",
        type=int,
        default=22,
        help="Number of descending radius passes.",
    )
    parser.add_argument(
        "--attempts-per-level",
        type=int,
        default=2200,
        help="Base random tries per radius pass.",
    )
    parser.add_argument(
        "--fill-attempts",
        type=int,
        default=50000,
        help="Additional passes that fit maximal local radius into leftover gaps.",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=1,
        help="Random seed (set to -1 for non-deterministic output).",
    )
    parser.add_argument(
        "--style",
        choices=("rings", "outline"),
        default="outline",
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
    seed = None if args.seed < 0 else args.seed

    spheres = build_spheres(
        width=args.width,
        height=args.height,
        margin=args.margin,
        min_radius=args.min_radius,
        max_radius=args.max_radius,
        gamma=args.gamma,
        invert=args.invert,
        levels=args.levels,
        attempts_per_level=args.attempts_per_level,
        fill_attempts=args.fill_attempts,
        seed=seed,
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
        f"(r={args.min_radius}..{args.max_radius}, levels={args.levels}, style={args.style})."
    )


if __name__ == "__main__":
    main()
