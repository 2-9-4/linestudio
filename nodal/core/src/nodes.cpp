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
double polygon_area(const std::vector<Point>& points);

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

// Clipper's robust polygon cleanup is essential for concave, outward, and
// rounded offsets. For a convex inward miter offset, however, the raw offset
// ring cannot self-intersect before it collapses. Constructing that ring
// directly avoids running a complete clipping operation for every small cell.
std::optional<std::vector<Point>> try_fast_inward_miter_offset(
    const std::vector<Point>& points, double distance) {
  constexpr std::size_t max_stack_points = 16;
  constexpr double scale = 10000.0;  // Match InflatePaths precision below.
  constexpr double inverse_scale = 1.0 / scale;
  constexpr double max_coordinate =
      static_cast<double>(std::numeric_limits<std::int64_t>::max()) / scale;
  // The integer-scaled normals straddle Clipper's exact threshold by a few
  // ulps for nominally 60-degree corners, so leave a small equivalence band.
  constexpr double miter_cosine_limit = -0.5001;  // Miter limit 2.
  if (points.size() < 3 || points.size() > max_stack_points ||
      !std::isfinite(distance) || distance < 0.0 || distance > max_coordinate ||
      polygon_area(points) <= kEpsilon)
    return std::nullopt;
  if (distance <= kEpsilon) return points;

  std::array<Point, max_stack_points> scaled{};
  for (std::size_t index = 0; index < points.size(); ++index) {
    if (!std::isfinite(points[index][0]) || !std::isfinite(points[index][1]) ||
        std::abs(points[index][0]) > max_coordinate ||
        std::abs(points[index][1]) > max_coordinate)
      return std::nullopt;
    scaled[index] = {
        static_cast<double>(std::llround(points[index][0] * scale)),
        static_cast<double>(std::llround(points[index][1] * scale))};
  }

  std::array<Point, max_stack_points> normals{};
  for (std::size_t index = 0; index < points.size(); ++index) {
    const auto& current = scaled[index];
    const auto& next = scaled[(index + 1) % points.size()];
    const double dx = next[0] - current[0];
    const double dy = next[1] - current[1];
    const double length = std::hypot(dx, dy);
    if (length <= kEpsilon) return std::nullopt;
    normals[index] = {dy / length, -dx / length};
  }

  const double delta = -distance * scale;
  std::vector<Point> offset;
  offset.reserve(points.size());
  for (std::size_t index = 0; index < points.size(); ++index) {
    const auto previous = (index + points.size() - 1) % points.size();
    const auto& before = normals[previous];
    const auto& after = normals[index];
    const double sine = after[0] * before[1] - after[1] * before[0];
    const double cosine = after[0] * before[0] + after[1] * before[1];
    // These are the cases where Clipper needs concavity cleanup or a square
    // join. Leave them on the general path to preserve exact behavior.
    if ((cosine > -0.999 && sine * delta < 0.0) ||
        (cosine <= 0.999 && cosine <= miter_cosine_limit))
      return std::nullopt;
    const double divisor = cosine + 1.0;
    if (std::abs(divisor) <= kEpsilon) return std::nullopt;
    const double ratio = delta / divisor;
    const Point candidate{
        static_cast<double>(std::llround(
            scaled[index][0] + (before[0] + after[0]) * ratio)),
        static_cast<double>(std::llround(
            scaled[index][1] + (before[1] + after[1]) * ratio)),
    };
    // A convex inset ceases to exist once any constructed intersection falls
    // outside one of the shifted edge half-planes. Clipper would return no
    // path in that case, so represent the collapsed result with an empty ring.
    for (std::size_t edge = 0; edge < points.size(); ++edge) {
      const auto& start = scaled[edge];
      const double signed_distance =
          -(candidate[0] - start[0]) * normals[edge][0] -
          (candidate[1] - start[1]) * normals[edge][1];
      if (signed_distance + 1.0 < distance * scale)
        return std::vector<Point>{};
    }
    offset.push_back(
        {candidate[0] * inverse_scale, candidate[1] * inverse_scale});
  }
  return offset;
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
bool clip_halfplane_reusing(std::vector<Point>& polygon,
                            std::vector<Point>& scratch, double nx, double ny,
                            double constant);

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

  if (predicate.kind == FitnessKind::MinAspect) {
    const auto center = centroid(polygon);
    double minimum = std::numeric_limits<double>::max();
    double maximum = 0.0;
    for (const auto& point : polygon) {
      const double radius = std::hypot(point[0] - center[0], point[1] - center[1]);
      minimum = std::min(minimum, radius);
      maximum = std::max(maximum, radius);
    }
    return maximum <= 1e-6 || minimum / maximum >= predicate.args[0];
  }

  if (predicate.kind == FitnessKind::FitsSquare &&
      std::abs(polygon_area(polygon)) < predicate.args[0] * predicate.args[0])
    return false;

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
  const double size = predicate.args[0];
  const double half = size * 0.5;
  const double diagonal = std::sqrt(2.0) * half;
  const double step = std::max(2.0, size / 3.0);
  for (double cx = min_x + diagonal; cx <= max_x - diagonal; cx += step) {
    for (double cy = min_y + diagonal; cy <= max_y - diagonal; cy += step) {
      if (!point_in_polygon({cx, cy}, polygon)) continue;
      for (int sample = 0; sample < 5; ++sample) {
        const double angle = static_cast<double>(sample) / 4.0 *
                             std::numbers::pi / 4.0;
        const double cosine = std::cos(angle), sine = std::sin(angle);
        const std::array<Point, 4> corners{{
            {cx + half * (cosine - sine), cy + half * (sine + cosine)},
            {cx + half * (-cosine - sine), cy + half * (-sine + cosine)},
            {cx + half * (-cosine + sine), cy + half * (-sine - cosine)},
            {cx + half * (cosine + sine), cy + half * (sine - cosine)},
        }};
        if (std::all_of(corners.begin(), corners.end(),
                        [&](const Point& corner) {
                          return point_in_polygon(corner, polygon);
                        }))
          return true;
      }
    }
  }
  return false;
}

