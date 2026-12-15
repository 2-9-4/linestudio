NodeResult execute_generator(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  auto geometry = std::make_shared<Geometry2D>();
  const auto style = basic_style(context);

  if (type == "generate/Line") {
    geometry->add_polyline({{numeric_input(context, "x1", 0.0), numeric_input(context, "y1", 100.0)},
                            {numeric_input(context, "x2", 300.0), numeric_input(context, "y2", 100.0)}},
                           false, style);
  } else if (type == "generate/Circle") {
    const double cx = numeric_input(context, "cx", 450.0);
    const double cy = numeric_input(context, "cy", 350.0);
    const double radius = std::max(0.0, numeric_input(context, "radius", 100.0));
    auto circle_style = style;
    circle_style.fill = color_input(context, "fill", "#000000");
    circle_style.has_fill = bool_input(context, "fill_enabled", true);
    circle_style.stroke_width = numeric_input(context, "stroke_width", 0.0);
    circle_style.has_stroke = bool_input(context, "stroke_enabled", true) && circle_style.stroke_width > 0.0;
    geometry->styles.push_back(circle_style);
    geometry->commands = {PathCommand::MoveTo, PathCommand::ArcTo,
                          PathCommand::ArcTo, PathCommand::Close};
    geometry->coordinates = {
        cx - radius, cy,
        radius, radius, 0.0, 0.0, 1.0, cx + radius, cy,
        radius, radius, 0.0, 0.0, 1.0, cx - radius, cy};
    geometry->path_command_offsets.push_back(4);
    geometry->path_coordinate_offsets.push_back(16);
    geometry->path_style_ids.push_back(0);
  } else if (type == "generate/SolidRectangle") {
    const double cx = numeric_input(context, "cx", 450.0);
    const double cy = numeric_input(context, "cy", 350.0);
    const double half_width = std::max(0.0, numeric_input(context, "width", 200.0)) * 0.5;
    const double half_height = std::max(0.0, numeric_input(context, "height", 200.0)) * 0.5;
    auto rectangle_style = style;
    rectangle_style.fill = color_input(context, "fill", "#000000");
    rectangle_style.has_fill = bool_input(context, "fill_enabled", true);
    rectangle_style.stroke_width = numeric_input(context, "stroke_width", 0.0);
    rectangle_style.has_stroke = bool_input(context, "stroke_enabled", true) && rectangle_style.stroke_width > 0.0;
    geometry->add_polyline({{cx - half_width, cy - half_height},
                            {cx + half_width, cy - half_height},
                            {cx + half_width, cy + half_height},
                            {cx - half_width, cy + half_height}}, true, rectangle_style);
  } else if (type == "generate/SquareGrid") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const int cols = std::max(1, integer_input(context, "cols", 12));
    const int rows = std::max(1, integer_input(context, "rows", 10));
    const double cell_width = width / cols, cell_height = height / rows;
    for (int row = 0; row < rows && !context.cancelled(); ++row) {
      for (int col = 0; col < cols && !context.cancelled(); ++col) {
        const double x = col * cell_width, y = row * cell_height;
        geometry->add_polyline({{x, y}, {x + cell_width, y},
                                {x + cell_width, y + cell_height},
                                {x, y + cell_height}}, true, style);
      }
    }
  } else if (type == "generate/LineGrid") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const int cols = std::max(1, integer_input(context, "cols", 12));
    const int rows = std::max(1, integer_input(context, "rows", 10));
    const double cell_width = width / cols, cell_height = height / rows;
    for (int row = 0; row <= rows && !context.cancelled(); ++row) {
      const double y = row * cell_height;
      geometry->add_polyline({{0.0, y}, {width, y}}, false, style);
    }
    for (int col = 0; col <= cols && !context.cancelled(); ++col) {
      const double x = col * cell_width;
      geometry->add_polyline({{x, 0.0}, {x, height}}, false, style);
    }
  } else if (type == "generate/HexGrid") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const double size = std::max(1.0, numeric_input(context, "size", 40.0));
    const double col_step = size * 1.5;
    const double row_step = std::sqrt(3.0) * size;
    const bool circle = text_input(context, "shape", "hexagon") == "circle";
    const int column_count = std::max(0, static_cast<int>(std::ceil(width / col_step)) + 2);
    const int row_count = std::max(0, static_cast<int>(std::ceil(height / row_step)) + 2);
    for (int column = -1; column < column_count && !context.cancelled(); ++column) {
      const double x = column * col_step;
      const double offset = (column % 2 != 0) ? row_step * 0.5 : 0.0;
      for (int row = -1; row < row_count && !context.cancelled(); ++row) {
        const double y = row * row_step + offset;
        std::vector<Point> points;
        const std::size_t segments = circle ? 24 : 6;
        const double radius = circle ? size * std::sqrt(3.0) * 0.5 : size;
        for (std::size_t i = 0; i < segments; ++i) {
          const double angle = static_cast<double>(i) / static_cast<double>(segments) *
                               2.0 * std::numbers::pi;
          points.push_back({x + std::cos(angle) * radius, y + std::sin(angle) * radius});
        }
        geometry->add_polyline(points, true, style);
      }
    }
  } else if (type == "generate/Spiral") {
    const double cx = numeric_input(context, "cx", 450.0);
    const double cy = numeric_input(context, "cy", 350.0);
    const int starts = std::max(1, integer_input(context, "starts", 1));
    const double turns = std::max(0.1, numeric_input(context, "turns", 5.0));
    const double r_start = numeric_input(context, "r_start", 0.0);
    const double r_end = numeric_input(context, "r_end", 300.0);
    const int resolution = std::max(2, integer_input(context, "resolution", 60));
    const double angular = std::max(0.01, numeric_input(context, "angular_res", 1.0));
    const int count = std::max(2, static_cast<int>(std::llround(turns * resolution)));
    for (int arm = 0; arm < starts && !context.cancelled(); ++arm) {
      std::vector<Point> points;
      points.reserve(static_cast<std::size_t>(count + 1));
      for (int i = 0; i <= count && !context.cancelled(); ++i) {
        const double t = static_cast<double>(i) / count;
        const double biased = std::pow(t, angular);
        const double angle = arm * 2.0 * std::numbers::pi / starts +
                             turns * 2.0 * std::numbers::pi * biased;
        const double radius = r_start + (r_end - r_start) * biased;
        points.push_back({cx + std::cos(angle) * radius, cy + std::sin(angle) * radius});
      }
      geometry->add_polyline(points, false, style);
    }
  } else if (type == "generate/Spirograph") {
    const double cx = numeric_input(context, "cx", 450.0);
    const double cy = numeric_input(context, "cy", 350.0);
    double fixed_radius = std::max(0.1, std::abs(numeric_input(context, "fixed_radius", 180.0)));
    double rolling_radius = std::max(0.1, std::abs(numeric_input(context, "rolling_radius", 60.0)));
    const double pen_offset = std::max(0.0, numeric_input(context, "pen_offset", 120.0));
    const bool epitrochoid = text_input(context, "curve", "hypotrochoid") == "epitrochoid";
    double turns = std::clamp(numeric_input(context, "turns", 3.0), 0.1, 200.0);
    const bool snap_to_full_pattern = bool_input(context, "snap_to_full_pattern", false);
    if (snap_to_full_pattern) {
      const int first_turn = std::clamp(static_cast<int>(std::ceil(turns)), 1, 100);
      const double original_ratio = fixed_radius / rolling_radius;
      turns = first_turn;

      // Prefer the fewest whole turns that already close the curve. For
      // arbitrary nodal inputs, rationalize the radii with the least relative
      // radius change, balancing that against adding more turns.
      bool closed_without_radius_change = false;
      for (int candidate_turn = first_turn; candidate_turn <= 100; ++candidate_turn) {
        const double rolling_cycles = original_ratio * candidate_turn;
        const double nearest_cycles = std::round(rolling_cycles);
        const double tolerance = 1e-10 * std::max(1.0, std::abs(rolling_cycles));
        if (nearest_cycles >= 1.0 && std::abs(rolling_cycles - nearest_cycles) <= tolerance) {
          turns = candidate_turn;
          closed_without_radius_change = true;
          break;
        }
      }

      if (!closed_without_radius_change) {
        double best_score = std::numeric_limits<double>::infinity();
        double snapped_fixed_radius = fixed_radius;
        double snapped_rolling_radius = rolling_radius;
        for (int candidate_turn = first_turn; candidate_turn <= 100; ++candidate_turn) {
          const double cycles = original_ratio * candidate_turn;
          const std::array<double, 2> cycle_candidates{
              std::max(1.0, std::floor(cycles)),
              std::max(1.0, std::ceil(cycles))};
          for (const double target_cycles : cycle_candidates) {
            const double turn_cost = static_cast<double>(candidate_turn - first_turn) / 100.0;
            const double exact_fixed = rolling_radius * target_cycles / candidate_turn;
            const double fixed_change = std::abs(exact_fixed - fixed_radius) / fixed_radius;
            if (std::isfinite(exact_fixed) && exact_fixed > 0.0 &&
                fixed_change + turn_cost < best_score) {
              best_score = fixed_change + turn_cost;
              snapped_fixed_radius = exact_fixed;
              snapped_rolling_radius = rolling_radius;
              turns = candidate_turn;
            }
            const double target_rolling = fixed_radius * candidate_turn / target_cycles;
            const double rolling_change = std::abs(target_rolling - rolling_radius) / rolling_radius;
            if (std::isfinite(target_rolling) && target_rolling > 0.0 &&
                rolling_change + turn_cost < best_score) {
              best_score = rolling_change + turn_cost;
              snapped_fixed_radius = fixed_radius;
              snapped_rolling_radius = target_rolling;
              turns = candidate_turn;
            }
          }
        }
        fixed_radius = snapped_fixed_radius;
        rolling_radius = snapped_rolling_radius;
      }
    }
    const int samples_per_turn = std::clamp(integer_input(context, "samples_per_turn", 240), 8, 2000);
    const double phase = numeric_input(context, "phase_degrees", 0.0) * std::numbers::pi / 180.0;
    const double rotation = numeric_input(context, "rotation", 0.0) * std::numbers::pi / 180.0;
    const double scale_x = numeric_input(context, "scale_x", 1.0);
    const double scale_y = numeric_input(context, "scale_y", 1.0);
    const bool close_path = bool_input(context, "close_path", false);
    const double orbit_radius = epitrochoid ? fixed_radius + rolling_radius
                                            : fixed_radius - rolling_radius;
    const double rolling_frequency = orbit_radius / rolling_radius;
    const int count = std::max(2, static_cast<int>(std::llround(turns * samples_per_turn)));
    const double cosine = std::cos(rotation);
    const double sine = std::sin(rotation);
    std::vector<Point> points;
    points.reserve(static_cast<std::size_t>(count + 1));
    for (int i = 0; i <= count && !context.cancelled(); ++i) {
      const double angle = phase + 2.0 * std::numbers::pi * turns * i / count;
      const double rolling_angle = rolling_frequency * angle;
      const double x = epitrochoid
                           ? orbit_radius * std::cos(angle) - pen_offset * std::cos(rolling_angle)
                           : orbit_radius * std::cos(angle) + pen_offset * std::cos(rolling_angle);
      const double y = orbit_radius * std::sin(angle) - pen_offset * std::sin(rolling_angle);
      const double transformed_x = x * scale_x;
      const double transformed_y = y * scale_y;
      points.push_back({cx + transformed_x * cosine - transformed_y * sine,
                        cy + transformed_x * sine + transformed_y * cosine});
    }
    if (snap_to_full_pattern && points.size() >= 2) points.back() = points.front();
    if (points.size() >= 2) geometry->add_polyline(points, close_path, style);
  } else if (type == "generate/MeanderingFill") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const double spacing = std::max(0.1, numeric_input(context, "spacing", 12.0));
    const double margin = std::max(0.0, numeric_input(context, "margin", 20.0));
    std::vector<Point> points;
    bool right = true;
    for (double y = margin; y <= height - margin && !context.cancelled(); y += spacing) {
      points.push_back({right ? margin : width - margin, y});
      points.push_back({right ? width - margin : margin, y});
      right = !right;
    }
    geometry->add_polyline(points, false, style);
  } else if (type == "generate/HalftoneDither") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const double spacing = std::max(1.0, numeric_input(context, "spacing", 12.0));
    const double max_radius = std::max(0.0, numeric_input(context, "max_radius", 5.0));
    const auto field = field_input(context);
    auto dot_style = style;
    dot_style.has_fill = bool_input(context, "fill", true);
    dot_style.fill = color_input(context, "color", "#000000");
    dot_style.has_stroke = false;
    const bool crop_overlaps = bool_input(context, "crop_overlaps", false);
    for (double y = spacing * 0.5; y < height && !context.cancelled(); y += spacing) {
      for (double x = spacing * 0.5; x < width && !context.cancelled(); x += spacing) {
        const double radius = max_radius * (field ? clamp01(field->sample(x, y)) : 0.5);
        if (radius <= 0.01) continue;
        std::vector<Point> points;
        for (int i = 0; i < 32; ++i) {
          const double angle = static_cast<double>(i) / 32.0 * 2.0 * std::numbers::pi;
          points.push_back({x + std::cos(angle) * radius, y + std::sin(angle) * radius});
        }
        if (crop_overlaps) {
          // Clip the dot to its grid cell so oversized neighboring dots cannot overlap.
          const double left = x - spacing * 0.5;
          const double right = x + spacing * 0.5;
          const double top = y - spacing * 0.5;
          const double bottom = y + spacing * 0.5;
          const auto clip = [&](auto inside, auto intersect) {
            std::vector<Point> clipped;
            if (points.empty()) return clipped;
            Point previous = points.back();
            bool previous_inside = inside(previous);
            for (const Point& current : points) {
              const bool current_inside = inside(current);
              if (current_inside != previous_inside) clipped.push_back(intersect(previous, current));
              if (current_inside) clipped.push_back(current);
              previous = current;
              previous_inside = current_inside;
            }
            return clipped;
          };
          points = clip([&](const Point& p) { return p[0] >= left; }, [&](const Point& a, const Point& b) {
            const double t = (left - a[0]) / (b[0] - a[0]);
            return Point{left, a[1] + t * (b[1] - a[1])};
          });
          points = clip([&](const Point& p) { return p[0] <= right; }, [&](const Point& a, const Point& b) {
            const double t = (right - a[0]) / (b[0] - a[0]);
            return Point{right, a[1] + t * (b[1] - a[1])};
          });
          points = clip([&](const Point& p) { return p[1] >= top; }, [&](const Point& a, const Point& b) {
            const double t = (top - a[1]) / (b[1] - a[1]);
            return Point{a[0] + t * (b[0] - a[0]), top};
          });
          points = clip([&](const Point& p) { return p[1] <= bottom; }, [&](const Point& a, const Point& b) {
            const double t = (bottom - a[1]) / (b[1] - a[1]);
            return Point{a[0] + t * (b[0] - a[0]), bottom};
          });
          if (points.size() < 3) continue;
        }
        geometry->add_polyline(points, true, dot_style);
      }
    }
  } else if (type == "generate/TriSubdiv") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const double size = std::max(5.0, numeric_input(context, "base_size", 100.0));
    const int levels = std::clamp(integer_input(context, "max_level", 2), 0, 8);
    const double cx = numeric_input(context, "cx", 450.0);
    const double cy = numeric_input(context, "cy", 350.0);
    const bool hexagons = text_input(context, "pattern", "triangle") == "hexagon";
    const auto field = field_input(context);
    const double triangle_height = size * std::sqrt(3.0) * 0.5;
    std::function<void(Point, Point, Point, int)> subdivide;
    subdivide = [&](Point a, Point b, Point c, int level) {
      if (context.cancelled()) return;
      const double center_x = (a[0] + b[0] + c[0]) / 3.0;
      const double center_y = (a[1] + b[1] + c[1]) / 3.0;
      const double tone = field ? clamp01(field->sample(center_x, center_y)) : 0.5;
      const int target_level = static_cast<int>(std::llround(tone * levels));
      if (level >= target_level) {
        geometry->add_polyline({a, b, c}, true, style);
        return;
      }
      Point ab{(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5};
      Point bc{(b[0] + c[0]) * 0.5, (b[1] + c[1]) * 0.5};
      Point ca{(c[0] + a[0]) * 0.5, (c[1] + a[1]) * 0.5};
      subdivide(a, ab, ca, level + 1);
      subdivide(ab, b, bc, level + 1);
      subdivide(ca, bc, c, level + 1);
      subdivide(ab, bc, ca, level + 1);
    };

    if (!hexagons) {
      const int row_count = std::max(0, static_cast<int>(std::ceil(height / triangle_height)) + 1);
      const int column_count = std::max(0, static_cast<int>(std::ceil(width / size)) + 1);
      for (int row = 0; row < row_count && !context.cancelled(); ++row) {
        const double y = cy + row * triangle_height;
        for (int column = 0; column < column_count && !context.cancelled(); ++column) {
          const double x = cx + column * size;
          subdivide({x, y + triangle_height}, {x + size, y + triangle_height},
                    {x + size * 0.5, y}, 0);
          subdivide({x + size * 0.5, y}, {x + size * 1.5, y},
                    {x + size, y + triangle_height}, 0);
        }
      }
    } else {
      const double row_step = size * std::sqrt(3.0);
      const double column_step = size * 1.5;
      const int column_count = std::max(0, static_cast<int>(std::ceil(width / column_step)) + 2);
      const int row_count = std::max(0, static_cast<int>(std::ceil(height / row_step)) + 2);
      for (int column = -1; column < column_count && !context.cancelled(); ++column) {
        const double center_x = cx + column * column_step;
        const double offset = (column % 2 != 0) ? row_step * 0.5 : 0.0;
        for (int row = -1; row < row_count && !context.cancelled(); ++row) {
          const Point center{center_x, cy + row * row_step + offset};
          std::array<Point, 6> vertices{};
          for (int vertex = 0; vertex < 6; ++vertex) {
            const double angle = vertex * std::numbers::pi / 3.0;
            vertices[vertex] = {center[0] + size * std::cos(angle),
                                center[1] + size * std::sin(angle)};
          }
          for (int triangle = 0; triangle < 6 && !context.cancelled(); ++triangle)
            subdivide(center, vertices[triangle], vertices[(triangle + 1) % 6], 0);
        }
      }
    }
  } else if (type == "generate/VoronoiFracture") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const double margin = std::max(0.0, numeric_input(context, "margin", 20.0));
    const int count = std::clamp(integer_input(context, "cells", 100), 1, 2000);
    const double minimum = std::max(0.01, numeric_input(context, "min_dist", 20.0));
    const double maximum = std::max(minimum, numeric_input(context, "max_dist", 80.0));
    const auto field = field_input(context);
    std::mt19937 random(static_cast<std::uint32_t>(integer_input(context, "seed", 42)));
    std::uniform_real_distribution<double> x_distribution(margin, std::max(margin, width - margin));
    std::uniform_real_distribution<double> y_distribution(margin, std::max(margin, height - margin));
    std::vector<Point> sites;
    std::vector<double> site_spacing;
    sites.reserve(static_cast<std::size_t>(count));
    site_spacing.reserve(static_cast<std::size_t>(count));
    const int max_attempts = count <= std::numeric_limits<int>::max() / 200 ? count * 200
                                                                            : std::numeric_limits<int>::max();
    for (int attempt = 0; attempt < max_attempts && static_cast<int>(sites.size()) < count &&
                          !context.cancelled(); ++attempt) {
      const Point candidate{x_distribution(random), y_distribution(random)};
      const double tone = field ? clamp01(field->sample(candidate[0], candidate[1])) : 0.5;
      const double local_spacing = minimum + (maximum - minimum) * tone;
      bool accepted = true;
      for (std::size_t index = 0; index < sites.size(); ++index) {
        const double required = 0.5 * (local_spacing + site_spacing[index]);
        const double dx = candidate[0] - sites[index][0];
        const double dy = candidate[1] - sites[index][1];
        if (dx * dx + dy * dy < required * required) {
          accepted = false;
          break;
        }
      }
      if (accepted) {
        sites.push_back(candidate);
        site_spacing.push_back(local_spacing);
      }
    }
    for (std::size_t i = 0; i < sites.size() && !context.cancelled(); ++i) {
      std::vector<Point> cell{{margin, margin}, {width - margin, margin},
                              {width - margin, height - margin}, {margin, height - margin}};
      for (std::size_t j = 0; j < sites.size() && !cell.empty() && !context.cancelled(); ++j) {
        if (i == j) continue;
        const double nx = sites[j][0] - sites[i][0];
        const double ny = sites[j][1] - sites[i][1];
        const double constant = (sites[j][0] * sites[j][0] + sites[j][1] * sites[j][1] -
                                 sites[i][0] * sites[i][0] - sites[i][1] * sites[i][1]) * 0.5;
        cell = clip_halfplane(cell, nx, ny, constant);
      }
      if (cell.size() >= 3) geometry->add_polyline(cell, true, style);
    }
  } else if (type == "generate/CirclePacking") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const double margin = std::max(0.0, numeric_input(context, "margin", 30.0));
    const int attempts = std::clamp(integer_input(context, "attempts", 2000), 1, 1000000);
    const double minimum = std::max(0.1, numeric_input(context, "min_radius", 2.0));
    const double maximum = std::max(minimum, numeric_input(context, "max_radius", 30.0));
    std::mt19937 random(static_cast<std::uint32_t>(integer_input(context, "seed", 42)));
    std::uniform_real_distribution<double> xd(margin, std::max(margin, width - margin));
    std::uniform_real_distribution<double> yd(margin, std::max(margin, height - margin));
    const auto field = field_input(context);
    struct Circle { double x; double y; double r; };
    std::vector<Circle> circles;
    for (int attempt = 0; attempt < attempts && !context.cancelled(); ++attempt) {
      Circle best{};
      double best_score = -1.0;
      for (int focus = 0; focus < 4; ++focus) {
        Circle candidate{xd(random), yd(random), 0.0};
        const double tone = field ? clamp01(field->sample(candidate.x, candidate.y))
                                  : clamp01((candidate.y - margin) /
                                            std::max(kEpsilon, height - margin * 2.0));
        const double local_maximum = maximum - (maximum - minimum) * tone;
        double clearance = std::min({candidate.x - margin, width - margin - candidate.x,
                                     candidate.y - margin, height - margin - candidate.y});
        for (const auto& circle : circles) {
          clearance = std::min(clearance,
              std::hypot(candidate.x - circle.x, candidate.y - circle.y) - circle.r);
          if (clearance < minimum) break;
        }
        candidate.r = std::min(local_maximum, clearance);
        const double score = local_maximum > kEpsilon ? candidate.r / local_maximum : 0.0;
        if (score > best_score) {
          best = candidate;
          best_score = score;
        }
        if (best_score >= 0.98) break;
      }
      if (best.r < minimum) continue;
      circles.push_back(best);
      std::vector<Point> points;
      for (int i = 0; i < 24; ++i) {
        const double angle = static_cast<double>(i) / 24.0 * 2.0 * std::numbers::pi;
        points.push_back({best.x + std::cos(angle) * best.r,
                          best.y + std::sin(angle) * best.r});
      }
      geometry->add_polyline(points, true, style);
    }
  }
  return {{{"geometry", std::const_pointer_cast<const Geometry2D>(geometry)}}, {}};
}
