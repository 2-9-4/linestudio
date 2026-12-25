NodeResult execute_geometry_transform(const NodeExecutionContext& context) {
  const auto source = geometry_input(context);
  if (!source) return {{{"geometry", GeometryPtr{}}}, {}};
  const auto& type = context.node.type;
  if (type == "deform/SurfaceWrap" || type == "deform/SurfaceStrokeWidth") {
    const auto mesh = input<MeshPtr>(context, "surface");
    if (!mesh || !*mesh || !(*mesh)->surface)
      return {{}, {node_error(context.node, "surface.input", "Connect a parametric surface mesh")}};
    const auto& s = *(*mesh)->surface;
    auto result = std::make_shared<Geometry2D>();
    result->shape = CanvasShape{s.width, s.height};
    const bool wrap = type == "deform/SurfaceWrap";
    const bool clip_y = bool_input(context, "clip_y", true);
    const auto mode = text_input(context, "mode", "constant_physical");
    const double blend = clamp01(numeric_input(context, "strength", 1.0));
    const double max_step = std::max(0.01, numeric_input(context, "segment_length", 2.0));
    const double min_factor = std::max(0.001, numeric_input(context, "min_factor", 0.25));
    const double max_factor = std::max(min_factor, numeric_input(context, "max_factor", 4.0));
    const double sy = std::hypot(s.axial_length, s.radius_end - s.radius_start) / s.height;
    if (!wrap && blend == 0.0) return {{{"geometry", source}}, {}};
    const auto same = [](const Point& a, const Point& b) {
      return std::hypot(a[0] - b[0], a[1] - b[1]) <= 1e-8;
    };
    for (std::size_t path = 0; path < source->path_count() && !context.cancelled(); ++path) {
      const auto style = source->path_style(path);
      if (style.has_fill)
        return {{}, {node_error(context.node, "surface.stroke_only", "Surface operations accept stroke paths only")}};
      auto points = source->path_points(path, 16);
      if (points.size() < 2) continue;
      if (source->path_closed(path) && !same(points.front(), points.back())) points.push_back(points.front());
      std::vector<Point> run;
      const auto flush = [&]() {
        if (run.size() >= 2) result->add_polyline(run, false, style);
        run.clear();
      };
      const auto append = [&](const Point& a, const Point& b) {
        if (same(a, b)) return;
        if (!run.empty() && !same(run.back(), a)) flush();
        if (run.empty()) run.push_back(a);
        run.push_back(b);
      };
      for (std::size_t i = 1; i < points.size() && !context.cancelled(); ++i) {
        const auto a = points[i - 1], b = points[i];
        const double dx = b[0] - a[0], dy = b[1] - a[1], length = std::hypot(dx, dy);
        if (length <= kEpsilon) continue;
        if (!std::isfinite(length) || !std::isfinite(a[0]) || !std::isfinite(a[1]))
          return {{}, {node_error(context.node, "surface.coordinate", "Nonfinite stroke coordinate")}};
        const auto point_at = [&](double t) -> Point { return {a[0] + t * dx, a[1] + t * dy}; };
        if (!wrap) {
          const double count = std::ceil(length / max_step);
          if (count > 100000.0)
            return {{}, {node_error(context.node, "surface.segment_limit", "Stroke subdivision limit exceeded")}};
          const int segments = std::max(1, static_cast<int>(count));
          for (int k = 0; k < segments && !context.cancelled(); ++k) {
            const double t0 = static_cast<double>(k) / segments;
            const double t1 = static_cast<double>(k + 1) / segments;
            const double r = s.radius(point_at((t0 + t1) * 0.5)[1]);
            const double sx = 2.0 * std::numbers::pi * r / s.width;
            const double normal_scale = sx * sy / std::hypot(sx * dx / length, sy * dy / length);
            double factor = 1.0 / normal_scale;
            if (mode == "radius_scaled_physical") factor *= r / s.radius_start;
            if (mode == "radius_scaled_uv") factor = r / s.radius_start;
            auto local_style = style;
            local_style.stroke_width *= std::lerp(1.0, std::clamp(factor, min_factor, max_factor), blend);
            result->add_polyline({point_at(t0), point_at(t1)}, false, local_style);
          }
          continue;
        }
        double lo = 0.0, hi = 1.0;
        if (clip_y) {
          if (std::abs(dy) < kEpsilon) {
            if (a[1] < 0.0 || a[1] > s.height) { flush(); continue; }
          } else {
            const double t0 = -a[1] / dy, t1 = (s.height - a[1]) / dy;
            lo = std::max(lo, std::min(t0, t1));
            hi = std::min(hi, std::max(t0, t1));
          }
        }
        if (hi <= lo) { flush(); continue; }
        if (lo > 0.0) flush();
        std::vector<double> cuts{lo, hi};
        if (std::abs(dx) > kEpsilon) {
          const double first = std::floor(std::min(point_at(lo)[0], point_at(hi)[0]) / s.width) + 1.0;
          const double last = std::ceil(std::max(point_at(lo)[0], point_at(hi)[0]) / s.width) - 1.0;
          if (last - first > 10000.0 || std::max(std::abs(first), std::abs(last)) > 1e12)
            return {{}, {node_error(context.node, "surface.wrap_limit", "Too many periods in stroke")}};
          for (double k = first; k <= last; ++k) {
            const double t = (k * s.width - a[0]) / dx;
            if (t > lo && t < hi) cuts.push_back(t);
          }
        }
        std::sort(cuts.begin(), cuts.end());
        for (std::size_t k = 1; k < cuts.size(); ++k) {
          const double t0 = cuts[k - 1], t1 = cuts[k];
          const double tile = std::floor(point_at((t0 + t1) * 0.5)[0] / s.width);
          auto p = point_at(t0), q = point_at(t1);
          p[0] = std::clamp(p[0] - tile * s.width, 0.0, s.width);
          q[0] = std::clamp(q[0] - tile * s.width, 0.0, s.width);
          if (clip_y) { p[1] = std::clamp(p[1], 0.0, s.height); q[1] = std::clamp(q[1], 0.0, s.height); }
          append(p, q);
        }
        if (hi < 1.0) flush();
      }
      flush();
    }
    if (context.cancelled()) return {};
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/Rotate") {
    const double radians = numeric_input(context, "angle", 0.0) * std::numbers::pi / 180.0;
    const double cx = numeric_input(context, "cx", 450.0);
    const double cy = numeric_input(context, "cy", 350.0);
    const double cosine = std::cos(radians), sine = std::sin(radians);
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      auto points = source->path_points(path);
      for (auto& point : points) {
        if (context.cancelled()) break;
        const double x = point[0] - cx, y = point[1] - cy;
        point = {cx + x * cosine - y * sine, cy + x * sine + y * cosine};
      }
      result->add_polyline(points, source->path_closed(path), source->path_style(path));
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/Fisheye") {
    const double cx = numeric_input(context, "cx", 450.0);
    const double cy = numeric_input(context, "cy", 350.0);
    const double radius = std::max(kEpsilon, numeric_input(context, "radius", 300.0));
    const double strength = numeric_input(context, "strength", 0.5);
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      auto points = source->path_points(path);
      for (auto& point : points) {
        if (context.cancelled()) break;
        const double dx = point[0] - cx, dy = point[1] - cy;
        const double distance = std::hypot(dx, dy);
        if (distance >= radius) continue;
        const double normalized = distance / radius;
        const double factor = 1.0 + strength * normalized * normalized;
        point = {cx + dx * factor, cy + dy * factor};
      }
      result->add_polyline(points, source->path_closed(path), source->path_style(path));
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/Smooth") {
    const int iterations = std::clamp(integer_input(context, "iterations", 2), 1, 10);
    const double tension = clamp01(numeric_input(context, "tension", 0.5));
    const auto interpolate = [tension](double p0, double p1, double p2,
                                       double p3) {
      constexpr double t = 0.5;
      constexpr double t2 = t * t;
      constexpr double t3 = t2 * t;
      const double tau = (1.0 - tension) * 0.5;
      const double v0 = (p2 - p0) * tau;
      const double v1 = (p3 - p1) * tau;
      const double a = 2.0 * p1 - 2.0 * p2 + v0 + v1;
      const double b = -3.0 * p1 + 3.0 * p2 - 2.0 * v0 - v1;
      return a * t3 + b * t2 + v0 * t + p1;
    };
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      auto points = source->path_points(path);
      const bool closed = source->path_closed(path);
      for (int iteration = 0;
           iteration < iterations && points.size() >= 2 && !context.cancelled();
           ++iteration) {
        std::vector<Point> next;
        const std::size_t limit = closed ? points.size() : points.size() - 1;
        for (std::size_t i = 0; i < limit && !context.cancelled(); ++i) {
          const auto& p1 = points[i];
          const auto& p2 = points[(i + 1) % points.size()];
          Point p0, p3;
          if (closed) {
            p0 = points[(i + points.size() - 1) % points.size()];
            p3 = points[(i + 2) % points.size()];
          } else {
            p0 = i == 0
                ? Point{2.0 * p1[0] - p2[0], 2.0 * p1[1] - p2[1]}
                : points[i - 1];
            p3 = i == points.size() - 2
                ? Point{2.0 * p2[0] - p1[0], 2.0 * p2[1] - p1[1]}
                : points[i + 2];
          }
          next.push_back(p1);
          next.push_back({interpolate(p0[0], p1[0], p2[0], p3[0]),
                          interpolate(p0[1], p1[1], p2[1], p3[1])});
        }
        if (!closed) next.push_back(points.back());
        points = std::move(next);
      }
      result->add_polyline(points, closed, source->path_style(path));
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/Offset") {
    const double distance = numeric_input(context, "distance", -5.0);
    const bool use_gradient = text_input(context, "mode", "Fixed") == "Gradient";
    const auto field = field_input(context);
    const bool clamp = bool_input(context, "clamp", false);
    const bool round = bool_input(context, "round", false);
    const int resolution = std::clamp(integer_input(context, "resolution", 8), 2, 32);
#ifdef SHADE_HAS_CLIPPER2
    if (!round && !use_gradient) {
      if (auto packed =
              try_fast_packed_triangle_offset(*source, distance)) {
        return {{{"geometry", std::const_pointer_cast<const Geometry2D>(packed)}}, {}};
      }
    }
#endif
    auto result = std::make_shared<Geometry2D>();
    result->commands.reserve(source->commands.size());
    result->coordinates.reserve(source->coordinates.size());
    result->path_command_offsets.reserve(source->path_command_offsets.size());
    result->path_coordinate_offsets.reserve(source->path_coordinate_offsets.size());
    result->path_style_ids.reserve(source->path_style_ids.size());
    result->styles = source->styles;
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      std::array<Point, 16> linear_points{};
      const auto linear_count = copy_linear_path(*source, path, linear_points);
      std::vector<Point> owned_points;
      if (linear_count == 0) owned_points = source->path_points(path);
      const std::span<const Point> points = linear_count > 0
          ? std::span<const Point>(linear_points.data(), linear_count)
          : std::span<const Point>(owned_points);
      if (points.size() < 3) {
        if (owned_points.empty())
          owned_points.assign(points.begin(), points.end());
        result->add_polyline(owned_points, source->path_closed(path),
                             source->path_style(path));
        continue;
      }
      Point center{};
      for (const auto& point : points) {
        center[0] += point[0];
        center[1] += point[1];
      }
      center[0] /= static_cast<double>(points.size());
      center[1] /= static_cast<double>(points.size());
      const double local_distance = use_gradient && field
          ? distance * clamp01(field->sample(center[0], center[1], context.render.time_seconds))
          : distance;
#ifdef SHADE_HAS_CLIPPER2
      const auto join = round
          ? Clipper2Lib::JoinType::Round : Clipper2Lib::JoinType::Miter;
      const double arc_tolerance = round && std::abs(local_distance) > kEpsilon
          ? std::abs(local_distance) *
                (1.0 - std::cos(std::numbers::pi / (2.0 * resolution)))
          : 0.0;
      if (!round && source->path_closed(path)) {
        std::array<Point, 16> fast_offset{};
        std::size_t fast_count = 0;
        if (try_fast_miter_offset(points, local_distance, clamp,
                                  fast_offset, fast_count)) {
          if (fast_count > 0)
            append_linear_path(
                *result,
                std::span<const Point>(fast_offset.data(), fast_count),
                source->path_style_ids[path]);
          continue;
        }
      }
      if (owned_points.empty())
        owned_points.assign(points.begin(), points.end());
      // The legacy offset uses a left-hand edge normal, so the same numeric
      // distance changes sign when polygon winding changes. Clipper's delta is
      // orientation-independent for closed polygons.
      const double winding = polygon_area(owned_points) >= 0.0 ? 1.0 : -1.0;
      const auto offset_paths = Clipper2Lib::InflatePaths(
          Clipper2Lib::PathsD{to_clipper_path(owned_points)},
          -local_distance * winding, join, Clipper2Lib::EndType::Polygon,
          2.0, 4, arc_tolerance);
      for (const auto& offset : offset_paths) {
        auto offset_points = from_clipper_path(offset);
        if (clamp && local_distance * winding > 0.0) {
          const bool inside = std::all_of(
              offset_points.begin(), offset_points.end(),
              [&](const Point& point) {
                return point_in_polygon(point, owned_points);
              });
          if (!inside || std::abs(polygon_area(offset_points)) >
                             std::abs(polygon_area(owned_points)) + 1e-6)
            continue;
        }
        result->add_polyline(offset_points, true, source->path_style(path));
      }
#else
      if (owned_points.empty())
        owned_points.assign(points.begin(), points.end());
      double average = 0.0;
      for (const auto& point : owned_points)
        average += std::hypot(point[0] - center[0], point[1] - center[1]);
      average = owned_points.empty()
          ? 1.0 : average / static_cast<double>(owned_points.size());
      const double scale = std::max(0.0, (average + local_distance) /
                                             std::max(kEpsilon, average));
      for (auto& point : owned_points) {
        point[0] = center[0] + (point[0] - center[0]) * scale;
        point[1] = center[1] + (point[1] - center[1]) * scale;
      }
      result->add_polyline(owned_points, source->path_closed(path),
                           source->path_style(path));
#endif
    }
#ifdef SHADE_HAS_CLIPPER2
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
#else
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}},
             {node_error(context.node, "offset.approximation",
                         "Offset uses the built-in radial approximation until Clipper2 is linked",
                         Diagnostic::Severity::Warning)}};
