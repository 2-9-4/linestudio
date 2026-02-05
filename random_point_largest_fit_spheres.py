#!/usr/bin/env python3
"""Random-point maximal circle packing with vertical gradient radius cap."""

from __future__ import annotations

import argparse
from collections import defaultdict
from dataclasses import dataclass
import math
from pathlib import Path
import random


@dataclass(frozen=True)
class Circle:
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
    radius_mode: str,
) -> float:
    tone = clamp(y_norm, 0.0, 1.0)
    if invert:
        tone = 1.0 - tone
    shaped = tone**gamma

    if radius_mode == "linear":
        return max_radius - (max_radius - min_radius) * shaped

    inv_light = 1.0 / max_radius
    inv_dark = 1.0 / min_radius
    inv_r = inv_light + (inv_dark - inv_light) * shaped
    return 1.0 / inv_r


class SpatialHash:
    def __init__(self, cell_size: float) -> None:
        self.cell_size = cell_size
        self.cells: dict[tuple[int, int], list[int]] = defaultdict(list)

    def _cell(self, x: float, y: float) -> tuple[int, int]:
        return (int(math.floor(x / self.cell_size)), int(math.floor(y / self.cell_size)))

    def insert(self, index: int, circle: Circle) -> None:
        self.cells[self._cell(circle.cx, circle.cy)].append(index)

    def candidates(self, x: float, y: float, reach: float) -> list[int]:
        min_x = int(math.floor((x - reach) / self.cell_size))
        max_x = int(math.floor((x + reach) / self.cell_size))
        min_y = int(math.floor((y - reach) / self.cell_size))
        max_y = int(math.floor((y + reach) / self.cell_size))
        result: list[int] = []
        for cy in range(min_y, max_y + 1):
            for cx in range(min_x, max_x + 1):
                result.extend(self.cells.get((cx, cy), []))
        return result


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

    def clearance(self, x: float, y: float) -> float:
        if self.kind == "circle":
            if self.radius is None:
                return -1.0
            return self.radius - math.hypot(x - self.cx, y - self.cy)
        return min(x - self.left, self.right - x, y - self.top, self.bottom - y)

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

    def x_span(self, y: float) -> tuple[float, float] | None:
        if self.kind == "circle":
            if self.radius is None:
                return None
            dy = y - self.cy
            if abs(dy) > self.radius:
                return None
            dx = math.sqrt(max(0.0, self.radius * self.radius - dy * dy))
            return (self.cx - dx, self.cx + dx)
        return (self.left, self.right)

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


def biased_value(u: float, bias: float, invert: bool) -> float:
    if bias == 1.0:
        return u
    if invert:
        return u**bias
    return 1.0 - (1.0 - u) ** bias


def sample_point_for_gradient(
    boundary: Boundary,
    gradient: Gradient,
    bias: float,
    invert: bool,
    rng: random.Random,
    max_tries: int = 12,
) -> tuple[float, float, float]:
    if gradient.kind == "vertical":
        height = gradient.bottom - gradient.top
        if height <= 0:
            x, y = boundary.sample_point(rng)
            return x, y, gradient.tone(x, y)
        for _ in range(max_tries):
            y_norm = biased_value(rng.random(), bias, invert)
            y = gradient.top + y_norm * height
            span = boundary.x_span(y)
            if span is None:
                continue
            x = rng.uniform(span[0], span[1])
            return x, y, clamp(y_norm, 0.0, 1.0)

    if gradient.kind == "radial":
        for _ in range(max_tries):
            r_norm = biased_value(rng.random(), bias, invert)
            r = math.sqrt(clamp(r_norm, 0.0, 1.0)) * gradient.radius
            theta = rng.uniform(0.0, math.tau)
            x = gradient.cx + math.cos(theta) * r
            y = gradient.cy + math.sin(theta) * r
            if boundary.contains(x, y):
                return x, y, gradient.tone(x, y)

    x, y = boundary.sample_point(rng)
    return x, y, gradient.tone(x, y)


def local_clearance(
    x: float,
    y: float,
    local_max_radius: float,
    boundary: Boundary,
    circles: list[Circle],
    spatial_hash: SpatialHash,
    max_radius: float,
    early_stop: float,
) -> float:
    clearance = boundary.clearance(x, y)
    if clearance <= 0:
        return clearance

    reach = min(clearance, local_max_radius) + max_radius
    for idx in spatial_hash.candidates(x, y, reach):
        other = circles[idx]
        dx = x - other.cx
        dy = y - other.cy
        # Cheap reject: only compute sqrt if this neighbor can tighten clearance.
        threshold = clearance + other.radius
        if dx * dx + dy * dy >= threshold * threshold:
            continue
        d = math.sqrt(dx * dx + dy * dy) - other.radius
        if d < clearance:
            clearance = d
            if clearance <= early_stop:
                break
    return clearance


