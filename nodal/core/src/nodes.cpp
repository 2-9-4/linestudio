#include "shade/nodes.hpp"

#include "shade/svg.hpp"

#ifdef SHADE_HAS_CLIPPER2
#include <clipper2/clipper.h>
#endif
#ifdef SHADE_HAS_EARCUT
#include <mapbox/earcut.hpp>
#endif
#ifdef SHADE_HAS_MANIFOLD
#include <manifold/manifold.h>
#include <manifold/mesh.h>
#endif

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <numbers>
#include <numeric>
#include <optional>
#include <random>
#include <string_view>

namespace shade {
namespace {

constexpr double kEpsilon = 1e-9;
using Point = std::array<double, 2>;

#ifdef SHADE_HAS_CLIPPER2
Clipper2Lib::PathD to_clipper_path(const std::vector<Point>& points) {
  Clipper2Lib::PathD path;
  path.reserve(points.size());
  for (const auto& point : points) path.push_back({point[0], point[1]});
  return path;
}

std::vector<Point> from_clipper_path(const Clipper2Lib::PathD& path) {
  std::vector<Point> points;
  points.reserve(path.size());
  for (const auto& point : path) points.push_back({point.x, point.y});
  return points;
}

Clipper2Lib::PathsD to_clipper_paths(const Geometry2D& geometry) {
  Clipper2Lib::PathsD paths;
  paths.reserve(geometry.path_count());
  for (std::size_t index = 0; index < geometry.path_count(); ++index) {
    const auto points = geometry.path_points(index);
    if (points.size() >= 3) paths.push_back(to_clipper_path(points));
  }
  return paths;
}
#endif

Diagnostic node_error(const GraphNode& node, std::string code,
                      std::string message,
                      Diagnostic::Severity severity = Diagnostic::Severity::Error) {
  return {severity, std::move(code), std::move(message), node.id, std::nullopt};
}

template <typename T>
const T* input(const NodeExecutionContext& context, const std::string& key) {
  const auto found = context.inputs.find(key);
  return found == context.inputs.end() ? nullptr : std::get_if<T>(&found->second);
}

double numeric_input(const NodeExecutionContext& context, const std::string& key,
                     double fallback) {
  const auto found = context.inputs.find(key);
  if (found != context.inputs.end()) {
    if (const auto* value = std::get_if<double>(&found->second)) return *value;
    if (const auto* value = std::get_if<std::int32_t>(&found->second)) return *value;
  }
  return number_parameter(context.node, key, fallback);
}

std::int32_t integer_input(const NodeExecutionContext& context,
                           const std::string& key, std::int32_t fallback) {
  const auto found = context.inputs.find(key);
  if (found != context.inputs.end()) {
    if (const auto* value = std::get_if<std::int32_t>(&found->second)) return *value;
    if (const auto* value = std::get_if<double>(&found->second))
      return static_cast<std::int32_t>(std::llround(*value));
  }
  return integer_parameter(context.node, key, fallback);
}

bool bool_input(const NodeExecutionContext& context, const std::string& key,
                bool fallback) {
  if (const auto* value = input<bool>(context, key)) return *value;
  return boolean_parameter(context.node, key, fallback);
}

std::string text_input(const NodeExecutionContext& context, const std::string& key,
                       std::string fallback) {
  if (const auto* value = input<std::string>(context, key)) return *value;
  return string_parameter(context.node, key, std::move(fallback));
}

ColorRGBA color_input(const NodeExecutionContext& context, const std::string& key,
                      const std::string& fallback) {
  if (const auto* value = input<ColorRGBA>(context, key)) return *value;
  return ColorRGBA::parse(string_parameter(context.node, key, fallback));
}

GeometryPtr geometry_input(const NodeExecutionContext& context,
                           const std::string& key = "geometry") {
  if (const auto* value = input<GeometryPtr>(context, key)) return *value;
  return {};
}

FieldPtr field_input(const NodeExecutionContext& context,
                     const std::string& key = "gradient") {
  if (const auto* value = input<FieldPtr>(context, key)) return *value;
  return {};
}

PathStyle basic_style(const NodeExecutionContext& context) {
  PathStyle style;
  style.stroke = color_input(context, "stroke", "#000000");
  style.stroke_width = numeric_input(context, "stroke_width", 1.0);
  return style;
}

double clamp01(double value) { return std::clamp(value, 0.0, 1.0); }

double polygon_area(const std::vector<Point>& points) {
  if (points.size() < 3) return 0.0;
  double sum = 0.0;
  for (std::size_t i = 0; i < points.size(); ++i) {
    const auto& a = points[i];
    const auto& b = points[(i + 1) % points.size()];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * sum;
}

double polygon_perimeter(const std::vector<Point>& points, bool closed) {
  if (points.size() < 2) return 0.0;
  double result = 0.0;
  for (std::size_t i = 1; i < points.size(); ++i)
    result += std::hypot(points[i][0] - points[i - 1][0],
                         points[i][1] - points[i - 1][1]);
  if (closed)
    result += std::hypot(points.front()[0] - points.back()[0],
                         points.front()[1] - points.back()[1]);
  return result;
}

Point centroid(const std::vector<Point>& points) {
  Point result{};
  if (points.empty()) return result;
  for (const auto& point : points) {
    result[0] += point[0];
    result[1] += point[1];
  }
  result[0] /= static_cast<double>(points.size());
  result[1] /= static_cast<double>(points.size());
  return result;
}

bool point_in_polygon(const Point& point, const std::vector<Point>& polygon) {
  bool inside = false;
  if (polygon.size() < 3) return false;
  for (std::size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
    const auto& a = polygon[i];
    const auto& b = polygon[j];
    if ((a[1] > point[1]) != (b[1] > point[1]) &&
        point[0] < (b[0] - a[0]) * (point[1] - a[1]) /
                           ((b[1] - a[1]) + kEpsilon) +
                       a[0])
      inside = !inside;
  }
  return inside;
}

std::vector<Point> clip_halfplane(const std::vector<Point>& polygon, double nx,
                                  double ny, double constant);

bool fitness_passes(const FitnessPredicate& predicate,
                    const std::vector<Point>& polygon) {
  if (polygon.size() < 3) return false;
  if (predicate.kind == FitnessKind::All) {
    return std::all_of(predicate.children.begin(), predicate.children.end(),
                       [&](const auto& child) {
                         return !child || fitness_passes(*child, polygon);
                       });
  }
  if (predicate.kind == FitnessKind::MinArea)
    return std::abs(polygon_area(polygon)) >= predicate.args[0];

  double min_x = std::numeric_limits<double>::max();
  double min_y = min_x;
  double max_x = -min_x;
  double max_y = -min_x;
  for (const auto& point : polygon) {
    min_x = std::min(min_x, point[0]);
    min_y = std::min(min_y, point[1]);
    max_x = std::max(max_x, point[0]);
    max_y = std::max(max_y, point[1]);
  }
  const double width = max_x - min_x;
  const double height = max_y - min_y;
  if (predicate.kind == FitnessKind::MinAspect) {
    const double longest = std::max(width, height);
    return longest <= kEpsilon || std::min(width, height) / longest >= predicate.args[0];
  }
  return std::min(width, height) >= predicate.args[0];
}

std::vector<std::vector<Point>> voronoi_cells(
    const std::vector<Point>& sites, const std::vector<Point>& boundary,
    const NodeExecutionContext& context) {
  std::vector<std::vector<Point>> cells;
  cells.resize(sites.size());
  for (std::size_t i = 0; i < sites.size() && !context.cancelled(); ++i) {
    auto cell = boundary;
    for (std::size_t j = 0; j < sites.size() && cell.size() >= 3; ++j) {
      if (i == j) continue;
      // Points closer to site i than site j lie on the <= side of this
      // perpendicular bisector.
      const double nx = sites[j][0] - sites[i][0];
      const double ny = sites[j][1] - sites[i][1];
      const double constant = (sites[j][0] * sites[j][0] + sites[j][1] * sites[j][1] -
                               sites[i][0] * sites[i][0] - sites[i][1] * sites[i][1]) * 0.5;
      cell = clip_halfplane(cell, nx, ny, constant);
    }
    if (cell.size() >= 3) cells[i] = std::move(cell);
  }
  return cells;
}

bool cells_adjacent(const std::vector<Point>& a, const std::vector<Point>& b) {
  constexpr double tolerance = 0.1;
  for (std::size_t i = 0; i < a.size(); ++i) {
    const auto& a1 = a[i];
    const auto& a2 = a[(i + 1) % a.size()];
    for (std::size_t j = 0; j < b.size(); ++j) {
      const auto& b1 = b[j];
      const auto& b2 = b[(j + 1) % b.size()];
      const auto close = [](const Point& x, const Point& y) {
        return std::abs(x[0] - y[0]) < tolerance &&
               std::abs(x[1] - y[1]) < tolerance;
      };
      if ((close(a1, b1) && close(a2, b2)) ||
          (close(a1, b2) && close(a2, b1)))
        return true;
    }
  }
  return false;
}

std::vector<Point> clip_halfplane(const std::vector<Point>& polygon, double nx,
                                  double ny, double constant) {
  if (polygon.empty()) return {};
  std::vector<Point> result;
  auto previous = polygon.back();
  auto previous_value = previous[0] * nx + previous[1] * ny - constant;
  bool previous_inside = previous_value <= kEpsilon;
  for (const auto& current : polygon) {
    const auto current_value = current[0] * nx + current[1] * ny - constant;
    const bool current_inside = current_value <= kEpsilon;
    if (current_inside != previous_inside) {
      const double dx = current[0] - previous[0];
      const double dy = current[1] - previous[1];
      const double denominator = dx * nx + dy * ny;
      if (std::abs(denominator) > kEpsilon) {
        const double t = (constant - previous[0] * nx - previous[1] * ny) /
                         denominator;
        result.push_back({previous[0] + dx * t, previous[1] + dy * t});
      }
    }
    if (current_inside) result.push_back(current);
    previous = current;
    previous_inside = current_inside;
  }
  return result;
}

std::vector<Point> clip_rectangle(std::vector<Point> points, double left,
                                  double top, double right, double bottom) {
  points = clip_halfplane(points, -1.0, 0.0, -left);
  points = clip_halfplane(points, 1.0, 0.0, right);
  points = clip_halfplane(points, 0.0, -1.0, -top);
  return clip_halfplane(points, 0.0, 1.0, bottom);
}

std::shared_ptr<Geometry2D> map_geometry(
    const Geometry2D& source,
    const std::function<Point(const Point&, std::size_t)>& transform) {
  auto result = std::make_shared<Geometry2D>();
  for (std::size_t path = 0; path < source.path_count(); ++path) {
    auto points = source.path_points(path);
    for (auto& point : points) point = transform(point, path);
    result->add_polyline(points, source.path_closed(path), source.path_style(path));
  }
  return result;
}

std::shared_ptr<Geometry2D> restyle_geometry(
    const Geometry2D& source,
    const std::function<PathStyle(const PathStyle&, std::size_t,
                                  const std::vector<Point>&)>& restyle) {
  auto result = std::make_shared<Geometry2D>();
  for (std::size_t path = 0; path < source.path_count(); ++path) {
    auto points = source.path_points(path);
    result->add_polyline(points, source.path_closed(path),
                         restyle(source.path_style(path), path, points));
  }
  return result;
}

ColorRGBA mix_color(ColorRGBA a, ColorRGBA b, double amount) {
  amount = clamp01(amount);
  const auto mix = [&](std::uint8_t x, std::uint8_t y) {
    return static_cast<std::uint8_t>(std::clamp(
        std::lround(static_cast<double>(x) * (1.0 - amount) +
                    static_cast<double>(y) * amount),
        0L, 255L));
  };
  return {mix(a.r, b.r), mix(a.g, b.g), mix(a.b, b.b), mix(a.a, b.a)};
}

std::int32_t append_field(ScalarField2D& target, const ScalarField2D& source) {
  const auto offset = static_cast<std::int32_t>(target.instructions.size());
  for (auto instruction : source.instructions) {
    if (instruction.lhs >= 0) instruction.lhs += offset;
    if (instruction.rhs >= 0) instruction.rhs += offset;
    target.instructions.push_back(instruction);
  }
  return source.root < 0 ? -1 : source.root + offset;
}

FieldPtr unary_field(const ScalarField2D& source, FieldOpcode opcode,
                     std::array<double, 8> args = {}) {
  auto result = std::make_shared<ScalarField2D>();
  const auto root = append_field(*result, source);
  result->instructions.push_back({opcode, args, root, -1});
  result->root = static_cast<std::int32_t>(result->instructions.size() - 1);
  return result;
}

FieldPtr binary_field(const ScalarField2D& a, const ScalarField2D& b,
                      FieldOpcode opcode) {
  auto result = std::make_shared<ScalarField2D>();
  const auto lhs = append_field(*result, a);
  const auto rhs = append_field(*result, b);
  result->instructions.push_back({opcode, {}, lhs, rhs});
  result->root = static_cast<std::int32_t>(result->instructions.size() - 1);
  return result;
}

FieldOpcode math_opcode(const std::string& operation) {
  if (operation == "add") return FieldOpcode::Add;
  if (operation == "subtract") return FieldOpcode::Subtract;
  if (operation == "divide") return FieldOpcode::Divide;
  if (operation == "min") return FieldOpcode::Min;
  if (operation == "max") return FieldOpcode::Max;
  return FieldOpcode::Multiply;
}

std::uint32_t seeded_hash(std::uint32_t value) {
  value += 0x9e3779b9U;
  value = (value ^ (value >> 16U)) * 0x85ebca6bU;
  value = (value ^ (value >> 13U)) * 0xc2b2ae35U;
  return value ^ (value >> 16U);
}

NodeResult execute_generator(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  auto geometry = std::make_shared<Geometry2D>();
  const auto style = basic_style(context);

  if (type == "generate/Line") {
    geometry->add_polyline({{numeric_input(context, "x1", 0.0), numeric_input(context, "y1", 100.0)},
                            {numeric_input(context, "x2", 300.0), numeric_input(context, "y2", 100.0)}},
                           false, style);
  } else if (type == "generate/SquareGrid") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const int cols = std::max(1, integer_input(context, "cols", 12));
    const int rows = std::max(1, integer_input(context, "rows", 10));
    const double cell_width = width / cols, cell_height = height / rows;
    for (int row = 0; row < rows && !context.cancelled(); ++row) {
      for (int col = 0; col < cols; ++col) {
        const double x = col * cell_width, y = row * cell_height;
        geometry->add_polyline({{x, y}, {x + cell_width, y},
                                {x + cell_width, y + cell_height},
                                {x, y + cell_height}}, true, style);
      }
    }
  } else if (type == "generate/HexGrid") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const double size = std::max(1.0, numeric_input(context, "size", 40.0));
    const double col_step = size * 1.5;
    const double row_step = std::sqrt(3.0) * size;
    const bool circle = text_input(context, "shape", "hexagon") == "circle";
    for (double x = -size; x <= width + size && !context.cancelled(); x += col_step) {
      const auto column = static_cast<long>(std::llround((x + size) / col_step));
      const double offset = (column & 1L) ? row_step * 0.5 : 0.0;
      for (double y = -row_step + offset; y <= height + row_step; y += row_step) {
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
    for (int arm = 0; arm < starts; ++arm) {
      std::vector<Point> points;
      points.reserve(static_cast<std::size_t>(count + 1));
      for (int i = 0; i <= count; ++i) {
        const double t = static_cast<double>(i) / count;
        const double biased = std::pow(t, angular);
        const double angle = arm * 2.0 * std::numbers::pi / starts +
                             turns * 2.0 * std::numbers::pi * biased;
        const double radius = r_start + (r_end - r_start) * biased;
        points.push_back({cx + std::cos(angle) * radius, cy + std::sin(angle) * radius});
      }
      geometry->add_polyline(points, false, style);
    }
  } else if (type == "generate/MeanderingFill") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const double spacing = std::max(0.1, numeric_input(context, "spacing", 12.0));
    const double margin = std::max(0.0, numeric_input(context, "margin", 20.0));
    std::vector<Point> points;
    bool right = true;
    for (double y = margin; y <= height - margin; y += spacing) {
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
    dot_style.has_fill = true;
    dot_style.fill = color_input(context, "color", "#000000");
    dot_style.has_stroke = false;
    for (double y = spacing * 0.5; y < height && !context.cancelled(); y += spacing) {
      for (double x = spacing * 0.5; x < width; x += spacing) {
        const double radius = max_radius * (field ? clamp01(field->sample(x, y)) : 0.5);
        if (radius <= 0.01) continue;
        std::vector<Point> points;
        for (int i = 0; i < 16; ++i) {
          const double angle = static_cast<double>(i) / 16.0 * 2.0 * std::numbers::pi;
          points.push_back({x + std::cos(angle) * radius, y + std::sin(angle) * radius});
        }
        geometry->add_polyline(points, true, dot_style);
      }
    }
  } else if (type == "generate/TriSubdiv") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const double size = std::max(2.0, numeric_input(context, "base_size", 100.0));
    const int levels = std::clamp(integer_input(context, "max_level", 2), 0, 8);
    const double triangle_height = size * std::sqrt(3.0) * 0.5;
    std::function<void(Point, Point, Point, int)> subdivide;
    subdivide = [&](Point a, Point b, Point c, int level) {
      if (context.cancelled()) return;
      if (level >= levels) {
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
    for (double y = 0; y < height; y += triangle_height) {
      for (double x = 0; x < width; x += size) {
        subdivide({x, y + triangle_height}, {x + size * 0.5, y},
                  {x + size, y + triangle_height}, 0);
      }
    }
  } else if (type == "generate/VoronoiFracture") {
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const double margin = std::max(0.0, numeric_input(context, "margin", 20.0));
    const int count = std::clamp(integer_input(context, "cells", 100), 1, 2000);
    std::mt19937 random(static_cast<std::uint32_t>(integer_input(context, "seed", 42)));
    std::uniform_real_distribution<double> x_distribution(margin, std::max(margin, width - margin));
    std::uniform_real_distribution<double> y_distribution(margin, std::max(margin, height - margin));
    std::vector<Point> sites;
    for (int i = 0; i < count; ++i) sites.push_back({x_distribution(random), y_distribution(random)});
    for (int i = 0; i < count && !context.cancelled(); ++i) {
      std::vector<Point> cell{{margin, margin}, {width - margin, margin},
                              {width - margin, height - margin}, {margin, height - margin}};
      for (int j = 0; j < count && !cell.empty(); ++j) {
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
    std::uniform_real_distribution<double> rd(minimum, maximum);
    struct Circle { double x; double y; double r; };
    std::vector<Circle> circles;
    for (int attempt = 0; attempt < attempts && !context.cancelled(); ++attempt) {
      Circle candidate{xd(random), yd(random), rd(random)};
      candidate.r = std::min({candidate.r, candidate.x - margin, width - margin - candidate.x,
                              candidate.y - margin, height - margin - candidate.y});
      if (candidate.r < minimum) continue;
      bool fits = true;
      for (const auto& circle : circles) {
        if (std::hypot(candidate.x - circle.x, candidate.y - circle.y) < candidate.r + circle.r) {
          fits = false;
          break;
        }
      }
      if (!fits) continue;
      circles.push_back(candidate);
      std::vector<Point> points;
      for (int i = 0; i < 24; ++i) {
        const double angle = static_cast<double>(i) / 24.0 * 2.0 * std::numbers::pi;
        points.push_back({candidate.x + std::cos(angle) * candidate.r,
                          candidate.y + std::sin(angle) * candidate.r});
      }
      geometry->add_polyline(points, true, style);
    }
  }
  return {{{"geometry", std::const_pointer_cast<const Geometry2D>(geometry)}}, {}};
}

NodeResult execute_field_node(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  if (type == "gradient/Linear") {
    auto field = std::make_shared<ScalarField2D>();
    field->instructions.push_back({FieldOpcode::LinearY,
                                   {numeric_input(context, "top", 0.0),
                                    numeric_input(context, "bottom", 700.0)}, -1, -1});
    field->root = 0;
    return {{{"field", std::const_pointer_cast<const ScalarField2D>(field)}}, {}};
  }
  if (type == "gradient/Radial") {
    auto field = std::make_shared<ScalarField2D>();
    field->instructions.push_back({FieldOpcode::Radial,
                                   {numeric_input(context, "cx", 450.0),
                                    numeric_input(context, "cy", 350.0),
                                    numeric_input(context, "radius", 300.0)}, -1, -1});
    field->root = 0;
    return {{{"field", std::const_pointer_cast<const ScalarField2D>(field)}}, {}};
  }
  if (type == "gradient/PerlinNoise" || type == "gradient/PerlinNoise3D" ||
      type == "gradient/FlameNoise") {
    auto field = std::make_shared<ScalarField2D>();
    const bool is3d = type == "gradient/PerlinNoise3D";
    const double z = is3d ? numeric_input(context, "time", context.render.time_seconds) : 0.0;
    field->instructions.push_back({is3d ? FieldOpcode::Perlin3D : FieldOpcode::Perlin2D,
      {static_cast<double>(integer_input(context, "seed", 42)),
       numeric_input(context, type == "gradient/FlameNoise" ? "scale" : "noise_scale", 120.0),
       static_cast<double>(integer_input(context, "octaves", type == "gradient/FlameNoise" ? 4 : 3)),
       numeric_input(context, "persistence", 0.5), numeric_input(context, "lacunarity", 2.0),
       is3d ? numeric_input(context, "time_scale", 1.0) * z : 0.0}, -1, -1});
    field->root = 0;
    return {{{"field", std::const_pointer_cast<const ScalarField2D>(field)}}, {}};
  }
  if (type == "gradient/Math") {
    auto a = field_input(context, "a");
    auto b = field_input(context, "b");
    if (!a) return {{}, {node_error(context.node, "field.input.missing", "Gradient Math needs field A")}};
    const auto operation = text_input(context, "operation", "add");
    if (operation == "add" || operation == "subtract") {
      if (!b) return {{}, {node_error(context.node, "field.input.missing",
                                     "Gradient Math add/subtract needs field B")}};
      auto field = binary_field(*a, *b, math_opcode(operation));
      return {{{"field", field}}, {}};
    }
    auto constant = std::make_shared<ScalarField2D>();
    constant->instructions.push_back(
        {FieldOpcode::Constant, {numeric_input(context, "value", 1.0)}, -1, -1});
    constant->root = 0;
    auto field = binary_field(*a, *constant,
        operation == "scale" ? FieldOpcode::Multiply : FieldOpcode::Add);
    return {{{"field", field}}, {}};
  }
  if (type == "gradient/Invert") {
    auto source = field_input(context, "input");
    if (!source) return {{}, {node_error(context.node, "field.input.missing", "Invert needs a field")}};
    return {{{"field", unary_field(*source, FieldOpcode::Invert)}}, {}};
  }

  const auto found = context.inputs.find("input");
  if (found == context.inputs.end())
    return {{}, {node_error(context.node, "field.input.missing", "Node needs an input")}};
  FieldOpcode opcode = FieldOpcode::Gamma;
  std::array<double, 8> args{};
  if (type == "gradient/Gamma") { opcode = FieldOpcode::Gamma; args[0] = numeric_input(context, "gamma", 1.2); }
  else if (type == "gradient/Log") { opcode = FieldOpcode::Log; args[0] = numeric_input(context, "base", 2.0); args[1] = numeric_input(context, "amplitude", 1.0); }
  else if (type == "gradient/Sine") { opcode = FieldOpcode::Sine; args[0] = numeric_input(context, "frequency", 2.0 * std::numbers::pi); args[1] = numeric_input(context, "phase", 0.0); }
  else if (type == "gradient/Offset") { opcode = FieldOpcode::Offset; args[0] = numeric_input(context, "offset", 0.0); }
  else if (type == "gradient/Quantize") { opcode = FieldOpcode::Quantize; args[0] = integer_input(context, "levels", 5); }
  else if (type == "gradient/Remap") {
    opcode = FieldOpcode::Remap;
    args = {numeric_input(context, "input_min", 0.0),
            numeric_input(context, "input_max", 0.0),
            numeric_input(context, "output_min", 0.0),
            numeric_input(context, "output_max", 1.0)};
  }

  if (const auto* source = std::get_if<FieldPtr>(&found->second); source && *source) {
    if (type == "gradient/Remap" && std::abs(args[0]) < kEpsilon &&
        std::abs(args[1]) < kEpsilon) {
      const double start_x = numeric_input(context, "sample_x", 0.0);
      const double start_y = numeric_input(context, "sample_y", 0.0);
      const double width = numeric_input(context, "sample_width", 1000.0);
      const double height = numeric_input(context, "sample_height", 1000.0);
      args[0] = std::numeric_limits<double>::max();
      args[1] = -args[0];
      constexpr int samples = 20;
      for (int y = 0; y < samples; ++y) {
        for (int x = 0; x < samples; ++x) {
          const double value = (*source)->sample(
              start_x + static_cast<double>(x) / samples * width,
              start_y + static_cast<double>(y) / samples * height);
          args[0] = std::min(args[0], value);
          args[1] = std::max(args[1], value);
        }
      }
    }
    return {{{"output", unary_field(**source, opcode, args)}}, {}};
  }
  if (const auto* source = std::get_if<AttributePtr>(&found->second); source && *source) {
    auto output = std::make_shared<AttributeArray>();
    if (type == "gradient/Remap" && std::abs(args[0]) < kEpsilon &&
        std::abs(args[1]) < kEpsilon && !(*source)->values.empty()) {
      const auto [minimum, maximum] = std::minmax_element(
          (*source)->values.begin(), (*source)->values.end());
      args[0] = *minimum;
      args[1] = *maximum;
    }
    auto field = ScalarField2D{{{FieldOpcode::Constant, {0.0}, -1, -1}, {opcode, args, 0, -1}}, 1};
    output->values.reserve((*source)->values.size());
    for (const auto value : (*source)->values) {
      field.instructions[0].args[0] = value;
      output->values.push_back(field.sample(0, 0));
    }
    return {{{"output", std::const_pointer_cast<const AttributeArray>(output)}}, {}};
  }
  return {{}, {node_error(context.node, "field.input.type", "Expected field or attribute array")}};
}

NodeResult execute_geometry_transform(const NodeExecutionContext& context) {
  const auto source = geometry_input(context);
  if (!source) return {{{"geometry", GeometryPtr{}}}, {}};
  const auto& type = context.node.type;
  if (type == "deform/Rotate") {
    const double radians = numeric_input(context, "angle", 0.0) * std::numbers::pi / 180.0;
    const double cx = numeric_input(context, "cx", 450.0);
    const double cy = numeric_input(context, "cy", 350.0);
    const double cosine = std::cos(radians), sine = std::sin(radians);
    return {{{"geometry", map_geometry(*source, [&](const Point& point, std::size_t) {
      const double x = point[0] - cx, y = point[1] - cy;
      return Point{cx + x * cosine - y * sine, cy + x * sine + y * cosine};
    })}}, {}};
  }
  if (type == "deform/Fisheye") {
    const double cx = numeric_input(context, "cx", 450.0);
    const double cy = numeric_input(context, "cy", 350.0);
    const double radius = std::max(kEpsilon, numeric_input(context, "radius", 300.0));
    const double strength = numeric_input(context, "strength", 0.5);
    return {{{"geometry", map_geometry(*source, [&](const Point& point, std::size_t) {
      const double dx = point[0] - cx, dy = point[1] - cy;
      const double distance = std::hypot(dx, dy);
      if (distance >= radius || distance < kEpsilon) return point;
      const double normalized = distance / radius;
      const double factor = 1.0 + strength * (1.0 - normalized) * (1.0 - normalized);
      return Point{cx + dx * factor, cy + dy * factor};
    })}}, {}};
  }
  if (type == "deform/Smooth" || type == "deform/TopoRound" ||
      type == "deform/FilletCorners") {
    const int iterations = type == "deform/Smooth" ?
        std::clamp(integer_input(context, "iterations", 2), 1, 10) : 1;
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      auto points = source->path_points(path);
      const bool closed = source->path_closed(path);
      for (int iteration = 0; iteration < iterations && points.size() >= 2; ++iteration) {
        std::vector<Point> next;
        const std::size_t limit = closed ? points.size() : points.size() - 1;
        for (std::size_t i = 0; i < limit; ++i) {
          const auto& a = points[i];
          const auto& b = points[(i + 1) % points.size()];
          next.push_back(a);
          next.push_back({(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5});
        }
        if (!closed) next.push_back(points.back());
        points = std::move(next);
      }
      result->add_polyline(points, closed, source->path_style(path));
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/Offset") {
    const double distance = numeric_input(context, "distance", 5.0);
    const bool use_gradient = text_input(context, "mode", "Fixed") == "Gradient";
    const auto field = field_input(context);
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      auto points = source->path_points(path);
      const auto center = centroid(points);
      const double local_distance = use_gradient && field
          ? distance * clamp01(field->sample(center[0], center[1]))
          : distance;
#ifdef SHADE_HAS_CLIPPER2
      const auto join = bool_input(context, "round", false)
          ? Clipper2Lib::JoinType::Round : Clipper2Lib::JoinType::Miter;
      auto offset_paths = Clipper2Lib::InflatePaths(
          Clipper2Lib::PathsD{to_clipper_path(points)}, local_distance, join,
          source->path_closed(path) ? Clipper2Lib::EndType::Polygon
                                    : Clipper2Lib::EndType::Joined,
          2.0, 4);
      if (offset_paths.empty() && bool_input(context, "clamp", false)) {
        double reduced = local_distance;
        for (int attempt = 0; attempt < 8 && offset_paths.empty(); ++attempt) {
          reduced *= 0.5;
          offset_paths = Clipper2Lib::InflatePaths(
              Clipper2Lib::PathsD{to_clipper_path(points)}, reduced, join,
              source->path_closed(path) ? Clipper2Lib::EndType::Polygon
                                        : Clipper2Lib::EndType::Joined,
              2.0, 4);
        }
      }
      for (const auto& offset : offset_paths)
        result->add_polyline(from_clipper_path(offset), true, source->path_style(path));
#else
      double average = 0.0;
      for (const auto& point : points) average += std::hypot(point[0] - center[0], point[1] - center[1]);
      average = points.empty() ? 1.0 : average / static_cast<double>(points.size());
      const double scale = std::max(0.0, (average + local_distance) /
                                             std::max(kEpsilon, average));
      for (auto& point : points) {
        point[0] = center[0] + (point[0] - center[0]) * scale;
        point[1] = center[1] + (point[1] - center[1]) * scale;
      }
      result->add_polyline(points, source->path_closed(path), source->path_style(path));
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
  if (type == "deform/ClipBoundary") {
    const double cx = numeric_input(context, "cx", 450.0), cy = numeric_input(context, "cy", 350.0);
    const double width = numeric_input(context, "width", 900.0), height = numeric_input(context, "height", 700.0);
    const bool circle = text_input(context, "shape", "rectangle") == "circle";
    const bool filter = text_input(context, "mode", "clip") == "remove";
    auto result = std::make_shared<Geometry2D>();
#ifdef SHADE_HAS_CLIPPER2
    if (!filter) {
      std::vector<Point> boundary;
      if (circle) {
        const double radius = std::min(width, height) * 0.5;
        for (int index = 0; index < 96; ++index) {
          const double angle = 2.0 * std::numbers::pi * index / 96.0;
          boundary.push_back({cx + std::cos(angle) * radius,
                              cy + std::sin(angle) * radius});
        }
      } else {
        boundary = {{cx - width * 0.5, cy - height * 0.5},
                    {cx + width * 0.5, cy - height * 0.5},
                    {cx + width * 0.5, cy + height * 0.5},
                    {cx - width * 0.5, cy + height * 0.5}};
      }
      for (std::size_t path = 0; path < source->path_count(); ++path) {
        const auto clipped = Clipper2Lib::Intersect(
            Clipper2Lib::PathsD{to_clipper_path(source->path_points(path))},
            Clipper2Lib::PathsD{to_clipper_path(boundary)},
            Clipper2Lib::FillRule::NonZero, 4);
        for (const auto& polygon : clipped)
          result->add_polyline(from_clipper_path(polygon), true,
                               source->path_style(path));
      }
      return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
    }
#endif
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      auto points = source->path_points(path);
      if (filter || circle) {
        const auto center = centroid(points);
        const bool inside = circle ? std::hypot(center[0] - cx, center[1] - cy) <= std::min(width, height) * 0.5 :
            center[0] >= cx - width * 0.5 && center[0] <= cx + width * 0.5 &&
            center[1] >= cy - height * 0.5 && center[1] <= cy + height * 0.5;
        if (inside) result->add_polyline(points, source->path_closed(path), source->path_style(path));
      } else {
        points = clip_rectangle(std::move(points), cx - width * 0.5, cy - height * 0.5,
                                cx + width * 0.5, cy + height * 0.5);
        if (points.size() >= 2) result->add_polyline(points, source->path_closed(path), source->path_style(path));
      }
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "deform/InscribedSquare") {
    const double margin = numeric_input(context, "margin", 0.0);
    const double angle = numeric_input(context, "angle", 0.0) * std::numbers::pi / 180.0;
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      auto points = source->path_points(path);
      if (points.size() < 3) continue;
      const auto center = centroid(points);
      double radius = std::numeric_limits<double>::max();
      for (const auto& point : points) radius = std::min(radius, std::hypot(point[0] - center[0], point[1] - center[1]));
      radius = std::max(0.0, radius - margin) / std::sqrt(2.0);
      std::vector<Point> square;
      for (int i = 0; i < 4; ++i) {
        const double a = angle + std::numbers::pi * 0.25 + i * std::numbers::pi * 0.5;
        square.push_back({center[0] + std::cos(a) * radius * std::sqrt(2.0),
                          center[1] + std::sin(a) * radius * std::sqrt(2.0)});
      }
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
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      const auto points = source->path_points(path);
      const bool closed = source->path_closed(path);
      if (points.size() < 2) continue;
      std::vector<Point> crackled;
      const std::size_t edge_count = closed ? points.size() : points.size() - 1;
      for (std::size_t edge = 0; edge < edge_count; ++edge) {
        const auto& a = points[edge];
        const auto& b = points[(edge + 1) % points.size()];
        const double dx = b[0] - a[0], dy = b[1] - a[1];
        const double length = std::hypot(dx, dy);
        if (length <= kEpsilon) continue;
        const double nx = -dy / length, ny = dx / length;
        const auto segments = std::max<std::size_t>(
            1, static_cast<std::size_t>(std::ceil(length * frequency / 100.0)));
        for (std::size_t sample = edge == 0 ? 0 : 1; sample <= segments; ++sample) {
          const double t = static_cast<double>(sample) / static_cast<double>(segments);
          const double x = a[0] + dx * t, y = a[1] + dy * t;
          const double local_amplitude = amplitude * (amplitude_field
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
    const double angle = numeric_input(context, "angle", 45.0) * std::numbers::pi / 180.0;
    const double spacing = std::max(0.1, numeric_input(context, "spacing", 8.0));
    const double dx = std::cos(angle), dy = std::sin(angle);
    const double nx = -dy, ny = dx;
    auto result = std::make_shared<Geometry2D>();
    auto style = basic_style(context);
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      const auto polygon = source->path_points(path);
      if (polygon.size() < 3) continue;
      double minimum = std::numeric_limits<double>::max(), maximum = -minimum;
      for (const auto& point : polygon) {
        const double projection = point[0] * nx + point[1] * ny;
        minimum = std::min(minimum, projection);
        maximum = std::max(maximum, projection);
      }
      for (double offset = minimum; offset <= maximum; offset += spacing) {
        std::vector<double> intersections;
        for (std::size_t i = 0; i < polygon.size(); ++i) {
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
    const double height = numeric_input(context, "height", 30.0);
    const double angle = numeric_input(context, "angle", 45.0) * std::numbers::pi / 180.0;
    const Point delta{std::cos(angle) * height, -std::sin(angle) * height};
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      const auto points = source->path_points(path);
      if (points.size() < 2) continue;
      std::vector<Point> top = points;
      for (auto& point : top) { point[0] += delta[0]; point[1] += delta[1]; }
      result->add_polyline(top, source->path_closed(path), source->path_style(path));
      for (std::size_t i = 0; i < points.size(); ++i) {
        const auto next = (i + 1) % points.size();
        if (!source->path_closed(path) && next == 0) break;
        result->add_polyline({points[i], points[next], top[next], top[i]}, true, source->path_style(path));
      }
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
    for (std::size_t path = 0; path < source->path_count(); ++path) {
      if (context.cancelled()) break;
      const auto boundary = source->path_points(path);
      if (boundary.size() < 3) continue;
      const auto center = centroid(boundary);
      const double tone = field ? clamp01(field->sample(center[0], center[1])) : 1.0;
      const auto count = static_cast<std::size_t>(std::clamp(
          std::llround(tone * density * std::abs(polygon_area(boundary)) / 1000.0),
          2LL, 500LL));

      double min_x = std::numeric_limits<double>::max();
      double min_y = min_x;
      double max_x = -min_x;
      double max_y = -min_x;
      for (const auto& point : boundary) {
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
      std::mt19937 random(seed + static_cast<std::uint32_t>(path * 1013U));
      auto unit = [&]() {
        return static_cast<double>(random()) /
               static_cast<double>(std::mt19937::max());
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
        result->add_polyline(boundary, true, style);
        continue;
      }
      auto cells = voronoi_cells(sites, boundary, context);
      if (fitness) {
        const auto maximum_passes = sites.size();
        for (std::size_t pass = 0;
             pass < maximum_passes && sites.size() >= 2 && !context.cancelled();
             ++pass) {
          std::vector<std::size_t> failing;
          for (std::size_t index = 0; index < cells.size(); ++index) {
            if (!cells[index].empty() && !fitness_passes(*fitness, cells[index]))
              failing.push_back(index);
          }
          if (failing.empty()) break;

          std::vector<std::size_t> selected;
          for (const auto index : failing) {
            const bool neighboring_selected = std::any_of(
                selected.begin(), selected.end(), [&](const auto other) {
                  return cells_adjacent(cells[index], cells[other]);
                });
            if (!neighboring_selected) selected.push_back(index);
          }
          if (selected.empty() || selected.size() == sites.size()) break;
          std::sort(selected.rbegin(), selected.rend());
          for (const auto index : selected) sites.erase(sites.begin() + index);
          cells = voronoi_cells(sites, boundary, context);
        }
      }
      for (const auto& cell : cells) {
        if (!cell.empty()) result->add_polyline(cell, true, style);
      }
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}},
            {}};
  }
  return {{{"geometry", source}}, {}};
}

NodeResult execute_color_attribute(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  if (type.starts_with("attribute/")) {
    const auto geometry = geometry_input(context);
    auto result = std::make_shared<AttributeArray>();
    if (geometry) {
      result->values.reserve(geometry->path_count());
      for (std::size_t path = 0; path < geometry->path_count(); ++path) {
        const auto points = geometry->path_points(path);
        if (type == "attribute/Area") result->values.push_back(std::abs(polygon_area(points)));
        else if (type == "attribute/Perimeter") result->values.push_back(polygon_perimeter(points, geometry->path_closed(path)));
        else result->values.push_back(static_cast<double>(points.size()));
      }
    }
    return {{{"attribute", std::const_pointer_cast<const AttributeArray>(result)}}, {}};
  }
  if (type == "color/BucketColors") {
    const auto histogram = input<HistogramPtr>(context, "histogram");
    if (!histogram || !*histogram || !(*histogram)->geometry)
      return {{{"geometry", GeometryPtr{}}}, {}};
    static const std::array palette{ColorRGBA::parse("#e63946"), ColorRGBA::parse("#457b9d"),
      ColorRGBA::parse("#2a9d8f"), ColorRGBA::parse("#e9c46a"), ColorRGBA::parse("#f4a261"),
      ColorRGBA::parse("#9b5de5"), ColorRGBA::parse("#00bbf9"), ColorRGBA::parse("#fee440")};
    const auto color_count = static_cast<std::size_t>(std::clamp(integer_input(context, "colors", 5), 1, 30));
    auto result = restyle_geometry(*(*histogram)->geometry,
      [&](const PathStyle& original, std::size_t path, const std::vector<Point>&) {
        auto style = original;
        const auto bucket = path < (*histogram)->buckets.size() ? (*histogram)->buckets[path] : 0;
        style.stroke = palette[(static_cast<std::size_t>(std::max(0, bucket)) * color_count /
                                std::max<std::size_t>(1, (*histogram)->bucket_count)) % palette.size()];
        return style;
      });
    return {{{"geometry", result}}, {}};
  }
  const auto geometry = geometry_input(context);
  if (!geometry) return {{{"geometry", GeometryPtr{}}}, {}};
  if (type == "color/ColorAssign") {
    const auto color = color_input(context, "color", "#000000");
    return {{{"geometry", restyle_geometry(*geometry, [&](PathStyle style, std::size_t, const std::vector<Point>&) {
      style.stroke = color; return style;
    })}}, {}};
  }
  if (type == "color/CellColors") {
    static const std::array palette{ColorRGBA::parse("#e63946"), ColorRGBA::parse("#457b9d"),
      ColorRGBA::parse("#2a9d8f"), ColorRGBA::parse("#e9c46a"), ColorRGBA::parse("#f4a261"),
      ColorRGBA::parse("#9b5de5"), ColorRGBA::parse("#00bbf9"), ColorRGBA::parse("#fee440")};
    const auto count = static_cast<std::size_t>(std::clamp(integer_input(context, "colors", 5), 1, 30));
    const auto seed = static_cast<std::uint32_t>(integer_input(context, "seed", 42));
    const auto field = field_input(context);
    return {{{"geometry", restyle_geometry(*geometry, [&](PathStyle style, std::size_t path, const std::vector<Point>& points) {
      std::size_t index = seeded_hash(seed + static_cast<std::uint32_t>(path)) % count;
      if (text_input(context, "mode", "random") == "gradient" && field && !points.empty())
        index = std::min(count - 1, static_cast<std::size_t>(clamp01(field->sample(centroid(points)[0], centroid(points)[1])) * count));
      style.stroke = palette[index % palette.size()]; return style;
    })}}, {}};
  }
  if (type == "color/FillColor") {
    const auto a = color_input(context, "color_a", "#000000");
    const auto b = color_input(context, "color_b", "#ffffff");
    const auto field = field_input(context);
    const double opacity = clamp01(numeric_input(context, "opacity", 1.0));
    return {{{"geometry", restyle_geometry(*geometry, [&](PathStyle style, std::size_t, const std::vector<Point>& points) {
      const auto center = centroid(points);
      style.has_fill = true; style.fill = mix_color(a, b, field ? field->sample(center[0], center[1]) : 0.5);
      style.fill_opacity = opacity; return style;
    })}}, {}};
  }
  return {{{"geometry", geometry}}, {}};
}

NodeResult execute_fitness(const NodeExecutionContext& context) {
  auto predicate = std::make_shared<FitnessPredicate>();
  if (context.node.type == "fitness/MinArea") {
    predicate->kind = FitnessKind::MinArea;
    predicate->args[0] = numeric_input(context, "minimum", 100.0);
  } else if (context.node.type == "fitness/MinAspect") {
    predicate->kind = FitnessKind::MinAspect;
    predicate->args[0] = numeric_input(context, "minimum", 0.25);
  } else if (context.node.type == "fitness/FitsSquare") {
    predicate->kind = FitnessKind::FitsSquare;
    predicate->args[0] = numeric_input(context, "size", 20.0);
  } else {
    predicate->kind = FitnessKind::All;
    for (int i = 1; i <= 4; ++i) {
      if (const auto* child = input<FitnessPtr>(context, "fitness_" + std::to_string(i)); child && *child)
        predicate->children.push_back(*child);
    }
  }
  return {{{"fitness", std::const_pointer_cast<const FitnessPredicate>(predicate)}}, {}};
}

#ifdef SHADE_HAS_MANIFOLD
manifold::MeshGL to_manifold_mesh(const Mesh3D& source) {
  manifold::MeshGL result;
  result.numProp = 3;
  result.vertProperties = source.positions;
  result.triVerts = source.indices;
  return result;
}

std::shared_ptr<const Mesh3D> from_manifold_mesh(
    const manifold::MeshGL& source, const Mesh3D& material_source) {
  auto result = std::make_shared<Mesh3D>();
  result->positions.reserve(source.NumVert() * 3);
  for (std::size_t vertex = 0; vertex < source.NumVert(); ++vertex) {
    const auto offset = vertex * source.numProp;
    result->positions.insert(result->positions.end(),
        {source.vertProperties[offset], source.vertProperties[offset + 1],
         source.vertProperties[offset + 2]});
  }
  result->indices = source.triVerts;
  result->materials = material_source.materials;
  return std::const_pointer_cast<const Mesh3D>(result);
}
#endif

NodeResult execute_mesh(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  if (type == "3d/Extrude3D") {
    const auto geometry = geometry_input(context);
    auto mesh = std::make_shared<Mesh3D>();
    if (!geometry) return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)}}, {}};
    const auto field = field_input(context);
    const double minimum = numeric_input(context, "base_height", 2.0);
    const double maximum = numeric_input(context, "max_height", 60.0);
    mesh->materials.push_back(color_input(context, "color", "#808080"));
    for (std::size_t path = 0; path < geometry->path_count() && !context.cancelled(); ++path) {
      const auto points = geometry->path_points(path);
      if (points.size() < 3) continue;
      const auto center = centroid(points);
      const float height = static_cast<float>(minimum + (maximum - minimum) *
          (field ? clamp01(field->sample(center[0], center[1])) : 0.5));
      const auto base = static_cast<std::uint32_t>(mesh->positions.size() / 3);
      for (const auto& point : points) {
        mesh->positions.insert(mesh->positions.end(), {static_cast<float>(point[0]), static_cast<float>(point[1]), 0.0F});
        mesh->normals.insert(mesh->normals.end(), {0.0F, 0.0F, -1.0F});
      }
      for (const auto& point : points) {
        mesh->positions.insert(mesh->positions.end(), {static_cast<float>(point[0]), static_cast<float>(point[1]), height});
        mesh->normals.insert(mesh->normals.end(), {0.0F, 0.0F, 1.0F});
      }
#ifdef SHADE_HAS_EARCUT
      const auto cap_indices = mapbox::earcut<std::uint32_t>(
          std::vector<std::vector<Point>>{points});
      for (std::size_t i = 0; i + 2 < cap_indices.size(); i += 3) {
        const auto a = cap_indices[i], b = cap_indices[i + 1], c = cap_indices[i + 2];
        const auto top = static_cast<std::uint32_t>(points.size());
        mesh->indices.insert(mesh->indices.end(), {base + a, base + c, base + b});
        mesh->indices.insert(mesh->indices.end(),
                             {base + top + a, base + top + b, base + top + c});
      }
#else
      for (std::uint32_t i = 1; i + 1 < points.size(); ++i) {
        mesh->indices.insert(mesh->indices.end(), {base, base + i + 1, base + i});
        mesh->indices.insert(mesh->indices.end(), {base + static_cast<std::uint32_t>(points.size()),
                                                   base + static_cast<std::uint32_t>(points.size()) + i,
                                                   base + static_cast<std::uint32_t>(points.size()) + i + 1});
      }
#endif
      for (std::uint32_t i = 0; i < points.size(); ++i) {
        const auto next = (i + 1) % static_cast<std::uint32_t>(points.size());
        mesh->indices.insert(mesh->indices.end(), {base + i, base + next,
                                                   base + static_cast<std::uint32_t>(points.size()) + next,
                                                   base + i, base + static_cast<std::uint32_t>(points.size()) + next,
                                                   base + static_cast<std::uint32_t>(points.size()) + i});
      }
    }
    return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)}}, {}};
  }
  if (type == "3d/Translate3D") {
    const auto source = input<MeshPtr>(context, "mesh");
    if (!source || !*source) return {{{"mesh", MeshPtr{}}}, {}};
    auto mesh = std::make_shared<Mesh3D>(**source);
    const float x = static_cast<float>(numeric_input(context, "x", 0.0));
    const float y = static_cast<float>(numeric_input(context, "y", 0.0));
    const float z = static_cast<float>(numeric_input(context, "z", 0.0));
    for (std::size_t i = 0; i + 2 < mesh->positions.size(); i += 3) {
      mesh->positions[i] += x; mesh->positions[i + 1] += y; mesh->positions[i + 2] += z;
    }
    return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)}}, {}};
  }
  if (type == "3d/Boolean3D") {
    const auto a = input<MeshPtr>(context, "a");
    const auto b = input<MeshPtr>(context, "b");
    if (!a || !*a || !b || !*b)
      return {{}, {node_error(context.node, "mesh.input.missing",
                             "Boolean 3D needs two meshes")}};
#ifdef SHADE_HAS_MANIFOLD
    manifold::Manifold left(to_manifold_mesh(**a));
    manifold::Manifold right(to_manifold_mesh(**b));
    if (left.Status() != manifold::Manifold::Error::NoError ||
        right.Status() != manifold::Manifold::Error::NoError) {
      return {{}, {node_error(context.node, "mesh.not_manifold",
                             "Boolean input is not a closed manifold mesh")}};
    }
    const auto operation = text_input(context, "operation", "union");
    auto output = operation == "difference" ? left - right
        : operation == "intersection" ? left ^ right : left + right;
    const auto status = output.Status();
    if (status != manifold::Manifold::Error::NoError) {
      return {{}, {node_error(context.node, "mesh.boolean.failed",
                             "Manifold CSG failed with status " +
                                 std::to_string(static_cast<int>(status)))}};
    }
    return {{{"mesh", from_manifold_mesh(output.GetMeshGL(), **a)}}, {}};
#else
    auto mesh = std::make_shared<Mesh3D>(**a);
    const auto vertex_base = static_cast<std::uint32_t>(mesh->positions.size() / 3);
    mesh->positions.insert(mesh->positions.end(), (*b)->positions.begin(), (*b)->positions.end());
    mesh->normals.insert(mesh->normals.end(), (*b)->normals.begin(), (*b)->normals.end());
    for (const auto index : (*b)->indices) mesh->indices.push_back(vertex_base + index);
    return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)}},
             {node_error(context.node, "mesh.boolean.backend",
                         "Boolean operation requires the Manifold backend",
                         Diagnostic::Severity::Warning)}};