#endif
  }
  if (type == "deform/TopoRound") {
    const double requested_radius = std::max(0.0, numeric_input(context, "radius", 10.0));
    const bool in_out = text_input(context, "mode", "Out-In") == "In-Out";
    const int resolution = std::clamp(integer_input(context, "resolution", 8), 2, 32);
    if (requested_radius <= kEpsilon) return {{{"geometry", source}}, {}};
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      const auto points = source->path_points(path);
      if (points.size() < 3) {
        result->add_polyline(points, source->path_closed(path), source->path_style(path));
        continue;
      }
#ifdef SHADE_HAS_CLIPPER2
      Clipper2Lib::PathsD rounded;
      double radius = requested_radius;
      const double minimum = std::max(1e-4, requested_radius * 0.01);
      for (int attempt = 0; attempt < 8 && radius >= minimum && rounded.empty(); ++attempt) {
        const double tolerance = radius *
            (1.0 - std::cos(std::numbers::pi / (2.0 * resolution)));
        const double first_delta = in_out ? -radius : radius;
        auto first = Clipper2Lib::InflatePaths(
            Clipper2Lib::PathsD{to_clipper_path(points)}, first_delta,
            Clipper2Lib::JoinType::Round, Clipper2Lib::EndType::Polygon,
            2.0, 4, tolerance);
        if (!first.empty()) {
          rounded = Clipper2Lib::InflatePaths(
              first, -first_delta, Clipper2Lib::JoinType::Miter,
              Clipper2Lib::EndType::Polygon, 2.0, 4);
        }
        radius *= 0.5;
      }
      if (rounded.empty()) {
        result->add_polyline(points, source->path_closed(path), source->path_style(path));
      } else {
        for (const auto& polygon : rounded)
          result->add_polyline(from_clipper_path(polygon), true, source->path_style(path));
      }
#else
      result->add_polyline(points, source->path_closed(path), source->path_style(path));
#endif
    }