def build_circles(
    width: float,
    height: float,
    margin: float,
    attempts: int,
    min_radius: float,
    max_radius: float,
    gamma: float,
    invert: bool,
    radius_mode: str,
    sample_bias: float,
    gap: float,
    focus_candidates: int,
    focus_stop_score: float,
    hash_cell_scale: float,
    boundary_kind: str,
    boundary_center_x: float | None,
    boundary_center_y: float | None,
    boundary_radius: float | None,
    gradient_kind: str,
    gradient_center_x: float | None,
    gradient_center_y: float | None,
    gradient_radius: float | None,
    seed: int | None,
) -> list[Circle]:
    if min_radius <= 0 or max_radius <= 0:
        raise ValueError("Radii must be > 0.")
    if min_radius > max_radius:
        raise ValueError("--min-radius must be <= --max-radius.")
    if gamma <= 0:
        raise ValueError("--gamma must be > 0.")
    if attempts <= 0:
        raise ValueError("--attempts must be > 0.")
    if sample_bias <= 0:
        raise ValueError("--sample-bias must be > 0.")
    if gap < 0:
        raise ValueError("--gap must be >= 0.")
    if focus_candidates <= 0:
        raise ValueError("--focus-candidates must be > 0.")
    if not (0.0 < focus_stop_score <= 1.0):
        raise ValueError("--focus-stop-score must be in (0, 1].")
    if hash_cell_scale <= 0:
        raise ValueError("--hash-cell-scale must be > 0.")

    draw_w = width - margin * 2.0
    draw_h = height - margin * 2.0
    if draw_w <= 0 or draw_h <= 0:
        raise ValueError("Margins leave no drawable area.")

    left = margin
    right = width - margin
    top = margin
    bottom = height - margin

    if boundary_kind == "circle":
        cx = boundary_center_x if boundary_center_x is not None else width * 0.5
        cy = boundary_center_y if boundary_center_y is not None else height * 0.5
        radius = (
            boundary_radius
            if boundary_radius is not None
            else min(draw_w, draw_h) * 0.5
        )
        if radius <= 0:
            raise ValueError("--boundary-radius must be > 0.")
        boundary = Boundary(
            kind="circle",
            left=cx - radius,
            right=cx + radius,
            top=cy - radius,
            bottom=cy + radius,
            cx=cx,
            cy=cy,
            radius=radius,
        )
    else:
        boundary = Boundary(
            kind="rect",
            left=left,
            right=right,
            top=top,
            bottom=bottom,
            cx=width * 0.5,
            cy=height * 0.5,
            radius=None,
        )

    if gradient_kind == "radial":
        gx = gradient_center_x if gradient_center_x is not None else boundary.cx
        gy = gradient_center_y if gradient_center_y is not None else boundary.cy
        if gradient_radius is not None:
            gr = gradient_radius
        else:
            gr = boundary.radius if boundary.kind == "circle" else min(draw_w, draw_h) * 0.5
        if gr <= 0:
            raise ValueError("--gradient-radius must be > 0.")
        gradient = Gradient(
            kind="radial",
            top=boundary.top,
            bottom=boundary.bottom,
            cx=gx,
            cy=gy,
            radius=gr,
        )
    else:
        gradient = Gradient(
            kind="vertical",
            top=boundary.top,
            bottom=boundary.bottom,
            cx=boundary.cx,
            cy=boundary.cy,
            radius=boundary.radius if boundary.radius is not None else min(draw_w, draw_h) * 0.5,
        )

    rng = random.Random(seed)
    circles: list[Circle] = []
    spatial_hash = SpatialHash(max_radius * hash_cell_scale)
    early_stop = min_radius + gap

    for _ in range(attempts):
        best_x = 0.0
        best_y = 0.0
        best_radius = -1.0
        best_score = -1.0

        # Best-of-k sampling by relative fit (radius/local_max) so effort follows
        # underfilled areas relative to what the gradient allows at that y.
        for _ in range(focus_candidates):
            x, y, tone = sample_point_for_gradient(
                boundary=boundary,
                gradient=gradient,
                bias=sample_bias,
                invert=invert,
                rng=rng,
            )

            local_max = tone_to_radius(
                tone, min_radius, max_radius, gamma, invert, radius_mode
            )
            clearance = local_clearance(
                x=x,
                y=y,
                local_max_radius=local_max,
                boundary=boundary,
                circles=circles,
                spatial_hash=spatial_hash,
                max_radius=max_radius,
                early_stop=early_stop,
            )
            radius = min(local_max, clearance - gap)
            score = radius / max(local_max, 1e-9)
            if score > best_score or (
                abs(score - best_score) < 1e-9 and radius > best_radius
            ):
                best_x = x
                best_y = y
                best_radius = radius
                best_score = score
                if best_score >= focus_stop_score:
                    break

        if best_radius < min_radius:
            continue

        idx = len(circles)
        circles.append(Circle(cx=best_x, cy=best_y, radius=best_radius))
        spatial_hash.insert(idx, circles[idx])

    return circles