#endif
  }
  if (type == "3d/Combine3D") {
    auto mesh = std::make_shared<Mesh3D>();
    const std::vector<std::string> keys{"mesh_1", "mesh_2", "mesh_3", "mesh_4"};
    for (const auto& key : keys) {
      const auto value = input<MeshPtr>(context, key);
      if (!value || !*value) continue;
      const auto vertex_base = static_cast<std::uint32_t>(mesh->positions.size() / 3);
      mesh->positions.insert(mesh->positions.end(), (*value)->positions.begin(), (*value)->positions.end());
      mesh->normals.insert(mesh->normals.end(), (*value)->normals.begin(), (*value)->normals.end());
      for (const auto index : (*value)->indices) mesh->indices.push_back(vertex_base + index);
      mesh->materials.insert(mesh->materials.end(), (*value)->materials.begin(), (*value)->materials.end());
    }
    return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)}}, {}};
  }
  return {};
}

NodeResult execute_utility(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  if (type == "util/Float") return {{{"value", numeric_input(context, "value", 0.0)}}, {}};
  if (type == "util/Multiply") {
    return {{{"result", numeric_input(context, "a", 0.0) * numeric_input(context, "b", 0.0)}}, {}};
  }
  if (type == "util/Math") {
    const double a = numeric_input(context, "a", 0.0), b = numeric_input(context, "b", 0.0);
    const auto operation = text_input(context, "operation", "add");
    double result = 0.0;
    if (operation == "add") result = a + b;
    else if (operation == "subtract") result = a - b;
    else if (operation == "multiply") result = a * b;
    else if (operation == "divide") result = std::abs(b) < kEpsilon ? 0.0 : a / b;
    else if (operation == "min") result = std::min(a, b);
    else if (operation == "max") result = std::max(a, b);
    else if (operation == "power") result = std::pow(a, b);
    return {{{"result", result}}, {}};
  }
  if (type == "util/Time") {
    return {{{"seconds", context.render.time_seconds}, {"frame", context.render.frame},
             {"progress", context.render.progress}}, {}};
  }
  if (type == "util/SeedVariations") {
    const auto base = integer_input(context, "base", 42), step = integer_input(context, "step", 1);
    return {{{"value", static_cast<std::int32_t>(base + context.render.variation_index * step)}}, {}};
  }
  if (type == "util/Reroute") {
    const auto found = context.inputs.find("input");
    return found == context.inputs.end() ? NodeResult{} : NodeResult{{{"output", found->second}}, {}};
  }
  if (type == "util/Split") {
    const auto found = context.inputs.find("input");
    if (found == context.inputs.end()) return {};
    return {{{"out_1", found->second}, {"out_2", found->second}, {"out_3", found->second}, {"out_4", found->second}}, {}};
  }
  if (type == "util/Switch") {
    const auto key = integer_input(context, "which", 0) == 0 ? "a" : "b";
    const auto found = context.inputs.find(key);
    return found == context.inputs.end() ? NodeResult{} : NodeResult{{{"output", found->second}}, {}};
  }
  if (type == "util/Count") {
    const auto geometry = geometry_input(context);
    return {{{"geometry", geometry}, {"count", static_cast<std::int32_t>(geometry ? geometry->path_count() : 0)}}, {}};
  }
  if (type == "util/CombineSVGs") {
    auto result = std::make_shared<Geometry2D>();
    for (int i = 1; i <= 4; ++i) {
      if (const auto* geometry = input<GeometryPtr>(context, "geometry_" + std::to_string(i)); geometry && *geometry)
        result->append(**geometry);
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "util/Histogram") {
    const auto geometry = geometry_input(context);
    const auto attributes = input<AttributePtr>(context, "attribute");
    auto histogram = std::make_shared<Histogram>();
    histogram->geometry = geometry;
    histogram->bucket_count = std::max(2, integer_input(context, "buckets", 5));
    if (geometry && attributes && *attributes) {
      const auto count = std::min(geometry->path_count(), (*attributes)->values.size());
      if (count > 0) {
        const auto [minimum, maximum] = std::minmax_element((*attributes)->values.begin(), (*attributes)->values.begin() + static_cast<std::ptrdiff_t>(count));
        const double range = *maximum - *minimum;
        for (std::size_t i = 0; i < count; ++i) {
          const double normalized = range > kEpsilon ? ((*attributes)->values[i] - *minimum) / range : 0.5;
          histogram->buckets.push_back(std::min(histogram->bucket_count - 1,
              static_cast<std::int32_t>(normalized * histogram->bucket_count)));
        }
      }
    }
    return {{{"histogram", std::const_pointer_cast<const Histogram>(histogram)}}, {}};
  }
  if (type == "util/BucketFilter") {
    const auto histogram = input<HistogramPtr>(context, "histogram");
    auto result = std::make_shared<Geometry2D>();
    if (histogram && *histogram && (*histogram)->geometry) {
      const int minimum = integer_input(context, "minimum", 0), maximum = integer_input(context, "maximum", 4);
      for (std::size_t path = 0; path < (*histogram)->geometry->path_count() && path < (*histogram)->buckets.size(); ++path) {
        if ((*histogram)->buckets[path] < minimum || (*histogram)->buckets[path] > maximum) continue;
        result->add_polyline((*histogram)->geometry->path_points(path), (*histogram)->geometry->path_closed(path),
                             (*histogram)->geometry->path_style(path));
      }
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "util/PunchHoles") {
    const auto shells = geometry_input(context, "shells");
    const auto holes = geometry_input(context, "holes");
    auto result = std::make_shared<Geometry2D>();
#ifdef SHADE_HAS_CLIPPER2
    if (shells) {
      auto paths = holes ? Clipper2Lib::Difference(
          to_clipper_paths(*shells), to_clipper_paths(*holes),
          Clipper2Lib::FillRule::NonZero, 4) : to_clipper_paths(*shells);
      const auto style = shells->path_count() ? shells->path_style(0) : PathStyle{};
      for (const auto& path : paths)
        result->add_polyline(from_clipper_path(path), true, style);
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
#else
    if (shells) result->append(*shells);
    if (holes) result->append(*holes);
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}},
             {node_error(context.node, "geometry.holes.flattened",
                         "Hole winding is preserved as paths; boolean nesting awaits Clipper2",
                         Diagnostic::Severity::Warning)}};
#endif
  }
  if (type == "util/FilterMergeSegments") {
    const auto geometry = geometry_input(context);
    if (!geometry) return {{{"geometry", GeometryPtr{}}}, {}};
    const double minimum = numeric_input(context, "minimum", 1.0);
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < geometry->path_count(); ++path) {
      auto points = geometry->path_points(path);
      std::vector<Point> filtered;
      for (const auto& point : points) {
        if (filtered.empty() || std::hypot(point[0] - filtered.back()[0], point[1] - filtered.back()[1]) >= minimum)
          filtered.push_back(point);
      }
      if (filtered.size() >= 2) result->add_polyline(filtered, geometry->path_closed(path), geometry->path_style(path));
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  return {};
}

NodeResult execute_sink(const NodeExecutionContext& context) {
  if (context.node.type == "svg/SVGOutput") {
    const auto geometry = geometry_input(context);
    if (!geometry) return {{}, {node_error(context.node, "output.geometry.missing", "SVG Output needs geometry")}};
    OutputMap outputs{{"preview", geometry}};
    if (!context.render.export_artifacts) return {std::move(outputs), {}};
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const auto background = bool_input(context, "background", true) ?
        std::optional<ColorRGBA>(color_input(context, "background_color", "#ffffff")) : std::nullopt;
    const auto svg = wrap_svg(width, height, background, *geometry);
    auto artifact = std::make_shared<Artifact>();
    artifact->mime_type = "image/svg+xml";
    artifact->file_name = text_input(context, "file_name", "output") + ".svg";
    artifact->bytes.assign(svg.begin(), svg.end());
    outputs.emplace("artifact", std::const_pointer_cast<const Artifact>(artifact));
    return {std::move(outputs), {}};
  }
  if (context.node.type == "output/GradientPNG" || context.node.type == "gradient/Preview") {
    const auto field = field_input(context, context.node.type == "gradient/Preview" ? "field" : "field");
    if (!field) return {{}, {node_error(context.node, "output.field.missing", "Gradient output needs a field")}};
    const auto width = static_cast<std::uint32_t>(std::max(1, integer_input(context, "width", context.node.type == "gradient/Preview" ? 300 : 900)));
    const auto height = static_cast<std::uint32_t>(std::max(1, integer_input(context, "height", context.node.type == "gradient/Preview" ? 200 : 700)));
    auto image = std::make_shared<ImageRGBA8>();
    image->width = width; image->height = height; image->pixels.resize(static_cast<std::size_t>(width) * height * 4);
    for (std::uint32_t y = 0; y < height && !context.cancelled(); ++y) {
      for (std::uint32_t x = 0; x < width; ++x) {
        const auto value = static_cast<std::uint8_t>(std::lround(clamp01(field->sample(x, y, context.render.time_seconds)) * 255.0));
        const auto index = (static_cast<std::size_t>(y) * width + x) * 4;
        image->pixels[index] = value; image->pixels[index + 1] = value;
        image->pixels[index + 2] = value; image->pixels[index + 3] = 255;
      }
    }
    return {{{context.node.type == "gradient/Preview" ? "image" : "image",
              std::const_pointer_cast<const ImageRGBA8>(image)}}, {}};
  }
  if (context.node.type == "3d/Viewer3D") {
    const auto mesh = input<MeshPtr>(context, "mesh");
    return mesh ? NodeResult{{{"mesh", *mesh}}, {}} : NodeResult{};
  }
  return {};
}

}  // namespace