#ifdef SHADE_HAS_CLIPPER2
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
#else
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}},
             {node_error(context.node, "topo_round.backend",
                         "Topological Round requires the Clipper2 geometry backend",
                         Diagnostic::Severity::Warning)}};
#endif
  }
  if (type == "deform/ClipToSolid") {
    const auto solid = geometry_input(context, "solid");
    if (!solid) return {{{"geometry", GeometryPtr{}}}, {}};
    auto result = std::make_shared<Geometry2D>();
#ifdef SHADE_HAS_CLIPPER2
    Clipper2Lib::PathsD solid_paths;
    for (std::size_t path = 0; path < solid->path_count(); ++path) {
      if (!solid->path_closed(path)) continue;
      auto points = solid->path_points(path, 64);
      if (points.size() >= 3) solid_paths.push_back(to_clipper_path(points));
    }
    const bool outside = text_input(context, "mode", "inside") == "outside";
    const bool remove = text_input(context, "operation", "clip") == "remove";
    result->shape = source->shape;
    for (std::size_t source_path = 0;
         source_path < source->path_count() && !context.cancelled(); ++source_path) {
      if (!source->path_closed(source_path)) continue;
      auto points = source->path_points(source_path, 64);
      if (points.size() < 3) continue;
      const Clipper2Lib::PathsD subject_paths{to_clipper_path(points)};
      if (remove) {
        // Reject paths with any area on the unwanted side, including a solid
        // enclosed by a subject polygon with no vertices inside the solid.
        const auto rejected = outside
            ? Clipper2Lib::Intersect(subject_paths, solid_paths,
                                      Clipper2Lib::FillRule::NonZero, 4)
            : Clipper2Lib::Difference(subject_paths, solid_paths,
                                       Clipper2Lib::FillRule::NonZero, 4);
        if (rejected.empty()) {
          // Keep original commands, coordinates, and style exactly (curves too).
          const auto command_begin = source->path_command_offsets[source_path];
          const auto command_end = source->path_command_offsets[source_path + 1];
          const auto coordinate_begin = source->path_coordinate_offsets[source_path];
          const auto coordinate_end = source->path_coordinate_offsets[source_path + 1];
          result->commands.insert(result->commands.end(),
              source->commands.begin() + command_begin, source->commands.begin() + command_end);
          result->coordinates.insert(result->coordinates.end(),
              source->coordinates.begin() + coordinate_begin, source->coordinates.begin() + coordinate_end);
          result->path_command_offsets.push_back(static_cast<std::uint32_t>(result->commands.size()));
          result->path_coordinate_offsets.push_back(static_cast<std::uint32_t>(result->coordinates.size()));
          result->path_style_ids.push_back(static_cast<std::uint32_t>(result->styles.size()));
          result->styles.push_back(source->path_style(source_path));
        }
        continue;
      }
      const auto clipped = outside
          ? Clipper2Lib::Difference(subject_paths, solid_paths,
                                    Clipper2Lib::FillRule::NonZero, 4)
          : Clipper2Lib::Intersect(subject_paths, solid_paths,
                                   Clipper2Lib::FillRule::NonZero, 4);
      const auto& style = source->path_style(source_path);
      for (const auto& path : clipped) {
        if (context.cancelled()) break;
        if (path.size() >= 3)
          result->add_polyline(from_clipper_path(path), true, style);
      }
    }
#else
    result->append(*source);
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}},
             {node_error(context.node, "clip.backend",
                         "Clip to Solid requires the Clipper2 geometry backend",
                         Diagnostic::Severity::Warning)}};
