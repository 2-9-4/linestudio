#include "shade/nodes.hpp"

#ifdef SHADE_HAS_CGAL
#include "shade/delaunay.hpp"
#endif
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
#include <queue>
#include <unordered_map>
#include <optional>
#include <random>
#include <span>
#include <string_view>
#include <thread>

namespace shade {
namespace {

constexpr double kEpsilon = 1e-9;
using Point = std::array<double, 2>;
double polygon_area(const std::vector<Point>& points);


#ifdef SHADE_HAS_CLIPPER2
Clipper2Lib::PathD to_clipper_path(std::span<const Point> points) {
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

// Clipper's robust polygon cleanup is essential for concave and rounded
// offsets. A convex miter offset, however, is just the intersection of each
// pair of adjacent shifted edges. Constructing that ring directly avoids
// running a complete clipping operation for every small cell.
bool try_fast_miter_offset(std::span<const Point> points, double distance,
                           bool clamp, std::array<Point, 16>& offset,
                           std::size_t& offset_count) {
  constexpr std::size_t max_stack_points = 16;
  constexpr double scale = 10000.0;  // Match InflatePaths precision below.
  constexpr double inverse_scale = 1.0 / scale;
  constexpr double max_coordinate =
      static_cast<double>(std::numeric_limits<std::int64_t>::max()) / scale;
  // The integer-scaled normals straddle Clipper's exact threshold by a few
  // ulps for nominally 60-degree corners, so leave a small equivalence band.
  constexpr double miter_cosine_limit = -0.5001;  // Miter limit 2.
  double doubled_area = 0.0;
  for (std::size_t index = 0; index < points.size(); ++index) {
    const auto& current = points[index];
    const auto& next = points[(index + 1) % points.size()];
    doubled_area += current[0] * next[1] - next[0] * current[1];
  }
  const double area = 0.5 * doubled_area;
  if (points.size() < 3 || points.size() > max_stack_points ||
      !std::isfinite(distance) || std::abs(distance) > max_coordinate ||
      std::abs(area) <= kEpsilon)
    return false;
  if (std::abs(distance) <= kEpsilon) {
    std::copy(points.begin(), points.end(), offset.begin());
    offset_count = points.size();
    return true;
  }

  std::array<Point, max_stack_points> scaled{};
  for (std::size_t index = 0; index < points.size(); ++index) {
    if (!std::isfinite(points[index][0]) || !std::isfinite(points[index][1]) ||
        std::abs(points[index][0]) > max_coordinate ||
        std::abs(points[index][1]) > max_coordinate)
      return false;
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
    const double length = std::sqrt(dx * dx + dy * dy);
    if (length <= kEpsilon) return false;
    normals[index] = {dy / length, -dx / length};
  }

  const double delta = -distance * scale;
  const double winding = area > 0.0 ? 1.0 : -1.0;
  const bool inset = distance * winding > 0.0;
  for (std::size_t index = 0; index < points.size(); ++index) {
    const auto previous = (index + points.size() - 1) % points.size();
    const auto& before = normals[previous];
    const auto& after = normals[index];
    const double sine = after[0] * before[1] - after[1] * before[0];
    const double cosine = after[0] * before[0] + after[1] * before[1];
    // These are the cases where Clipper needs concavity cleanup or a square
    // join. Leave them on the general path to preserve exact behavior.
    if ((cosine > -0.999 && sine * winding > 0.0) ||
        (cosine <= 0.999 && cosine <= miter_cosine_limit))
      return false;
    const double divisor = cosine + 1.0;
    if (std::abs(divisor) <= kEpsilon) return false;
    const double ratio = delta / divisor;
    const Point candidate{
        static_cast<double>(std::llround(
            scaled[index][0] + (before[0] + after[0]) * ratio)),
        static_cast<double>(std::llround(
            scaled[index][1] + (before[1] + after[1]) * ratio)),
    };
    if (inset) {
      // A convex inset ceases to exist once any constructed intersection falls
      // outside one of the shifted edge half-planes.
      for (std::size_t edge = 0; edge < points.size(); ++edge) {
        const auto& start = scaled[edge];
        const double signed_distance = winding *
            (-(candidate[0] - start[0]) * normals[edge][0] -
             (candidate[1] - start[1]) * normals[edge][1]);
        if (signed_distance + 1.0 < distance * winding * scale) {
          if (clamp) {
            offset_count = 0;
            return true;
          }
          return false;
        }
      }
    }
    offset[index] =
        {candidate[0] * inverse_scale, candidate[1] * inverse_scale};
  }
  offset_count = points.size();
  return true;
}
#endif

std::size_t copy_linear_path(const Geometry2D& geometry, std::size_t path,
                             std::array<Point, 16>& points) {
  const auto command_begin = geometry.path_command_offsets[path];
  const auto command_end = geometry.path_command_offsets[path + 1];
  std::size_t coordinate = geometry.path_coordinate_offsets[path];
  std::size_t count = 0;
  for (auto command = command_begin; command < command_end; ++command) {
    const auto opcode = geometry.commands[command];
    if (opcode == PathCommand::MoveTo || opcode == PathCommand::LineTo) {
      if (count == points.size()) return 0;
      points[count++] = {geometry.coordinates[coordinate],
                         geometry.coordinates[coordinate + 1]};
      coordinate += 2;
    } else if (opcode != PathCommand::Close) {
      return 0;
    }
  }
  return count;
}

void append_linear_path(Geometry2D& geometry, std::span<const Point> points,
                        std::uint32_t style_id) {
  if (points.empty()) return;
  for (std::size_t index = 0; index < points.size(); ++index) {
    geometry.commands.push_back(index == 0 ? PathCommand::MoveTo
                                            : PathCommand::LineTo);
    geometry.coordinates.push_back(points[index][0]);
    geometry.coordinates.push_back(points[index][1]);
  }
  geometry.commands.push_back(PathCommand::Close);
  geometry.path_command_offsets.push_back(
      static_cast<std::uint32_t>(geometry.commands.size()));
  geometry.path_coordinate_offsets.push_back(
      static_cast<std::uint32_t>(geometry.coordinates.size()));
  geometry.path_style_ids.push_back(style_id);
}

#ifdef SHADE_HAS_CLIPPER2
bool try_fast_triangle_offset(const std::array<Point, 3>& points,
                              double distance, std::array<Point, 3>& offset) {
  const double doubled_area =
      points[0][0] * points[1][1] - points[1][0] * points[0][1] +
      points[1][0] * points[2][1] - points[2][0] * points[1][1] +
      points[2][0] * points[0][1] - points[0][0] * points[2][1];
  if (!std::isfinite(distance) || std::abs(doubled_area) <= kEpsilon)
    return false;
  if (std::abs(distance) <= kEpsilon) {
    offset = points;
    return true;
  }
  const double winding = doubled_area > 0.0 ? 1.0 : -1.0;
  std::array<Point, 3> normals{};
  double perimeter = 0.0;
  for (std::size_t index = 0; index < points.size(); ++index) {
    const auto& current = points[index];
    const auto& next = points[(index + 1) % points.size()];
    const double dx = next[0] - current[0];
    const double dy = next[1] - current[1];
    const double length = std::sqrt(dx * dx + dy * dy);
    const double inverse_length = 1.0 / length;
    if (!std::isfinite(inverse_length)) return false;
    perimeter += length;
    normals[index] = {dy * inverse_length, -dx * inverse_length};
  }
  if (distance * winding > 0.0 &&
      distance * winding >= std::abs(doubled_area) / perimeter)
    return false;
  for (std::size_t index = 0; index < points.size(); ++index) {
    const auto& before = normals[(index + points.size() - 1) % points.size()];
    const auto& after = normals[index];
    const double sine = after[0] * before[1] - after[1] * before[0];
    const double cosine = after[0] * before[0] + after[1] * before[1];
    if ((cosine > -0.999 && sine * winding > 0.0) || cosine <= -0.5001)
      return false;
    const double ratio = -distance / (cosine + 1.0);
    offset[index] = {
        points[index][0] + (before[0] + after[0]) * ratio,
        points[index][1] + (before[1] + after[1]) * ratio,
    };
  }
  return true;
}

std::shared_ptr<Geometry2D> try_fast_packed_triangle_offset(
    const Geometry2D& source, double distance) {
  if (source.path_count() == 0 ||
      source.path_command_offsets.size() != source.path_count() + 1 ||
      source.path_coordinate_offsets.size() != source.path_count() + 1 ||
      source.path_style_ids.size() != source.path_count())
    return {};
  auto result = std::make_shared<Geometry2D>();
  result->commands = source.commands;
  result->coordinates.resize(source.coordinates.size());
  result->path_command_offsets = source.path_command_offsets;
  result->path_coordinate_offsets = source.path_coordinate_offsets;
  result->path_style_ids = source.path_style_ids;
  result->styles = source.styles;
  for (std::size_t path = 0; path < source.path_count(); ++path) {
    const auto command = source.path_command_offsets[path];
    const auto coordinate = source.path_coordinate_offsets[path];
    if (source.path_command_offsets[path + 1] != command + 4 ||
        source.path_coordinate_offsets[path + 1] != coordinate + 6 ||
        source.commands[command] != PathCommand::MoveTo ||
        source.commands[command + 1] != PathCommand::LineTo ||
        source.commands[command + 2] != PathCommand::LineTo ||
        source.commands[command + 3] != PathCommand::Close)
      return {};
    const std::array<Point, 3> points{{
        {source.coordinates[coordinate], source.coordinates[coordinate + 1]},
        {source.coordinates[coordinate + 2], source.coordinates[coordinate + 3]},
        {source.coordinates[coordinate + 4], source.coordinates[coordinate + 5]},
    }};
    std::array<Point, 3> offset{};
    if (!try_fast_triangle_offset(points, distance, offset))
      return {};
    for (std::size_t index = 0; index < points.size(); ++index) {
      result->coordinates[coordinate + index * 2] = offset[index][0];
      result->coordinates[coordinate + index * 2 + 1] = offset[index][1];
    }
  }
  return result;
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

bool inherits_canvas_dimensions(const NodeExecutionContext& context) {
  if (!has_canvas_dimensions(context.node.type) || !context.inferred_shape) return false;
  if (const auto* override_size = input<bool>(context, "override_size")) return !*override_size;
  return !boolean_parameter(context.node, "override_size", false);
}

double numeric_input(const NodeExecutionContext& context, const std::string& key,
                     double fallback) {
  const auto found = context.inputs.find(key);
  if (found != context.inputs.end()) {
    if (const auto* value = std::get_if<double>(&found->second)) return *value;
    if (const auto* value = std::get_if<std::int32_t>(&found->second)) return *value;
  }
  if ((key == "width" || key == "height") && inherits_canvas_dimensions(context))
    return key == "width" ? context.inferred_shape->width : context.inferred_shape->height;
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
  if ((key == "width" || key == "height") && inherits_canvas_dimensions(context))
    return static_cast<std::int32_t>(std::llround(
        key == "width" ? context.inferred_shape->width : context.inferred_shape->height));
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
  static const std::array<Point, 5> square_rotations = [] {
    std::array<Point, 5> rotations{};
    for (std::size_t sample = 0; sample < rotations.size(); ++sample) {
      const double angle = static_cast<double>(sample) / 4.0 *
                           std::numbers::pi / 4.0;
      rotations[sample] = {std::cos(angle), std::sin(angle)};
    }
    return rotations;
  }();
  for (double cx = min_x + diagonal; cx <= max_x - diagonal; cx += step) {
    for (double cy = min_y + diagonal; cy <= max_y - diagonal; cy += step) {
      if (!point_in_polygon({cx, cy}, polygon)) continue;
      for (const auto& rotation : square_rotations) {
        const double cosine = rotation[0], sine = rotation[1];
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

#ifdef SHADE_HAS_CGAL
class DynamicVoronoiDiagram {
 public:
  DynamicVoronoiDiagram(const std::vector<Point>& sites,
                        const std::vector<Point>& boundary)
      : sites_(sites), boundary_(boundary), active_sites_(sites.size()),
        triangulation_(sites) {
    std::iota(active_sites_.begin(), active_sites_.end(), 0);
  }

  void remove(const std::vector<std::size_t>& current_indices) {
    std::vector<bool> removed(active_sites_.size(), false);
    for (const auto index : current_indices) removed[index] = true;
    triangulation_.remove(current_indices);
    std::vector<std::size_t> retained;
    retained.reserve(active_sites_.size() - current_indices.size());
    for (std::size_t index = 0; index < active_sites_.size(); ++index) {
      if (removed[index]) continue;
      retained.push_back(active_sites_[index]);
    }
    active_sites_ = std::move(retained);
  }

  [[nodiscard]] std::vector<std::vector<std::size_t>> topology() const {
    return triangulation_.neighbors();
  }

  std::vector<std::vector<Point>> cells(
      const NodeExecutionContext& context,
      const std::vector<std::vector<std::size_t>>& neighbors) const {
    if (active_sites_.empty() || context.cancelled()) return {};
    if (active_sites_.size() == 1) return {boundary_};
    std::vector<std::vector<Point>> result(active_sites_.size());
    std::vector<Point> scratch;
    scratch.reserve(boundary_.size() + 16);
    for (std::size_t index = 0;
         index < active_sites_.size() && !context.cancelled(); ++index) {
      const auto stable_i = active_sites_[index];
      auto& cell = result[index];
      cell.reserve(boundary_.size() + neighbors[index].size());
      cell.insert(cell.end(), boundary_.begin(), boundary_.end());
      for (const auto neighbor : neighbors[index]) {
        const auto stable_j = active_sites_[neighbor];
        const double nx = sites_[stable_j][0] - sites_[stable_i][0];
        const double ny = sites_[stable_j][1] - sites_[stable_i][1];
        const double constant =
            (sites_[stable_j][0] * sites_[stable_j][0] +
             sites_[stable_j][1] * sites_[stable_j][1] -
             sites_[stable_i][0] * sites_[stable_i][0] -
             sites_[stable_i][1] * sites_[stable_i][1]) * 0.5;
        clip_halfplane_reusing(cell, scratch, nx, ny, constant);
      }
      if (cell.size() < 3) cell.clear();
    }
    return result;
  }

 private:
  std::vector<Point> sites_;
  std::vector<Point> boundary_;
  std::vector<std::size_t> active_sites_;
  DynamicDelaunay triangulation_;
};
#endif

[[maybe_unused]] std::vector<std::vector<Point>> voronoi_cells(
    const std::vector<Point>& sites, const std::vector<Point>& boundary,
    const NodeExecutionContext& context) {
  if (sites.empty() || context.cancelled()) return {};
  if (sites.size() == 1) return {boundary};
  if (sites.size() == 2) {
    const double nx = sites[1][0] - sites[0][0];
    const double ny = sites[1][1] - sites[0][1];
    const double constant =
        (sites[1][0] * sites[1][0] + sites[1][1] * sites[1][1] -
         sites[0][0] * sites[0][0] - sites[0][1] * sites[0][1]) * 0.5;
    return {clip_halfplane(boundary, nx, ny, constant),
            clip_halfplane(boundary, -nx, -ny, -constant)};
  }
  std::vector<std::vector<Point>> cells;
  cells.resize(sites.size());
  std::vector<Point> scratch;
  const auto capacity = boundary.size() + sites.size();
  scratch.reserve(capacity);
  std::vector<std::size_t> sites_by_x(sites.size());
  std::iota(sites_by_x.begin(), sites_by_x.end(), 0);
  std::sort(sites_by_x.begin(), sites_by_x.end(), [&](const auto a, const auto b) {
    if (sites[a][0] != sites[b][0]) return sites[a][0] < sites[b][0];
    return a < b;
  });
  const double typical_spacing = std::sqrt(
      std::abs(polygon_area(boundary)) / std::max<std::size_t>(sites.size(), 1));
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
    std::vector<std::size_t> candidates;
    candidates.reserve(64);
    std::vector<std::size_t> relevant;
    relevant.reserve(16);
    double search_radius = std::max(typical_spacing * 3.0, kEpsilon);
    for (;;) {
      candidates.clear();
      const double search_radius_squared = search_radius * search_radius;
      const auto first = std::lower_bound(
          sites_by_x.begin(), sites_by_x.end(), sites[i][0] - search_radius,
          [&](const auto index, const double x) { return sites[index][0] < x; });
      for (auto candidate = first; candidate != sites_by_x.end(); ++candidate) {
        const auto j = *candidate;
        const double dx = sites[j][0] - sites[i][0];
        if (dx > search_radius) break;
        if (i == j) continue;
        const double dy = sites[j][1] - sites[i][1];
        if (dx * dx + dy * dy <= search_radius_squared * 1.000000000001)
          candidates.push_back(j);
      }
      std::sort(candidates.begin(), candidates.end(), [&](const auto a, const auto b) {
        const double adx = sites[a][0] - sites[i][0];
        const double ady = sites[a][1] - sites[i][1];
        const double bdx = sites[b][0] - sites[i][0];
        const double bdy = sites[b][1] - sites[i][1];
        const double a_distance = adx * adx + ady * ady;
        const double b_distance = bdx * bdx + bdy * bdy;
        return a_distance != b_distance ? a_distance < b_distance : a < b;
      });

      // Nearest-first clipping quickly produces a tight radius and proves
      // that most candidates cannot contribute an edge.
      cell.clear();
      cell.insert(cell.end(), boundary.begin(), boundary.end());
      update_radius();
      relevant.clear();
      for (const auto j : candidates) {
        const double nx = sites[j][0] - sites[i][0];
        const double ny = sites[j][1] - sites[i][1];
        if (nx * nx + ny * ny > radius_squared * 4.000000000004) break;
        relevant.push_back(j);
        const double constant =
            (sites[j][0] * sites[j][0] + sites[j][1] * sites[j][1] -
             sites[i][0] * sites[i][0] - sites[i][1] * sites[i][1]) * 0.5;
        if (clip_halfplane_reusing(cell, scratch, nx, ny, constant))
          update_radius();
      }

      // Every omitted site is farther away than search_radius. If that is at
      // least twice the cell radius, none of their bisectors can intersect it.
      if (search_radius_squared >= radius_squared * 4.000000000004) {
        // Reapply the small relevant set in original site order to retain the
        // byte-stable geometry of the all-pairs implementation.
        std::sort(relevant.begin(), relevant.end());
        cell.clear();
        cell.insert(cell.end(), boundary.begin(), boundary.end());
        for (const auto j : relevant) {
          const double nx = sites[j][0] - sites[i][0];
          const double ny = sites[j][1] - sites[i][1];
          const double constant =
              (sites[j][0] * sites[j][0] + sites[j][1] * sites[j][1] -
               sites[i][0] * sites[i][0] - sites[i][1] * sites[i][1]) * 0.5;
          clip_halfplane_reusing(cell, scratch, nx, ny, constant);
        }
        break;
      }
      search_radius = std::sqrt(radius_squared) * 2.000000000002;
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
  const auto raster_offset = static_cast<std::int32_t>(target.rasters.size());
  target.rasters.insert(target.rasters.end(), source.rasters.begin(), source.rasters.end());
  if (!target.shape) target.shape = source.shape;
  for (auto instruction : source.instructions) {
    if (instruction.lhs >= 0) instruction.lhs += offset;
    if (instruction.rhs >= 0) instruction.rhs += offset;
    if (instruction.raster >= 0) instruction.raster += raster_offset;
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
  result->shape = a.shape ? a.shape : b.shape;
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
#include "nodes/particles.inc"
#include "nodes/meshes.inc"
#include "nodes/utilities.inc"
#include "nodes/rotary_output.inc"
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
  NodeResult result;
  if (type.starts_with("generate/")) result = execute_generator(context);
  else if (type.starts_with("gradient/") && type != "gradient/Preview") result = execute_field_node(context);
  else if (type.starts_with("particle/")) result = execute_particle_node(context);
  else if (type.starts_with("deform/")) result = execute_geometry_transform(context);
  else if (type.starts_with("color/") || type.starts_with("attribute/")) result = execute_color_attribute(context);
  else if (type.starts_with("fitness/")) result = execute_fitness(context);
  else if (type.starts_with("3d/") && type != "3d/Viewer3D") result = execute_mesh(context);
  else if (type.starts_with("util/")) result = execute_utility(context);
  else if (type == "output/RotaryToolpath") result = execute_rotary_output(context);
  else if (type == "svg/SVGOutput" || type == "output/GradientPNG" ||
           type == "gradient/Preview" || type == "3d/Viewer3D") result = execute_sink(context);
  else return {{}, {node_error(context.node, "node.unimplemented", "Node is not implemented: " + type)}};

  // These primitives specify object dimensions, not a canvas. A synthetic
  // default canvas would override the real canvas when combining geometry.
  const bool has_geometry_input = std::any_of(context.inputs.begin(), context.inputs.end(),
      [](const auto& entry) { return std::holds_alternative<GeometryPtr>(entry.second); });
  if (!context.inferred_shape && !has_canvas_dimensions(type) &&
      (has_geometry_input || type == "generate/Circle" || type == "generate/SolidRectangle"))
    return result;
  CanvasShape output_shape = context.inferred_shape.value_or(CanvasShape{});
  if (has_canvas_dimensions(type)) {
    output_shape.width = numeric_input(context, "width", 900.0);
    output_shape.height = numeric_input(context, "height", 700.0);
  }
  if (type == "particle/Distribute") {
    const auto source = geometry_input(context);
    if (source && source->shape) output_shape = *source->shape;
  }
  for (auto& [_, value] : result.outputs) {
    if (auto* geometry = std::get_if<GeometryPtr>(&value); geometry && *geometry) {
      if ((*geometry)->shape && !has_canvas_dimensions(type)) continue;
      if ((*geometry)->shape == output_shape) continue;
      auto copy = std::make_shared<Geometry2D>(**geometry);
      copy->shape = output_shape;
      *geometry = std::const_pointer_cast<const Geometry2D>(copy);
    } else if (auto* field = std::get_if<FieldPtr>(&value); field && *field) {
      if ((*field)->shape) continue;
      auto copy = std::make_shared<ScalarField2D>(**field);
      copy->shape = output_shape;
      *field = std::const_pointer_cast<const ScalarField2D>(copy);
    } else if (auto* image = std::get_if<ImagePtr>(&value); image && *image) {
      if ((*image)->shape == output_shape) continue;
      auto copy = std::make_shared<ImageRGBA8>(**image);
      copy->shape = output_shape;
      *image = std::const_pointer_cast<const ImageRGBA8>(copy);
    }
  }
  return result;
}

}  // namespace shade