double number_parameter(const GraphNode& node, const std::string& key,
                        double fallback) {
  const auto found = node.parameters.find(key);
  if (found == node.parameters.end()) return fallback;
  if (found->is_number()) return found->get<double>();
  return fallback;
}

std::int32_t integer_parameter(const GraphNode& node, const std::string& key,
                               std::int32_t fallback) {
  return static_cast<std::int32_t>(std::llround(number_parameter(node, key, fallback)));
}

bool boolean_parameter(const GraphNode& node, const std::string& key,
                       bool fallback) {
  const auto found = node.parameters.find(key);
  return found != node.parameters.end() && found->is_boolean() ? found->get<bool>() : fallback;
}

std::string string_parameter(const GraphNode& node, const std::string& key,
                             std::string fallback) {
  const auto found = node.parameters.find(key);
  return found != node.parameters.end() && found->is_string() ? found->get<std::string>() : fallback;
}

NodeResult execute_node(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  if (context.cancelled()) return {};
  if (type.starts_with("generate/")) return execute_generator(context);
  if (type.starts_with("gradient/") && type != "gradient/Preview") return execute_field_node(context);
  if (type.starts_with("deform/")) return execute_geometry_transform(context);
  if (type.starts_with("color/") || type.starts_with("attribute/")) return execute_color_attribute(context);
  if (type.starts_with("fitness/")) return execute_fitness(context);
  if (type.starts_with("3d/") && type != "3d/Viewer3D") return execute_mesh(context);
  if (type.starts_with("util/")) return execute_utility(context);
  if (type == "svg/SVGOutput" || type == "output/GradientPNG" ||
      type == "gradient/Preview" || type == "3d/Viewer3D")
    return execute_sink(context);
  return {{}, {node_error(context.node, "node.unimplemented", "Node is not implemented: " + type)}};
}

}  // namespace shade
