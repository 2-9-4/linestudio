# Particle walkers

`particle/Distribute` → `particle/GradientWalk` → `color/ColorAssign` → `util/CombineSVGs`

The seeding, motion, scalar fields, styling, and layering are independent nodes.
Particle sets use ordinary `Geometry2D`: one single-point path per particle.
They can pass through geometry transforms or feed another walk. Each walk emits
one open polyline per moving particle on `geometry`, and final positions on
`particles`. Stationary particles have no trail.

## Particle Distribution

- With `geometry`, sample its welded vertices, weighted by half the total length
  of incident edges. Shared cell edges are counted once. This is a discrete
  vertex distribution, not uniform sampling of positions along edges.
- Without `geometry`, sample the canvas rectangle. Canvas dimensions inherit as
  on other generators, with an optional size override.
- Optional `region` restricts eligible field values to `[minimum, maximum]`.
- Optional `density` supplies relative weights, clamped to `[0, 1]`.
- `count` is the requested total, rather than a density multiplier. Sampling is
  with replacement, so several particles can start at the same network vertex.
- `seed` makes placement repeatable. Empty support returns no particles and a
  warning. Free sampling stops after `count × 1000` attempts and warns if short.

Region and density are separate: use a radial field for an outer seed band and
noise or another field for variations within that band.

## Gradient Walk

Particles move toward lower `gradient` values, stopping at or below `target`.
Use an Invert node to walk toward higher values.

With `network`, each particle snaps to the nearest network vertex, then follows
existing edges. Shared vertices weld within `0.00001` canvas units, including
vertices on either side of a hash-cell boundary. Curves are flattened with the
standard geometry sampler. Crossings and T junctions inside segments are not
split automatically: provide shared vertices there if they should be connected.
Overlapping edges with different vertex subdivisions likewise need matching
vertices. This suits the shared cell boundaries in Voronoi artwork.

- `route` computes routes to all network vertices at or below `target`. Edge
  cost is `length × (1 + uphill_penalty × max(0, destination - source))`.
  This favors low-uphill routes while allowing detours around local minima.
  It is target routing guided by the field, rather than strict gradient descent.
  Disconnected particles with no reachable target stay still and emit a warning.
- `descent` chooses the steepest downhill adjacent edge, stopping at local
  minima or plateaus. It never takes uphill detours.

Enable `stochastic` in network `descent` mode to sample among downhill edges
instead of always taking the steepest. An edge's weight is its field decrease
divided by its length, so an edge with twice the downhill slope gets twice the
chance. Uphill and flat edges are excluded. `seed` selects a repeatable walk;
each particle has an independent random stream so changing progress or the
number of particles preserves existing trail prefixes. The toggle defaults
to off and applies to network descent; routing and free descent are unchanged.

Without `network`, both modes use numerical gradient descent with backtracking
and `step_size` as the maximum step distance. Flat gradients stop motion. Free
walks have no canvas boundary constraint; fields determine their behavior.

`max_length` limits total travel per particle in canvas units. `progress` scales
that length budget from 0 to 1, including partial network edges. Connect a float
or Time node's progress output to animate trail growth. `max_steps` separately
limits work per particle; network steps count traversed edges. `stroke_width`
sets trail width; use the existing color nodes to style trails and Combine SVGs
to layer them over the original network. Growth is recomputed deterministically
from the seeds on each evaluation; there is no hidden simulation state.

## Eyeball example

`flows/eyeball.json` keeps the original field-driven Voronoi network and adds a
radial walking field centered at `(500, 500)`, radius `500`. A distribution node
seeds 160 particles in values `0.88–0.98` (radii `440–490`). The walk routes toward
values at most `0.22` (radius `110`, just outside the pupil), and orange-red trails
overlay the black network. The output canvas is 1000 × 1000 to fit the circle.

Change seed count, seed band, density, travel budget, target, or trail color
independently. The walking field is separate from the field controlling cell
sizes, so changing motion does not change the artwork's geometry.

The Clip to Solid node uses `operation: remove` with `mode: outside`: cells
that overlap the pupil are discarded whole, leaving the surviving network
edges intact. Its default `operation: clip` preserves existing saved flows.
For `mode: inside`, Remove keeps only paths fully inside the solid. For
`mode: outside`, it keeps only paths with no area overlapping the solid.
Surviving closed paths retain their original commands and styles.