#endif
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/ClipBoundary") {
    const double cx = numeric_input(context, "cx", 450.0), cy = numeric_input(context, "cy", 350.0);
    const double width = numeric_input(context, "width", 900.0), height = numeric_input(context, "height", 700.0);
    const bool ellipse = text_input(context, "shape", "rectangle") == "circle";
    const bool remove = text_input(context, "mode", "clip") == "remove";
    const double rx = std::max(kEpsilon, width * 0.5);
    const double ry = std::max(kEpsilon, height * 0.5);
    const double left = cx - rx, top = cy - ry, right = cx + rx, bottom = cy + ry;
    const auto point_inside = [&](const Point& point) {
      if (!ellipse)
        return point[0] >= left - 0.001 && point[0] <= right + 0.001 &&
               point[1] >= top - 0.001 && point[1] <= bottom + 0.001;
      const double dx = (point[0] - cx) / rx;
      const double dy = (point[1] - cy) / ry;
      return dx * dx + dy * dy <= 1.0001;
    };
    const auto clip_ellipse = [&](const std::vector<Point>& points) {
      std::vector<Point> clipped;
      if (points.size() < 3) return clipped;
      for (std::size_t i = 0; i < points.size() && !context.cancelled(); ++i) {
        const auto& a = points[i];
        const auto& b = points[(i + 1) % points.size()];
        const bool a_inside = point_inside(a);
        const bool b_inside = point_inside(b);
        const double dx = b[0] - a[0], dy = b[1] - a[1];
        const double ex = (a[0] - cx) / rx, ey = (a[1] - cy) / ry;
        const double fdx = dx / rx, fdy = dy / ry;
        const double qa = fdx * fdx + fdy * fdy;
        const double qb = 2.0 * (ex * fdx + ey * fdy);
        const double qc = ex * ex + ey * ey - 1.0;
        std::vector<double> hits;
        const double discriminant = qb * qb - 4.0 * qa * qc;
        if (qa > kEpsilon && discriminant >= 0.0) {
          const double root = std::sqrt(discriminant);
          const double t1 = (-qb - root) / (2.0 * qa);
          const double t2 = (-qb + root) / (2.0 * qa);
          if (t1 > 0.0001 && t1 < 0.9999) hits.push_back(t1);
          if (t2 > 0.0001 && t2 < 0.9999) hits.push_back(t2);
          std::sort(hits.begin(), hits.end());
        }
        if (a_inside && b_inside) {
          clipped.push_back(a);
        } else if (a_inside && !b_inside) {
          clipped.push_back(a);
          if (!hits.empty()) clipped.push_back({a[0] + hits.front() * dx,
                                                a[1] + hits.front() * dy});
        } else if (!a_inside && b_inside) {
          if (!hits.empty()) clipped.push_back({a[0] + hits.back() * dx,
                                                a[1] + hits.back() * dy});
        } else if (hits.size() >= 2) {
          clipped.push_back({a[0] + hits[0] * dx, a[1] + hits[0] * dy});
          clipped.push_back({a[0] + hits[1] * dx, a[1] + hits[1] * dy});
        }
      }
      return clipped;
    };
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      auto points = source->path_points(path);
      const bool closed = source->path_closed(path);
      if (points.size() < (closed ? 3u : 2u)) continue;
      const bool fully_inside = std::all_of(points.begin(), points.end(), point_inside);
      if (remove) {
        if (fully_inside)
          result->add_polyline(points, source->path_closed(path), source->path_style(path));
        continue;
      }
      if (!closed) {
        std::vector<Point> fragment;
        const auto flush = [&]() {
          if (fragment.size() >= 2)
            result->add_polyline(fragment, false, source->path_style(path));
          fragment.clear();
        };
        for (std::size_t i = 1; i < points.size() && !context.cancelled(); ++i) {
          const auto& a = points[i - 1];
          const auto& b = points[i];
          const double dx = b[0] - a[0], dy = b[1] - a[1];
          double lo = 0.0, hi = 1.0;
          if (ellipse) {
            const double x = (a[0] - cx) / rx, y = (a[1] - cy) / ry;
            const double vx = dx / rx, vy = dy / ry;
            const double qa = vx * vx + vy * vy;
            const double qb = 2.0 * (x * vx + y * vy);
            const double qc = x * x + y * y - 1.0;
            const double disc = qb * qb - 4.0 * qa * qc;
            if (qa <= kEpsilon) { if (qc > 0.0) hi = -1.0; }
            else if (disc < 0.0) hi = -1.0;
            else {
              const double root = std::sqrt(disc);
              lo = std::max(lo, (-qb - root) / (2.0 * qa));
              hi = std::min(hi, (-qb + root) / (2.0 * qa));
            }
          } else {
            const auto bound = [&](double p, double q) {
              if (std::abs(p) <= kEpsilon) { if (q < 0.0) hi = -1.0; }
              else if (p < 0.0) lo = std::max(lo, q / p);
              else hi = std::min(hi, q / p);
            };
            bound(-dx, a[0] - left); bound(dx, right - a[0]);
            bound(-dy, a[1] - top); bound(dy, bottom - a[1]);
          }
          if (hi - lo <= kEpsilon) { flush(); continue; }
          const Point start{a[0] + lo * dx, a[1] + lo * dy};
          const Point end{a[0] + hi * dx, a[1] + hi * dy};
          if (fragment.empty()) fragment.push_back(start);
          else if (std::hypot(fragment.back()[0] - start[0], fragment.back()[1] - start[1]) > 1e-7) {
            flush(); fragment.push_back(start);
          }
          fragment.push_back(end);
          if (hi < 1.0 - kEpsilon) flush();
        }
        flush();
        continue;
      }
      if (!fully_inside)
        points = ellipse ? clip_ellipse(points)
                         : clip_rectangle(std::move(points), left, top, right, bottom);
      if (points.size() >= 3)
        result->add_polyline(points, true, source->path_style(path));
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/FilletCorners") {
    const double max_radius = std::max(0.0, numeric_input(context, "max_radius", 10.0));
    const int resolution = std::max(2, integer_input(context, "resolution", 6));
    const auto mode = text_input(context, "mode", "proportional");
    const bool fixed = mode == "fixed" || mode == "stable";
    const auto field = field_input(context);
    const auto close = [](const Point& a, const Point& b, double epsilon = 1e-6) {
      return std::hypot(a[0] - b[0], a[1] - b[1]) <= epsilon;
    };
    const auto cross = [](const Point& a, const Point& b) {
      return a[0] * b[1] - a[1] * b[0];
    };
    const auto dot = [](const Point& a, const Point& b) {
      return a[0] * b[0] + a[1] * b[1];
    };
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      const auto original = source->path_points(path);
      if (original.size() < 3) {
        result->add_polyline(original, source->path_closed(path), source->path_style(path));
        continue;
      }
      std::vector<Point> points;
      points.reserve(original.size());
      for (const auto& point : original) {
        if (points.empty() || !close(points.back(), point)) points.push_back(point);
      }
      if (points.size() > 1 && close(points.front(), points.back())) points.pop_back();
      if (points.size() < 3) {
        result->add_polyline(original, source->path_closed(path), source->path_style(path));
        continue;
      }
      const auto center = centroid(points);
      const double radius = max_radius * (field
          ? clamp01(field->sample(center[0], center[1], context.render.time_seconds))
          : 1.0);
      if (radius <= kEpsilon) {
        result->add_polyline(points, true, source->path_style(path));
        continue;
      }
      const std::size_t count = points.size();
      std::vector<Point> directions(count);
      std::vector<double> lengths(count);
      for (std::size_t i = 0; i < count && !context.cancelled(); ++i) {
        const double dx = points[(i + 1) % count][0] - points[i][0];
        const double dy = points[(i + 1) % count][1] - points[i][1];
        lengths[i] = std::hypot(dx, dy);
        if (lengths[i] > kEpsilon)
          directions[i] = {dx / lengths[i], dy / lengths[i]};
      }
      std::vector<double> tangent(count, 0.0), turns(count, 0.0), denominators(count, 0.0);
      for (std::size_t corner = 0; corner < count && !context.cancelled(); ++corner) {
        const std::size_t incoming = (corner + count - 1) % count;
        const double turn = cross(directions[incoming], directions[corner]);
        const double denominator = 1.0 - dot(directions[incoming], directions[corner]);
        turns[corner] = turn;
        denominators[corner] = denominator;
        if (std::abs(turn) <= kEpsilon || denominator <= kEpsilon) continue;
        const double ideal = radius * denominator / std::abs(turn);
        const double edge_factor = fixed ? 0.5 : 1.0;
        tangent[corner] = std::min({ideal, lengths[incoming] * edge_factor,
                                    lengths[corner] * edge_factor});
      }
      if (!fixed) {
        for (std::size_t iteration = 0;
             iteration < count * 4 && !context.cancelled(); ++iteration) {
          bool changed = false;
          for (std::size_t edge = 0; edge < count && !context.cancelled(); ++edge) {
            const std::size_t next = (edge + 1) % count;
            const double sum = tangent[edge] + tangent[next];
            if (sum <= lengths[edge] + kEpsilon || sum <= kEpsilon) continue;
            const double scale = lengths[edge] / sum;
            tangent[edge] *= scale;
            tangent[next] *= scale;
            changed = true;
          }
          if (!changed) break;
        }
      }
      std::vector<Point> filleted;
      const auto add_point = [&](const Point& point) {
        if (filleted.empty() || !close(filleted.back(), point)) filleted.push_back(point);
      };
      for (std::size_t corner = 0; corner < count && !context.cancelled(); ++corner) {
        const std::size_t incoming = (corner + count - 1) % count;
        const auto& point = points[corner];
        const auto& in_direction = directions[incoming];
        const auto& out_direction = directions[corner];
        const double distance = tangent[corner];
        if (distance <= 1e-6 || std::abs(turns[corner]) <= kEpsilon ||
            denominators[corner] <= kEpsilon) {
          add_point(point);
          continue;
        }
        const Point entry{point[0] - in_direction[0] * distance,
                          point[1] - in_direction[1] * distance};
        const Point exit{point[0] + out_direction[0] * distance,
                         point[1] + out_direction[1] * distance};
        const double actual_radius =
            distance * std::abs(turns[corner]) / denominators[corner];
        const double sign = turns[corner] >= 0.0 ? 1.0 : -1.0;
        const Point in_normal = sign > 0.0
            ? Point{-in_direction[1], in_direction[0]}
            : Point{in_direction[1], -in_direction[0]};
        const Point out_normal = sign > 0.0
            ? Point{-out_direction[1], out_direction[0]}
            : Point{out_direction[1], -out_direction[0]};
        const Point first{entry[0] + in_normal[0] * actual_radius,
                          entry[1] + in_normal[1] * actual_radius};
        const Point second{exit[0] + out_normal[0] * actual_radius,
                           exit[1] + out_normal[1] * actual_radius};
        const double determinant = cross(in_direction, out_direction);
        if (std::abs(determinant) <= kEpsilon) {
          add_point(point);
          continue;
        }
        const Point delta{second[0] - first[0], second[1] - first[1]};
        const double line_t = cross(delta, out_direction) / determinant;
        const Point arc_center{first[0] + in_direction[0] * line_t,
                               first[1] + in_direction[1] * line_t};
        const Point start_vector{entry[0] - arc_center[0], entry[1] - arc_center[1]};
        const Point end_vector{exit[0] - arc_center[0], exit[1] - arc_center[1]};
        const double start_angle = std::atan2(start_vector[1], start_vector[0]);
        double arc_angle = std::acos(std::clamp(
            dot(start_vector, end_vector) / (actual_radius * actual_radius), -1.0, 1.0));
        if (!std::isfinite(arc_angle) || arc_angle < 1e-6) {
          add_point(entry);
          add_point(exit);
          continue;
        }
        if (cross(start_vector, end_vector) < 0.0) arc_angle *= -1.0;
        add_point(entry);
        for (int sample = 1;
             sample <= resolution - 2 && !context.cancelled(); ++sample) {
          const double angle = start_angle + arc_angle * sample / (resolution - 1.0);
          add_point({arc_center[0] + std::cos(angle) * actual_radius,
                     arc_center[1] + std::sin(angle) * actual_radius});
        }
        add_point(exit);
      }
      result->add_polyline(filleted.size() >= 3 ? filleted : original, true,
                           source->path_style(path));
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/InscribedSquare") {
    const double margin = numeric_input(context, "margin", 0.0);
    const double angle = numeric_input(context, "angle", 0.0) * std::numbers::pi / 180.0;
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      auto points = source->path_points(path);
      if (points.size() < 3) continue;
      const auto center = centroid(points);
      double radius = std::numeric_limits<double>::max();
      for (const auto& point : points) radius = std::min(radius, std::hypot(point[0] - center[0], point[1] - center[1]));
      double half_size = std::max(0.0, radius - margin) / std::sqrt(2.0);
      const auto square_at = [&](double half) {
        std::vector<Point> square;
        square.reserve(4);
        for (int i = 0; i < 4; ++i) {
          const double a = angle + std::numbers::pi * 0.25 + i * std::numbers::pi * 0.5;
          square.push_back({center[0] + std::cos(a) * half * std::sqrt(2.0),
                            center[1] + std::sin(a) * half * std::sqrt(2.0)});
        }
        return square;
      };
      const auto fits = [&](const std::vector<Point>& square) {
        for (std::size_t i = 0; i < square.size(); ++i) {
          if (!point_in_polygon(square[i], points)) return false;
          const Point midpoint{(square[i][0] + square[(i + 1) % 4][0]) * 0.5,
                               (square[i][1] + square[(i + 1) % 4][1]) * 0.5};
          if (!point_in_polygon(midpoint, points)) return false;
        }
        return true;
      };
      double low = 0.0, high = half_size;
      for (int iteration = 0; iteration < 32 && !context.cancelled(); ++iteration) {
        const double candidate = (low + high) * 0.5;
        if (fits(square_at(candidate))) low = candidate;
        else high = candidate;
      }
      half_size = low;
      if (half_size <= kEpsilon) continue;
      std::vector<Point> square;
      square = square_at(half_size);
      result->add_polyline(square, true, source->path_style(path));
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/LineCrackle") {
    // Match the legacy crackle geometry: subdivide each edge, then displace
    // samples along that edge's normal. Frequency is expressed as samples per
    // 100 coordinate units so the result is independent of the source's
    // existing vertex density.
    const double frequency = std::clamp(
        numeric_input(context, "frequency", 12.0), 0.01, 1000.0);
    const double amplitude = numeric_input(context, "amplitude", 8.0);
    const auto seed = static_cast<std::uint32_t>(integer_input(context, "seed", 42));
    const auto amplitude_field = field_input(context, "amplitude_field");
    const auto noise_field = field_input(context, "noise_field");
    const bool fade_edges = bool_input(context, "fade_at_axial_edges", false);
    if (fade_edges && (!source->shape || source->shape->height <= 0))
      return {{}, {node_error(context.node, "crackle.shape", "Edge fading needs a chart with a height")}};
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      const auto points = source->path_points(path);
      const bool closed = source->path_closed(path);
      if (points.size() < 2) continue;
      std::vector<Point> crackled;
      const std::size_t edge_count = closed ? points.size() : points.size() - 1;
      for (std::size_t edge = 0; edge < edge_count; ++edge) {
        if (context.cancelled()) break;
        const auto& a = points[edge];
        const auto& b = points[(edge + 1) % points.size()];
        const double dx = b[0] - a[0], dy = b[1] - a[1];
        const double length = std::hypot(dx, dy);
        if (length <= kEpsilon) continue;
        const double nx = -dy / length, ny = dx / length;
        const auto segments = std::max<std::size_t>(
            1, static_cast<std::size_t>(std::ceil(length * frequency / 100.0)));
        for (std::size_t sample = edge == 0 ? 0 : 1; sample <= segments; ++sample) {
          if (context.cancelled()) break;
          const double t = static_cast<double>(sample) / static_cast<double>(segments);
          const double x = a[0] + dx * t, y = a[1] + dy * t;
          // Limit displacement to the distance from either axial edge.
          // This keeps a spiral connected when Surface Wrap clips the chart.
          const double edge_scale = fade_edges && std::abs(amplitude) > kEpsilon
              ? std::clamp(std::min(y, source->shape->height - y) / std::abs(amplitude), 0.0, 1.0)
              : 1.0;
          const double local_amplitude = amplitude * edge_scale * (amplitude_field
              ? clamp01(amplitude_field->sample(x, y, context.render.time_seconds))
              : 1.0);
          double noise = 0.0;
          if (noise_field) {
            noise = clamp01(noise_field->sample(x, y, context.render.time_seconds)) * 2.0 - 1.0;
          } else {
            // Quantized coordinates keep shared/reversed edges on the same
            // seeded noise value despite insignificant interpolation error.
            const auto qx = static_cast<std::uint32_t>(
                static_cast<std::int64_t>(std::llround(x * 1024.0)));
            const auto qy = static_cast<std::uint32_t>(
                static_cast<std::int64_t>(std::llround(y * 1024.0)));
            const auto hash = seeded_hash(seed ^ seeded_hash(qx) ^
                                          (seeded_hash(qy) * 0x9e3779b9U));
            noise = static_cast<double>(hash) /
                        static_cast<double>(std::numeric_limits<std::uint32_t>::max()) *
                        2.0 - 1.0;
          }
          const double offset = local_amplitude * noise;
          crackled.push_back({x + nx * offset, y + ny * offset});
        }
      }
      if (crackled.size() >= 2)
        result->add_polyline(crackled, closed, source->path_style(path));
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/HatchFill") {
    const double base_angle = numeric_input(context, "angle", 45.0);
    const double minimum_spacing = std::max(0.1, numeric_input(context, "spacing", 8.0));
    const auto angle_field = field_input(context, "angle_field");
    const auto spacing_field = field_input(context, "spacing_field");
    auto result = std::make_shared<Geometry2D>();
    auto style = basic_style(context);
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      if (!source->path_closed(path)) continue;
      const auto polygon = source->path_points(path);
      if (polygon.size() < 3) continue;
      const auto center = centroid(polygon);
      // The reduced C++ catalog retained the legacy base angle/minimum spacing
      // but not its range/max widgets. Preserve their legacy defaults whenever
      // the corresponding modulation field is connected.
      const double angle_degrees = base_angle + (angle_field
          ? clamp01(angle_field->sample(center[0], center[1],
                                        context.render.time_seconds)) * 90.0
          : 0.0);
      const double spacing = spacing_field
          ? minimum_spacing +
                clamp01(spacing_field->sample(center[0], center[1],
                                              context.render.time_seconds)) *
                    (20.0 - minimum_spacing)
          : minimum_spacing;
      const double angle = angle_degrees * std::numbers::pi / 180.0;
      const double dx = std::cos(angle), dy = std::sin(angle);
      const double nx = -dy, ny = dx;
      double minimum = std::numeric_limits<double>::max(), maximum = -minimum;
      for (const auto& point : polygon) {
        if (context.cancelled()) break;
        const double projection = point[0] * nx + point[1] * ny;
        minimum = std::min(minimum, projection);
        maximum = std::max(maximum, projection);
      }
      for (double offset = minimum + spacing * 0.5;
           offset < maximum && !context.cancelled(); offset += spacing) {
        std::vector<double> intersections;
        for (std::size_t i = 0;
             i < polygon.size() && !context.cancelled(); ++i) {
          const auto& a = polygon[i]; const auto& b = polygon[(i + 1) % polygon.size()];
          const double pa = a[0] * nx + a[1] * ny - offset;
          const double pb = b[0] * nx + b[1] * ny - offset;
          if ((pa > 0.0) == (pb > 0.0)) continue;
          const double t = pa / (pa - pb);
          const double x = a[0] + (b[0] - a[0]) * t;
          const double y = a[1] + (b[1] - a[1]) * t;
          intersections.push_back(x * dx + y * dy);
        }
        std::sort(intersections.begin(), intersections.end());
        for (std::size_t i = 1; i < intersections.size(); i += 2) {
          result->add_polyline({{nx * offset + dx * intersections[i - 1], ny * offset + dy * intersections[i - 1]},
                                {nx * offset + dx * intersections[i], ny * offset + dy * intersections[i]}}, false, style);
        }
      }
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/Extrude3D") {
    const double maximum_height = numeric_input(context, "height", 30.0);
    const double angle = numeric_input(context, "angle", 45.0) * std::numbers::pi / 180.0;
    const Point direction{std::cos(angle), -std::sin(angle)};
    const auto field = field_input(context);
    const auto style = basic_style(context);
    struct ExtrudedPath {
      std::vector<Point> points;
      Point delta;
      double height;
      double sort_key;
    };
    std::vector<ExtrudedPath> paths;
    paths.reserve(source->path_count());
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      auto points = source->path_points(path);
      if (points.size() < 3) continue;
      const auto center = centroid(points);
      const double tone = field
          ? clamp01(field->sample(center[0], center[1], context.render.time_seconds))
          : 1.0;
      const double height = maximum_height * tone;
      paths.push_back({std::move(points),
                       {direction[0] * height, direction[1] * height},
                       height, center[0] * direction[0] + center[1] * direction[1]});
    }
    std::stable_sort(paths.begin(), paths.end(), [](const auto& a, const auto& b) {
      return a.sort_key < b.sort_key;
    });
    auto result = std::make_shared<Geometry2D>();
    for (const auto& path : paths) {
      if (context.cancelled()) break;
      if (std::abs(path.height) < 0.5) {
        result->add_polyline(path.points, true, style);
        continue;
      }
      std::vector<Point> top = path.points;
      for (auto& point : top) {
        if (context.cancelled()) break;
        point[0] += path.delta[0];
        point[1] += path.delta[1];
      }
      const double signed_area = polygon_area(path.points);
      for (std::size_t i = 0;
           i < path.points.size() && !context.cancelled(); ++i) {
        const auto next = (i + 1) % path.points.size();
        const double edge_x = path.points[next][0] - path.points[i][0];
        const double edge_y = path.points[next][1] - path.points[i][1];
        const Point outward = signed_area >= 0.0
            ? Point{edge_y, -edge_x} : Point{-edge_y, edge_x};
        if (outward[0] * path.delta[0] + outward[1] * path.delta[1] >= 0.0)
          continue;
        result->add_polyline(
            {path.points[i], path.points[next], top[next], top[i]}, true, style);
      }
      result->add_polyline(top, true, style);
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/VoronoiSubdivide") {
    const double density = std::clamp(numeric_input(context, "density", 2.0), 0.1, 200.0);
    const auto seed = static_cast<std::uint32_t>(integer_input(context, "seed", 42));
    const auto field = field_input(context);
    const auto* fitness_value = input<FitnessPtr>(context, "fitness");
    const auto fitness = fitness_value ? *fitness_value : FitnessPtr{};
    auto style = basic_style(context);
    auto result = std::make_shared<Geometry2D>();
    std::vector<std::vector<std::vector<Point>>> path_cells(source->path_count());
    const auto subdivide_path = [&](std::size_t path) {
      if (context.cancelled()) return;
      const auto boundary = source->path_points(path);
      if (boundary.size() < 3) return;
      const auto center = centroid(boundary);
      const double tone = field
          ? clamp01(field->sample(center[0], center[1], context.render.time_seconds))
          : 1.0;
      const auto count = static_cast<std::size_t>(std::clamp(
          std::llround(tone * density * std::abs(polygon_area(boundary)) / 1000.0),
          2LL, 500LL));

      double min_x = std::numeric_limits<double>::max();
      double min_y = min_x;
      double max_x = -min_x;
      double max_y = -min_x;
      for (const auto& point : boundary) {
        if (context.cancelled()) break;
        min_x = std::min(min_x, point[0]);
        min_y = std::min(min_y, point[1]);
        max_x = std::max(max_x, point[0]);
        max_y = std::max(max_y, point[1]);
      }
      const double box_area = (max_x - min_x) * (max_y - min_y);
      const double fill_ratio = box_area > kEpsilon
          ? std::max(std::abs(polygon_area(boundary)) / box_area, 0.01)
          : 1.0;
      const auto max_attempts = std::min<std::size_t>(
          static_cast<std::size_t>(std::ceil(count / fill_ratio)) * 4,
          count * 2000);
      std::uint32_t random_state = seed + static_cast<std::uint32_t>(path * 1013U);
      auto unit = [&]() {
        random_state += 0x6D2B79F5U;
        std::uint32_t value =
            (random_state ^ (random_state >> 15U)) * (1U | random_state);
        value = (value + ((value ^ (value >> 7U)) * (61U | value))) ^ value;
        return static_cast<double>(value ^ (value >> 14U)) / 4294967296.0;
      };
      std::vector<Point> sites;
      sites.reserve(count);
      for (std::size_t attempt = 0;
           attempt < max_attempts && sites.size() < count && !context.cancelled();
           ++attempt) {
        Point candidate{min_x + unit() * (max_x - min_x),
                        min_y + unit() * (max_y - min_y)};
        if (point_in_polygon(candidate, boundary)) sites.push_back(candidate);
      }
      if (sites.size() < 2) {
        path_cells[path].push_back(boundary);
        return;
      }
#ifdef SHADE_HAS_CGAL
      DynamicVoronoiDiagram diagram(sites, boundary);
      auto topology = diagram.topology();
      auto cells = diagram.cells(context, topology);
#else
      auto cells = voronoi_cells(sites, boundary, context);
#endif
      if (fitness) {
#ifdef SHADE_HAS_CGAL
        std::vector<std::int8_t> fitness_cache(sites.size(), -1);
#endif
        const auto maximum_passes = sites.size();
        for (std::size_t pass = 0;
             pass < maximum_passes && sites.size() >= 2 && !context.cancelled();
             ++pass) {
          std::vector<std::size_t> failing;
          for (std::size_t index = 0;
               index < cells.size() && !context.cancelled(); ++index) {
            if (cells[index].empty()) continue;
#ifdef SHADE_HAS_CGAL
            if (fitness_cache[index] < 0)
              fitness_cache[index] =
                  fitness_passes(*fitness, cells[index]) ? 1 : 0;
            if (fitness_cache[index] == 0)
#else
            if (!fitness_passes(*fitness, cells[index]))
#endif
              failing.push_back(index);
          }
          if (failing.empty()) break;

#ifndef SHADE_HAS_CGAL
          std::vector<std::array<double, 4>> cell_bounds(cells.size());
          for (std::size_t index = 0; index < cells.size(); ++index) {
            auto& bounds = cell_bounds[index];
            bounds = {std::numeric_limits<double>::max(),
                      std::numeric_limits<double>::max(),
                      std::numeric_limits<double>::lowest(),
                      std::numeric_limits<double>::lowest()};
            for (const auto& point : cells[index]) {
              bounds[0] = std::min(bounds[0], point[0]);
              bounds[1] = std::min(bounds[1], point[1]);
              bounds[2] = std::max(bounds[2], point[0]);
              bounds[3] = std::max(bounds[3], point[1]);
            }
          }

          const auto bounds_may_touch = [&](std::size_t first,
                                            std::size_t second) {
            constexpr double adjacency_tolerance = 0.1;
            const auto& a = cell_bounds[first];
            const auto& b = cell_bounds[second];
            return !(a[2] + adjacency_tolerance <= b[0] ||
                     b[2] + adjacency_tolerance <= a[0] ||
                     a[3] + adjacency_tolerance <= b[1] ||
                     b[3] + adjacency_tolerance <= a[1]);
          };
#endif
          std::vector<std::size_t> selected;
          for (const auto index : failing) {
            const bool neighboring_selected = std::any_of(
                selected.begin(), selected.end(), [&](const auto other) {
#ifdef SHADE_HAS_CGAL
                  return std::binary_search(topology[index].begin(),
                                            topology[index].end(), other) &&
                         cells_adjacent(cells[index], cells[other]);
#else
                  return bounds_may_touch(index, other) &&
                         cells_adjacent(cells[index], cells[other]);
#endif
                });
            if (!neighboring_selected) selected.push_back(index);
          }
          if (selected.empty() || selected.size() == sites.size()) break;
          std::vector<bool> removed(sites.size(), false);
          for (const auto index : selected) removed[index] = true;
#ifdef SHADE_HAS_CGAL
          std::vector<bool> affected(sites.size(), false);
          for (const auto index : selected)
            for (const auto neighbor : topology[index]) affected[neighbor] = true;
          std::vector<std::int8_t> retained_fitness;
          retained_fitness.reserve(sites.size() - selected.size());
#endif
          std::vector<Point> retained;
          retained.reserve(sites.size() - selected.size());
          for (std::size_t index = 0; index < sites.size(); ++index) {
            if (removed[index]) continue;
            retained.push_back(sites[index]);
#ifdef SHADE_HAS_CGAL
            retained_fitness.push_back(
                affected[index] ? -1 : fitness_cache[index]);
#endif
          }
#ifdef SHADE_HAS_CGAL
          diagram.remove(selected);
#endif
          sites = std::move(retained);
#ifdef SHADE_HAS_CGAL
          fitness_cache = std::move(retained_fitness);
          topology = diagram.topology();
          cells = diagram.cells(context, topology);
#else
          cells = voronoi_cells(sites, boundary, context);
#endif
        }
      }
      path_cells[path] = std::move(cells);
    };
#ifdef SHADE_HAS_CGAL
    std::atomic<std::size_t> next_path{0};
    const auto worker = [&] {
      for (;;) {
        const auto path = next_path.fetch_add(1, std::memory_order_relaxed);
        if (path >= source->path_count()) break;
        subdivide_path(path);
      }
    };
    const auto detected_threads =
        std::max(1U, std::thread::hardware_concurrency());
    const auto worker_count = std::min<std::size_t>(
        {source->path_count(), static_cast<std::size_t>(detected_threads), 8});
    std::vector<std::thread> workers;
    workers.reserve(worker_count > 0 ? worker_count - 1 : 0);
    for (std::size_t index = 1; index < worker_count; ++index)
      workers.emplace_back(worker);
    worker();
    for (auto& pending : workers) pending.join();
#else
    for (std::size_t path = 0; path < source->path_count(); ++path)
      subdivide_path(path);
#endif
    for (const auto& cells : path_cells) {
      for (const auto& cell : cells)
        if (!cell.empty()) result->add_polyline(cell, true, style);
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}},
            {}};
  }
  return {{{"geometry", source}}, {}};
}
