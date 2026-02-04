#!/usr/bin/env python3
"""Generate a top-to-bottom shading gradient with adaptive square density."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import math
from pathlib import Path


@dataclass(frozen=True)
class Square:
    x: float
    y: float
    size: float


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def target_depth(y_norm: float, min_depth: int, max_depth: int, gamma: float) -> float:
    t = clamp(y_norm, 0.0, 1.0)
    return min_depth + (max_depth - min_depth) * (t**gamma)


def cell_hash(x: float, y: float, size: float, depth: int) -> float:
    """Stable hash in [0, 1) used to dither transition bands."""
    ix = int(round(x * 1000.0))
    iy = int(round(y * 1000.0))
    isz = int(round(size * 1000.0))
    n = ix * 73856093 ^ iy * 19349663 ^ isz * 83492791 ^ depth * 2654435761
    n &= 0xFFFFFFFF
    return n / 0x100000000


def split_square(
    x: float,
    y: float,
    size: float,
    depth: int,
    min_depth: int,
    max_depth: int,
    gamma: float,
    grad_top: float,
    grad_height: float,
    leaves: list[Square],
) -> None:
    y0_norm = (y - grad_top) / grad_height
    y1_norm = (y + size - grad_top) / grad_height

    depth_min = target_depth(y0_norm, min_depth, max_depth, gamma)
    depth_max = target_depth(y1_norm, min_depth, max_depth, gamma)
    depth_mid = target_depth((y0_norm + y1_norm) * 0.5, min_depth, max_depth, gamma)

    if depth >= max_depth:
        leaves.append(Square(x, y, size))
        return

    must_split = depth < math.floor(depth_min)
    must_stop = depth >= math.ceil(depth_max)

    if not must_split and not must_stop:
        base = math.floor(depth_mid)
        frac = depth_mid - base
        if depth < base:
            must_split = True
        elif depth > base:
            must_stop = True
        else:
            must_split = cell_hash(x + size * 0.5, y + size * 0.5, size, depth) < frac

    if must_stop or not must_split:
        leaves.append(Square(x, y, size))
        return

    half = size * 0.5
    split_square(
        x,
        y,
        half,
        depth + 1,
        min_depth,
        max_depth,
        gamma,
        grad_top,
        grad_height,
        leaves,
    )
    split_square(
        x + half,
        y,
        half,
        depth + 1,
        min_depth,
        max_depth,
        gamma,
        grad_top,
        grad_height,
        leaves,
    )
    split_square(
        x,
        y + half,
        half,
        depth + 1,
        min_depth,
        max_depth,
        gamma,
        grad_top,
        grad_height,
        leaves,
    )
    split_square(
        x + half,
        y + half,
        half,
        depth + 1,
        min_depth,
        max_depth,
        gamma,
        grad_top,
        grad_height,
        leaves,
    )


def build_squares(
    width: float,
    height: float,
    margin: float,
    root_size: float,
    min_depth: int,
    max_depth: int,
    gamma: float,
) -> list[Square]:
    draw_w = width - margin * 2.0
    draw_h = height - margin * 2.0
    if draw_w <= 0 or draw_h <= 0:
        raise ValueError("Margins leave no drawable area.")
    if root_size <= 0:
        raise ValueError("--root-size must be > 0.")

    cols = max(1, int(draw_w // root_size))
    rows = max(1, int(draw_h // root_size))
    used_w = cols * root_size
    used_h = rows * root_size
    x0 = margin + (draw_w - used_w) * 0.5
    y0 = margin + (draw_h - used_h) * 0.5

    leaves: list[Square] = []
    for row in range(rows):
        for col in range(cols):
            split_square(
                x0 + col * root_size,
                y0 + row * root_size,
                root_size,
                0,
                min_depth,
                max_depth,
                gamma,
                y0,
                used_h,
                leaves,
            )
    return leaves


def write_svg(
    squares: list[Square],
    width: float,
    height: float,
    stroke: float,
    output: Path,
) -> None:
    commands = [
        f"M {s.x:.3f} {s.y:.3f} h {s.size:.3f} v {s.size:.3f} h {-s.size:.3f} Z"
        for s in squares
    ]
    path_d = " ".join(commands)
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.0f} {height:.0f}" width="{width:.0f}" height="{height:.0f}">
  <rect width="100%" height="100%" fill="white"/>
  <path d="{path_d}" fill="none" stroke="black" stroke-width="{stroke:.3f}" stroke-linecap="square" stroke-linejoin="miter"/>
</svg>
"""
    output.write_text(svg, encoding="utf-8")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate a variable-density square shading gradient."
    )
    parser.add_argument("--width", type=float, default=1000)
    parser.add_argument("--height", type=float, default=1400)
    parser.add_argument("--margin", type=float, default=30)
    parser.add_argument(
        "--root-size",
        type=float,
        default=120,
        help="Size of root squares before adaptive subdivision.",
    )
    parser.add_argument("--min-depth", type=int, default=0)
    parser.add_argument("--max-depth", type=int, default=4)
    parser.add_argument(
        "--gamma",
        type=float,
        default=1.0,
        help="Vertical weighting exponent. >1 shifts darkness lower; <1 shifts it upward.",
    )
    parser.add_argument("--stroke", type=float, default=0.7)
    parser.add_argument("--output", type=Path, default=Path("variable_square_gradient.svg"))
    return parser.parse_args()


def main() -> None:
    args = parse_args()

    if args.min_depth < 0 or args.max_depth < 0:
        raise ValueError("Depth values must be non-negative.")
    if args.min_depth > args.max_depth:
        raise ValueError("--min-depth must be <= --max-depth.")
    if args.gamma <= 0:
        raise ValueError("--gamma must be > 0.")

    squares = build_squares(
        width=args.width,
        height=args.height,
        margin=args.margin,
        root_size=args.root_size,
        min_depth=args.min_depth,
        max_depth=args.max_depth,
        gamma=args.gamma,
    )
    write_svg(squares, args.width, args.height, args.stroke, args.output)

    print(
        f"Wrote {args.output} with {len(squares)} squares "
        f"(depths {args.min_depth}..{args.max_depth}, gamma {args.gamma})."
    )


if __name__ == "__main__":
    main()