std::vector<std::vector<Point>> voronoi_cells(
    const std::vector<Point>& sites, const std::vector<Point>& boundary,
    const NodeExecutionContext& context) {
  std::vector<std::vector<Point>> cells;
  cells.resize(sites.size());
  std::vector<Point> scratch;
  const auto capacity = boundary.size() + sites.size();
  scratch.reserve(capacity);
  for (std::size_t i = 0; i < sites.size() && !context.cancelled(); ++i) {
    std::vector<Point> cell;
    // A convex cell can gain at most one vertex for each clipping plane. Keep
    // two reusable buffers so the all-pairs loop does not allocate a new
    // polygon for every site comparison.
    cell.reserve(capacity);
    cell.insert(cell.end(), boundary.begin(), boundary.end());
    double radius_squared = 0.0;
    const auto update_radius = [&]() {
      radius_squared = 0.0;
      for (const auto& point : cell) {
        const double dx = point[0] - sites[i][0];
        const double dy = point[1] - sites[i][1];
        radius_squared = std::max(radius_squared, dx * dx + dy * dy);
      }
    };
    update_radius();
    for (std::size_t j = 0; j < sites.size() && cell.size() >= 3; ++j) {
      if (i == j) continue;
      // Points closer to site i than site j lie on the <= side of this
      // perpendicular bisector.
      const double nx = sites[j][0] - sites[i][0];
      const double ny = sites[j][1] - sites[i][1];
      // If the other site is more than twice the cell's maximum radius from
      // this site, its bisector cannot intersect the cell (triangle
      // inequality). A small margin keeps the shortcut conservative near a
      // tangency despite floating-point rounding.
      const double site_distance_squared = nx * nx + ny * ny;
      if (site_distance_squared > radius_squared * 4.000000000004) continue;
      const double constant = (sites[j][0] * sites[j][0] + sites[j][1] * sites[j][1] -
                               sites[i][0] * sites[i][0] - sites[i][1] * sites[i][1]) * 0.5;
      if (clip_halfplane_reusing(cell, scratch, nx, ny, constant))
        update_radius();
    }
    if (cell.size() >= 3) cells[i] = std::move(cell);
  }
  return cells;
}

bool clip_halfplane_reusing(std::vector<Point>& polygon,
                            std::vector<Point>& scratch, double nx, double ny,
                            double constant) {
  if (polygon.empty()) return false;

  // Once nearby bisectors have bounded a cell, most remaining planes do not
  // intersect it. Detect that common case without copying any vertices.
  bool any_inside = false;
  bool any_outside = false;
  for (const auto& point : polygon) {
    if (point[0] * nx + point[1] * ny - constant <= kEpsilon)
      any_inside = true;
    else
      any_outside = true;
    if (any_inside && any_outside) break;
  }
  if (!any_outside) return false;
  if (!any_inside) {
    polygon.clear();
    return true;
  }

  scratch.clear();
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
        scratch.push_back({previous[0] + dx * t, previous[1] + dy * t});
      }
    }
    if (current_inside) scratch.push_back(current);
    previous = current;
    previous_inside = current_inside;
  }
  polygon.swap(scratch);
  return true;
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

#include "nodes/generators.inc"
#include "nodes/fields.inc"
#include "nodes/deformations.inc"
#include "nodes/attributes_color_fitness.inc"
#include "nodes/meshes.inc"
#include "nodes/utilities.inc"
#include "nodes/sinks.inc"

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
