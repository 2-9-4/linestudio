#!/usr/bin/env python3
"""Parallel line field with gradient-driven squiggle intensity."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import math
from pathlib import Path
import random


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


def fade(t: float) -> float:
    return t * t * t * (t * (t * 6 - 15) + 10)


class Perlin1D:
    def __init__(self, seed: int) -> None:
        rng = random.Random(seed)
        p = list(range(256))
        rng.shuffle(p)
        self.perm = p + p

    def noise(self, x: float) -> float:
        xi = math.floor(x) & 255
        xf = x - math.floor(x)
        u = fade(xf)
        a = self.perm[xi]
        b = self.perm[xi + 1]
        grad_a = (a & 1) * 2 - 1
        grad_b = (b & 1) * 2 - 1
        v1 = grad_a * xf
        v2 = grad_b * (xf - 1.0)
        return lerp(v1, v2, u)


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


def intensity_to_amplitude(
    tone: float,
    min_amp: float,
    max_amp: float,
    gamma: float,
    intensity_mode: str,
    density_gamma: float,
) -> float:
    if intensity_mode == "light":
        weight = 1.0 - tone
    else:
        weight = tone
    weight = clamp(weight, 0.0, 1.0) ** density_gamma
    return min_amp + (max_amp - min_amp) * (weight**gamma)


def build_wiggle_line(
    sx: float,
    sy: float,
    ex: float,
    ey: float,
    dx: float,
    dy: float,
    nx: float,
    ny: float,
    step: float,
    noise_wavelength: float,
    perlin: Perlin1D,
    noise_offset: float,
    min_amp: float,
    max_amp: float,
    amp_gamma: float,
    intensity_mode: str,
    density_gamma: float,
    gradient: Gradient,
) -> list[tuple[float, float]]:
    length = math.hypot(ex - sx, ey - sy)
    if length <= 1e-6:
        return []
    points: list[tuple[float, float]] = []
    steps = max(2, int(length / step) + 1)
    for i in range(steps):
        t = (i / (steps - 1)) * length
        px = sx + dx * t
        py = sy + dy * t
        tone = gradient.tone(px, py)
        amp = intensity_to_amplitude(
            tone, min_amp, max_amp, amp_gamma, intensity_mode, density_gamma
        )
        jitter = perlin.noise(t / noise_wavelength + noise_offset) * amp
        points.append((px + nx * jitter, py + ny * jitter))
    return points


def build_scribble_line(
    sx: float,
    sy: float,
    ex: float,
    ey: float,
    ux: float,
    uy: float,
    nx: float,
    ny: float,
    step: float,
    noise_wavelength: float,
    perlin: Perlin1D,
    noise_offset: float,
    min_amp: float,
    max_amp: float,
    amp_gamma: float,
    intensity_mode: str,
    density_gamma: float,
    gradient: Gradient,
    terminate_on_end: bool,
    scribble_factor: float,
    scribble_damping: float,
    backtrack: float,
    edge_fade: float,
    rng: random.Random,
) -> list[tuple[float, float]]:
    length = math.hypot(ex - sx, ey - sy)
    if length <= 1e-6:
        return []

    max_steps = max(6, int(length / step * (1.0 + scribble_factor * 1.4)))
    u = 0.0
    v = 0.0
    du = 0.0
    dv = 0.0
    points: list[tuple[float, float]] = []

    for _ in range(max_steps):
        px = sx + ux * u + nx * v
        py = sy + uy * u + ny * v
        tone = gradient.tone(px, py)
        intensity = (1.0 - tone) if intensity_mode == "light" else tone
        intensity = clamp(intensity, 0.0, 1.0) ** density_gamma

        edge_weight = 1.0
        if edge_fade > 0:
            edge_dist = min(u, length - u)
            t = clamp(edge_dist / edge_fade, 0.0, 1.0)
            smooth = t * t * (3.0 - 2.0 * t)
            edge_bias = (1.0 - intensity) if intensity_mode == "dark" else intensity
            edge_weight = lerp(1.0, smooth, clamp(edge_bias, 0.0, 1.0))

        intensity_eff = intensity * edge_weight
        amp = intensity_to_amplitude(
            tone, min_amp, max_amp, amp_gamma, intensity_mode, density_gamma
        ) * edge_weight

        drift = step * (0.95 - 0.7 * intensity_eff * scribble_factor)
        drift = max(step * 0.08, drift)
        accel = step * (0.12 + 0.55 * intensity_eff * scribble_factor)
        max_step = step * (1.0 + 1.6 * intensity_eff * scribble_factor)
        back = max(0.1, min(0.95, backtrack * edge_weight + intensity_eff * 0.35))

        noise = perlin.noise(u / noise_wavelength + noise_offset)
        du += noise * accel * 0.35
        dv += noise * accel
        du += rng.uniform(-1.0, 1.0) * accel * 0.5
        dv += rng.uniform(-1.0, 1.0) * accel * 0.5
        du += drift

        du *= scribble_damping
        dv *= scribble_damping

        du = clamp(du, -max_step * back, max_step)
        dv = clamp(dv, -max_step, max_step)

        u += du
        v += dv

        if abs(v) > amp:
            v *= 0.7

        if terminate_on_end:
            if u <= 0.0:
                points.append((sx, sy))
                break
            if u >= length:
                points.append((ex, ey))
                break
        else:
            if u < 0.0:
                u = -u
                du = abs(du) * 0.5
                v *= 0.5
                dv *= 0.5
            if u > length:
                u = 2.0 * length - u
                du = -abs(du) * 0.5
                v *= 0.5
                dv *= 0.5

        points.append((sx + ux * u + nx * v, sy + uy * u + ny * v))

        if u >= length and abs(du) < step * 0.1:
            break

    if not points:
        return []
    if points and math.hypot(points[0][0] - sx, points[0][1] - sy) <= step * 1.5:
        points[0] = (sx, sy)
    if points and math.hypot(points[-1][0] - ex, points[-1][1] - ey) <= step * 1.5:
        points[-1] = (ex, ey)
    return points


def clip_segment_to_rect(
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    left: float,
    right: float,
    top: float,
    bottom: float,
) -> tuple[float, float, float, float] | None:
    dx = x1 - x0
    dy = y1 - y0

    p = [-dx, dx, -dy, dy]
    q = [x0 - left, right - x0, y0 - top, bottom - y0]
    u1 = 0.0
    u2 = 1.0

    for pi, qi in zip(p, q):
        if abs(pi) < 1e-12:
            if qi < 0:
                return None
            continue
        t = qi / pi
        if pi < 0:
            if t > u2:
                return None
            if t > u1:
                u1 = t
        else:
            if t < u1:
                return None
            if t < u2:
                u2 = t

    if u1 > u2:
        return None
    return (x0 + dx * u1, y0 + dy * u1, x0 + dx * u2, y0 + dy * u2)


def clip_polyline_to_rect(
    points: list[tuple[float, float]],
    left: float,
    right: float,
    top: float,
    bottom: float,
) -> list[list[tuple[float, float]]]:
    if len(points) < 2:
        return []

    polylines: list[list[tuple[float, float]]] = []
    current: list[tuple[float, float]] = []
    eps = 1e-6

    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        clipped = clip_segment_to_rect(x0, y0, x1, y1, left, right, top, bottom)
        if clipped is None:
            if current:
                polylines.append(current)
                current = []
            continue
        cx0, cy0, cx1, cy1 = clipped
        if not current:
            current.append((cx0, cy0))
        else:
            lx, ly = current[-1]
            if abs(lx - cx0) > eps or abs(ly - cy0) > eps:
                polylines.append(current)
                current = [(cx0, cy0)]
        current.append((cx1, cy1))

    if current:
        polylines.append(current)
    return polylines


def build_lines(
    width: float,
    height: float,
    margin: float,
    spacing: float,
    angle: float,
    overshoot: float,
    bleed: float,
    step: float,
    noise_wavelength: float,
    min_amp: float,
    max_amp: float,
    amp_gamma: float,
    intensity_mode: str,
    density_gamma: float,
    line_style: str,
    scribble_factor: float,
    scribble_damping: float,
    scribble_backtrack: float,
    scribble_edge_fade: float,
    gradient: Gradient,
    clamp_to_bounds: bool,
    terminate_on_end: bool,
    seed: int | None,
) -> list[list[tuple[float, float]]]:
    if spacing <= 0:
        raise ValueError("--spacing must be > 0.")
    if overshoot < 0:
        raise ValueError("--overshoot must be >= 0.")
    if bleed < 0:
        raise ValueError("--bleed must be >= 0.")
    if step <= 0:
        raise ValueError("--step must be > 0.")
    if noise_wavelength <= 0:
        raise ValueError("--noise-wavelength must be > 0.")
    if min_amp < 0 or max_amp < 0:
        raise ValueError("--min-amplitude/--max-amplitude must be >= 0.")
    if min_amp > max_amp:
        raise ValueError("--min-amplitude must be <= --max-amplitude.")
    if amp_gamma <= 0:
        raise ValueError("--amplitude-gamma must be > 0.")
    if density_gamma <= 0:
        raise ValueError("--density-gamma must be > 0.")
    if scribble_factor < 0:
        raise ValueError("--scribble-factor must be >= 0.")
    if not (0.0 < scribble_damping <= 1.0):
        raise ValueError("--scribble-damping must be in (0, 1].")
    if not (0.0 <= scribble_backtrack <= 1.0):
        raise ValueError("--scribble-backtrack must be in [0, 1].")
    if scribble_edge_fade < 0:
        raise ValueError("--scribble-edge-fade must be >= 0.")

    left = margin - bleed
    right = width - margin + bleed
    top = margin - bleed
    bottom = height - margin + bleed
    if left >= right or top >= bottom:
        raise ValueError("Margins leave no drawable area.")

    rng = random.Random(seed)
    perlin = Perlin1D(seed if seed is not None else 0)

    dx = math.cos(angle)
    dy = math.sin(angle)
    nx = -dy
    ny = dx

    corners = [
        (left, top),
        (right, top),
        (right, bottom),
        (left, bottom),
    ]
    offsets = [c[0] * nx + c[1] * ny for c in corners]
    min_off = min(offsets)
    max_off = max(offsets)

    lines: list[list[tuple[float, float]]] = []
    off = min_off
    while off <= max_off + 1e-6:
        # Choose a point on the line with given offset: n·p = off.
        # Use center projection as base.
        cx = (left + right) * 0.5
        cy = (top + bottom) * 0.5
        base_off = cx * nx + cy * ny
        shift = off - base_off
        x0 = cx + nx * shift
        y0 = cy + ny * shift

        segment = line_rect_segment(x0, y0, dx, dy, left, right, top, bottom)
        if segment is None:
            off += spacing
            continue
        (sx, sy), (ex, ey) = segment
        if overshoot > 0:
            sx -= dx * overshoot
            sy -= dy * overshoot
            ex += dx * overshoot
            ey += dy * overshoot
        length = math.hypot(ex - sx, ey - sy)
        if length <= 1e-6:
            off += spacing
            continue

        noise_offset = off / max(spacing, 1e-6)
        if line_style == "scribble":
            points = build_scribble_line(
                sx=sx,
                sy=sy,
                ex=ex,
                ey=ey,
                ux=dx,
                uy=dy,
                nx=nx,
                ny=ny,
                step=step,
                noise_wavelength=noise_wavelength,
                perlin=perlin,
                noise_offset=noise_offset,
                min_amp=min_amp,
                max_amp=max_amp,
                amp_gamma=amp_gamma,
                intensity_mode=intensity_mode,
                density_gamma=density_gamma,
                gradient=gradient,
                terminate_on_end=terminate_on_end,
                scribble_factor=scribble_factor,
                scribble_damping=scribble_damping,
                backtrack=scribble_backtrack,
                edge_fade=scribble_edge_fade,
                rng=rng,
            )
        else:
            points = build_wiggle_line(
                sx=sx,
                sy=sy,
                ex=ex,
                ey=ey,
                dx=dx,
                dy=dy,
                nx=nx,
                ny=ny,
                step=step,
                noise_wavelength=noise_wavelength,
                perlin=perlin,
                noise_offset=noise_offset,
                min_amp=min_amp,
                max_amp=max_amp,
                amp_gamma=amp_gamma,
                intensity_mode=intensity_mode,
                density_gamma=density_gamma,
                gradient=gradient,
            )
        if clamp_to_bounds:
            lines.extend(clip_polyline_to_rect(points, left, right, top, bottom))
        else:
            lines.append(points)
        off += spacing

    return lines


def write_svg(
    lines: list[list[tuple[float, float]]],
    width: float,
    height: float,
    stroke: float,
    output: Path,
    background: str,
    bleed: float,
) -> None:
    view_w = width + bleed * 2.0
    view_h = height + bleed * 2.0
    view_x = -bleed
    view_y = -bleed
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view_x:.0f} {view_y:.0f} {view_w:.0f} {view_h:.0f}" width="{view_w:.0f}" height="{view_h:.0f}">'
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
        description="Parallel lines with gradient-driven squiggle intensity."
    )
    parser.add_argument("--width", type=float, default=1000)
    parser.add_argument("--height", type=float, default=1400)
    parser.add_argument("--margin", type=float, default=30)
    parser.add_argument("--spacing", type=float, default=14.0)
    parser.add_argument(
        "--overshoot",
        type=float,
        default=18.0,
        help="Extend each line beyond the boundary to avoid edge clipping.",
    )
    parser.add_argument(
        "--bleed",
        type=float,
        default=0.0,
        help="Expand canvas bounds to avoid clipping at the sides.",
    )
    parser.add_argument(
        "--angle",
        type=float,
        default=None,
        help="Line angle in degrees. Omit for random.",
    )
    parser.add_argument("--step", type=float, default=6.0)
    parser.add_argument("--noise-wavelength", type=float, default=40.0)
    parser.add_argument("--min-amplitude", type=float, default=0.4)
    parser.add_argument("--max-amplitude", type=float, default=10.0)
    parser.add_argument("--amplitude-gamma", type=float, default=1.2)
    parser.add_argument(
        "--density-gamma",
        type=float,
        default=1.0,
        help="Exponent applied to intensity before amplitude (controls density curve).",
    )
    parser.add_argument(
        "--intensity-mode",
        choices=("dark", "light"),
        default="dark",
        help="Where squiggle intensity should be higher.",
    )
    parser.add_argument(
        "--line-style",
        choices=("scribble", "wiggle"),
        default="scribble",
        help="`scribble` allows loopbacks; `wiggle` is simple noise offset.",
    )
    parser.add_argument("--scribble-factor", type=float, default=2.4)
    parser.add_argument("--scribble-damping", type=float, default=0.86)
    parser.add_argument("--scribble-backtrack", type=float, default=0.6)
    parser.add_argument(
        "--scribble-edge-fade",
        type=float,
        default=36.0,
        help="Reduce scribble intensity near line ends (distance in px).",
    )
    parser.add_argument("--gradient", choices=("vertical", "radial"), default="vertical")
    parser.add_argument("--gradient-center-x", type=float, default=None)
    parser.add_argument("--gradient-center-y", type=float, default=None)
    parser.add_argument("--gradient-radius", type=float, default=None)
    parser.add_argument("--clamp", action="store_true", help="Clamp squiggles to bounds.")
    parser.add_argument(
        "--terminate-on-end",
        "--terminate-on-border",
        dest="terminate_on_end",
        action="store_true",
        help="Stop a line when it reaches the straight-line endpoint.",
    )
    parser.add_argument("--seed", type=int, default=None)
    parser.add_argument("--stroke", type=float, default=0.5)
    parser.add_argument(
        "--background",
        choices=("none", "white"),
        default="none",
        help="Optional background fill.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("parallel_squiggle_lines.svg"),
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.seed is None:
        seed = random.SystemRandom().randrange(0, 2**63)
    else:
        seed = args.seed

    if args.angle is None:
        angle = random.Random(seed).uniform(0.0, 180.0) * math.pi / 180.0
    else:
        angle = math.radians(args.angle)

    left = args.margin
    right = args.width - args.margin
    top = args.margin
    bottom = args.height - args.margin
    if left >= right or top >= bottom:
        raise ValueError("Margins leave no drawable area.")

    if args.gradient == "radial":
        gx = args.gradient_center_x if args.gradient_center_x is not None else args.width * 0.5
        gy = args.gradient_center_y if args.gradient_center_y is not None else args.height * 0.5
        if args.gradient_radius is not None:
            gr = args.gradient_radius
        else:
            gr = min(args.width, args.height) * 0.5 - args.margin
        if gr <= 0:
            raise ValueError("--gradient-radius must be > 0.")
        gradient = Gradient(
            kind="radial",
            top=top,
            bottom=bottom,
            cx=gx,
            cy=gy,
            radius=gr,
        )
    else:
        gradient = Gradient(
            kind="vertical",
            top=top,
            bottom=bottom,
            cx=(args.width * 0.5),
            cy=(args.height * 0.5),
            radius=min(args.width, args.height) * 0.5,
        )

    lines = build_lines(
        width=args.width,
        height=args.height,
        margin=args.margin,
        spacing=args.spacing,
        overshoot=args.overshoot,
        bleed=args.bleed,
        angle=angle,
        step=args.step,
        noise_wavelength=args.noise_wavelength,
        min_amp=args.min_amplitude,
        max_amp=args.max_amplitude,
        amp_gamma=args.amplitude_gamma,
        intensity_mode=args.intensity_mode,
        density_gamma=args.density_gamma,
        line_style=args.line_style,
        scribble_factor=args.scribble_factor,
        scribble_damping=args.scribble_damping,
        scribble_backtrack=args.scribble_backtrack,
        scribble_edge_fade=args.scribble_edge_fade,
        gradient=gradient,
        clamp_to_bounds=args.clamp,
        terminate_on_end=args.terminate_on_end,
        seed=seed,
    )
    write_svg(
        lines=lines,
        width=args.width,
        height=args.height,
        stroke=args.stroke,
        output=args.output,
        background=args.background,
        bleed=args.bleed,
    )

    print(
        f"Wrote {args.output} with {len(lines)} lines "
        f"(angle={math.degrees(angle):.2f}°, seed={seed})."
    )


if __name__ == "__main__":
    main()