def circle_path(cx: float, cy: float, r: float) -> str:
    return (
        f"M {cx + r:.3f} {cy:.3f} "
        f"A {r:.3f} {r:.3f} 0 1 0 {cx - r:.3f} {cy:.3f} "
        f"A {r:.3f} {r:.3f} 0 1 0 {cx + r:.3f} {cy:.3f}"
    )


def hsv_to_rgb(h: float, s: float, v: float) -> tuple[int, int, int]:
    h = h % 1.0
    i = int(h * 6.0)
    f = h * 6.0 - i
    p = v * (1.0 - s)
    q = v * (1.0 - f * s)
    t = v * (1.0 - (1.0 - f) * s)
    i = i % 6
    if i == 0:
        r, g, b = v, t, p
    elif i == 1:
        r, g, b = q, v, p
    elif i == 2:
        r, g, b = p, v, t
    elif i == 3:
        r, g, b = p, q, v
    elif i == 4:
        r, g, b = t, p, v
    else:
        r, g, b = v, p, q
    return (int(r * 255), int(g * 255), int(b * 255))


def generate_palette(count: int) -> list[str]:
    if count <= 1:
        return ["#000000"]
    palette: list[str] = []
    golden = 0.61803398875
    for i in range(count):
        h = (i * golden) % 1.0
        r, g, b = hsv_to_rgb(h, 0.65, 0.85)
        palette.append(f"#{r:02x}{g:02x}{b:02x}")
    return palette


def assign_colors(
    circles: list[Circle],
    colors: int,
    strategy: str,
    color_bias: float,
    seed: int | None,
) -> list[int] | None:
    if colors <= 1:
        return None

    indices: list[int] = []
    if strategy == "random":
        rng = random.Random(seed)
        for _ in circles:
            indices.append(rng.randrange(colors))
        return indices

    if color_bias <= 0:
        raise ValueError("--color-bias must be > 0.")

    # Size-based: split by equal total area (r^2) with optional bias toward larger sizes.
    ranked = sorted(((c.radius, i) for i, c in enumerate(circles)), key=lambda x: x[0])
    total_area = sum(r * r for r, _ in ranked)
    if total_area <= 0:
        return [0 for _ in circles]

    indices = [0] * len(ranked)
    acc = 0.0
    for r, idx in ranked:
        acc += r * r
        frac = clamp(acc / total_area, 0.0, 1.0)
        warped = frac ** (1.0 / color_bias)
        bucket = int(warped * colors)
        if bucket >= colors:
            bucket = colors - 1
        indices[idx] = bucket
    return indices


def write_svg(
    circles: list[Circle],
    width: float,
    height: float,
    stroke: float,
    output: Path,
    style: str,
    ring_step: float,
    colors: int,
    color_strategy: str,
    color_bias: float,
    seed: int | None,
) -> None:
    color_indices = assign_colors(circles, colors, color_strategy, color_bias, seed)
    palette = generate_palette(colors) if colors > 1 else ["#000000"]

    svg_lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.0f} {height:.0f}" width="{width:.0f}" height="{height:.0f}">',
    ]

    if color_indices is None:
        segments: list[str] = []
        for circle in circles:
            if style == "outline":
                segments.append(circle_path(circle.cx, circle.cy, circle.radius))
                continue
            r = circle.radius
            while r >= stroke * 0.75:
                segments.append(circle_path(circle.cx, circle.cy, r))
                r -= ring_step
        path_d = " ".join(segments)
        svg_lines.append(
            f'  <path d="{path_d}" fill="none" stroke="black" stroke-width="{stroke:.3f}" stroke-linecap="round" stroke-linejoin="round"/>'
        )
    else:
        grouped: list[list[str]] = [[] for _ in range(colors)]
        for circle, idx in zip(circles, color_indices):
            if style == "outline":
                grouped[idx].append(circle_path(circle.cx, circle.cy, circle.radius))
                continue
            r = circle.radius
            while r >= stroke * 0.75:
                grouped[idx].append(circle_path(circle.cx, circle.cy, r))
                r -= ring_step
        for idx, segments in enumerate(grouped):
            if not segments:
                continue
            path_d = " ".join(segments)
            svg_lines.append(
                f'  <path d="{path_d}" fill="none" stroke="{palette[idx]}" stroke-width="{stroke:.3f}" stroke-linecap="round" stroke-linejoin="round"/>'
            )

    svg_lines.append("</svg>")
    svg = "\n".join(svg_lines) + "\n"
    output.write_text(svg, encoding="utf-8")
    return


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Random point -> largest fitting circle (capped by gradient radius)."
    )
    parser.add_argument("--width", type=float, default=1000)
    parser.add_argument("--height", type=float, default=1400)
    parser.add_argument("--margin", type=float, default=30)
    parser.add_argument("--attempts", type=int, default=80000)
    parser.add_argument("--min-radius", type=float, default=1.2)
    parser.add_argument("--max-radius", type=float, default=12.0)
    parser.add_argument("--gamma", type=float, default=1.35)
    parser.add_argument("--invert", action="store_true")
    parser.add_argument("--radius-mode", choices=("ink", "linear"), default="ink")
    parser.add_argument(
        "--sample-bias",
        "--y-bias",
        type=float,
        default=1.0,
        help="1.0 is uniform sampling; >1 biases toward darker side.",
    )
    parser.add_argument(
        "--gap",
        type=float,
        default=0.0,
        help="Optional minimum gap between circles.",
    )
    parser.add_argument(
        "--focus-candidates",
        type=int,
        default=4,
        help="Per attempt, test this many random points and place best relative fit.",
    )
    parser.add_argument(
        "--focus-stop-score",
        type=float,
        default=0.98,
        help="Stop candidate search early when relative fit reaches this score.",
    )
    parser.add_argument(
        "--hash-cell-scale",
        type=float,
        default=1.25,
        help="Spatial hash cell size scale relative to max radius.",
    )
    parser.add_argument(
        "--boundary",
        choices=("rect", "circle"),
        default="rect",
        help="Boundary shape to pack inside.",
    )
    parser.add_argument("--boundary-center-x", type=float, default=None)
    parser.add_argument("--boundary-center-y", type=float, default=None)
    parser.add_argument("--boundary-radius", type=float, default=None)
    parser.add_argument(
        "--gradient",
        choices=("vertical", "radial"),
        default="vertical",
        help="Gradient type used to cap radius.",
    )
    parser.add_argument("--gradient-center-x", type=float, default=None)
    parser.add_argument("--gradient-center-y", type=float, default=None)
    parser.add_argument("--gradient-radius", type=float, default=None)
    parser.add_argument(
        "--seed",
        type=int,
        default=None,
        help="Random seed for reproducible output. Omit for a fresh random seed each run.",
    )
    parser.add_argument("--style", choices=("outline", "rings"), default="outline")
    parser.add_argument("--ring-step", type=float, default=1.6)
    parser.add_argument("--stroke", type=float, default=0.45)
    parser.add_argument(
        "--colors",
        type=int,
        default=1,
        help="Number of stroke colors. 0 or 1 forces black.",
    )
    parser.add_argument(
        "--color-strategy",
        choices=("random", "size"),
        default="random",
        help="Assign colors randomly or by equal-area size buckets.",
    )
    parser.add_argument(
        "--color-bias",
        type=float,
        default=1.0,
        help=">1 biases size buckets toward larger circles; <1 biases toward smaller.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("random_point_largest_fit_spheres.svg"),
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.ring_step <= 0:
        raise ValueError("--ring-step must be > 0.")
    run_seed = args.seed
    if run_seed is None:
        run_seed = random.SystemRandom().randrange(0, 2**63)

    circles = build_circles(
        width=args.width,
        height=args.height,
        margin=args.margin,
        attempts=args.attempts,
        min_radius=args.min_radius,
        max_radius=args.max_radius,
        gamma=args.gamma,
        invert=args.invert,
        radius_mode=args.radius_mode,
        sample_bias=args.sample_bias,
        gap=args.gap,
        focus_candidates=args.focus_candidates,
        focus_stop_score=args.focus_stop_score,
        hash_cell_scale=args.hash_cell_scale,
        boundary_kind=args.boundary,
        boundary_center_x=args.boundary_center_x,
        boundary_center_y=args.boundary_center_y,
        boundary_radius=args.boundary_radius,
        gradient_kind=args.gradient,
        gradient_center_x=args.gradient_center_x,
        gradient_center_y=args.gradient_center_y,
        gradient_radius=args.gradient_radius,
        seed=run_seed,
    )
    write_svg(
        circles=circles,
        width=args.width,
        height=args.height,
        stroke=args.stroke,
        output=args.output,
        style=args.style,
        ring_step=args.ring_step,
        colors=args.colors,
        color_strategy=args.color_strategy,
        color_bias=args.color_bias,
        seed=run_seed,
    )

    print(
        f"Wrote {args.output} with {len(circles)} circles "
        f"(attempts={args.attempts}, focus={args.focus_candidates}, mode={args.radius_mode}, seed={run_seed}, colors={args.colors})."
    )


if __name__ == "__main__":
    main()
