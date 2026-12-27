#include "shade/value.hpp"
#include "shade/field_math.hpp"

#include <algorithm>
#include <cmath>
#include <iomanip>
#include <limits>
#include <sstream>
#include <stdexcept>

namespace shade {
namespace {

constexpr double kPi = 3.14159265358979323846;

std::size_t coordinate_count(PathCommand command) {
  switch (command) {
    case PathCommand::MoveTo:
    case PathCommand::LineTo:
      return 2;
    case PathCommand::QuadraticTo:
      return 4;
    case PathCommand::CubicTo:
      return 6;
    case PathCommand::ArcTo:
      return 7;
    case PathCommand::Close:
      return 0;
  }
  return 0;
}

double clamp01(double value) { return std::clamp(value, 0.0, 1.0); }

std::uint32_t hash_u32(std::uint32_t value) {
  value ^= value >> 16U;
  value *= 0x7feb352dU;
  value ^= value >> 15U;
  value *= 0x846ca68bU;
  value ^= value >> 16U;
  return value;
}

double random_gradient(std::int32_t ix, std::int32_t iy, std::int32_t iz,
                       std::int32_t seed, double dx, double dy, double dz) {
  auto bits = hash_u32(static_cast<std::uint32_t>(ix) * 0x9e3779b9U ^
                       static_cast<std::uint32_t>(iy) * 0x85ebca6bU ^
                       static_cast<std::uint32_t>(iz) * 0xc2b2ae35U ^
                       static_cast<std::uint32_t>(seed));
  struct CachedGradient {
    std::uint32_t bits{0};
    double gx{0.0};
    double gy{0.0};
    double gz{0.0};
    bool valid{false};
  };
  thread_local std::array<CachedGradient, 1024> cache{};
  auto& gradient = cache[bits & (cache.size() - 1)];
  if (!gradient.valid || gradient.bits != bits) {
    const double angle =
        (static_cast<double>(bits & 0xffffU) / 65535.0) * (2.0 * kPi);
    const double gz =
        static_cast<double>((bits >> 16U) & 0xffU) / 127.5 - 1.0;
    const double radius = std::sqrt(std::max(0.0, 1.0 - gz * gz));
    gradient = {bits, std::cos(angle) * radius,
                std::sin(angle) * radius, gz, true};
  }
  return gradient.gx * dx + gradient.gy * dy + gradient.gz * dz;
}

double fade(double value) {
  return value * value * value * (value * (value * 6.0 - 15.0) + 10.0);
}

double lerp(double a, double b, double t) { return a + (b - a) * t; }

double perlin(double x, double y, double z, std::int32_t seed) {
  const auto x0 = static_cast<std::int32_t>(std::floor(x));
  const auto y0 = static_cast<std::int32_t>(std::floor(y));
  const auto z0 = static_cast<std::int32_t>(std::floor(z));
  const double fx = x - std::floor(x);
  const double fy = y - std::floor(y);
  const double fz = z - std::floor(z);
  const double u = fade(fx);
  const double v = fade(fy);
  const double w = fade(fz);

  double corners[2][2][2]{};
  for (int dz = 0; dz < 2; ++dz) {
    for (int dy = 0; dy < 2; ++dy) {
      for (int dx = 0; dx < 2; ++dx) {
        corners[dz][dy][dx] = random_gradient(
            x0 + dx, y0 + dy, z0 + dz, seed, fx - dx, fy - dy, fz - dz);
      }
    }
  }
  const double bottom0 = lerp(corners[0][0][0], corners[0][0][1], u);
  const double bottom1 = lerp(corners[0][1][0], corners[0][1][1], u);
  const double top0 = lerp(corners[1][0][0], corners[1][0][1], u);
  const double top1 = lerp(corners[1][1][0], corners[1][1][1], u);
  return lerp(lerp(bottom0, bottom1, v), lerp(top0, top1, v), w);
}

}  // namespace

ColorRGBA ColorRGBA::parse(const std::string& value) {
  if (value == "none" || value == "transparent") return {0, 0, 0, 0};
  if (value.size() != 7 && value.size() != 9) return {0, 0, 0, 255};
  try {
    const auto parse_byte = [&](std::size_t offset) {
      return static_cast<std::uint8_t>(
          std::stoul(value.substr(offset, 2), nullptr, 16));
    };
    return {parse_byte(1), parse_byte(3), parse_byte(5),
            value.size() == 9 ? parse_byte(7) : std::uint8_t{255}};
  } catch (...) {
    return {0, 0, 0, 255};
  }
}

std::string ColorRGBA::to_hex() const {
  std::ostringstream out;
  out << '#' << std::hex << std::setfill('0') << std::setw(2)
      << static_cast<int>(r) << std::setw(2) << static_cast<int>(g)
      << std::setw(2) << static_cast<int>(b);
  if (a != 255) out << std::setw(2) << static_cast<int>(a);
  return out.str();
}

std::size_t Geometry2D::path_count() const noexcept {
  return path_command_offsets.empty() ? 0 : path_command_offsets.size() - 1;
}

std::size_t Geometry2D::byte_size() const noexcept {
  return commands.size() * sizeof(PathCommand) +
         coordinates.size() * sizeof(double) +
         path_command_offsets.size() * sizeof(std::uint32_t) +
         path_coordinate_offsets.size() * sizeof(std::uint32_t) +
         path_style_ids.size() * sizeof(std::uint32_t) +
         styles.size() * sizeof(PathStyle);
}

void Geometry2D::add_polyline(
    const std::vector<std::array<double, 2>>& points, bool closed,
    const PathStyle& style) {
  if (points.empty()) return;
  std::uint32_t style_id = 0;
  auto found = std::find(styles.begin(), styles.end(), style);
  if (found == styles.end()) {
    style_id = static_cast<std::uint32_t>(styles.size());
    styles.push_back(style);
  } else {
    style_id = static_cast<std::uint32_t>(std::distance(styles.begin(), found));
  }
  commands.push_back(PathCommand::MoveTo);
  coordinates.insert(coordinates.end(), {points.front()[0], points.front()[1]});
  for (std::size_t i = 1; i < points.size(); ++i) {
    commands.push_back(PathCommand::LineTo);
    coordinates.insert(coordinates.end(), {points[i][0], points[i][1]});
  }
  if (closed) commands.push_back(PathCommand::Close);
  path_command_offsets.push_back(static_cast<std::uint32_t>(commands.size()));
  path_coordinate_offsets.push_back(
      static_cast<std::uint32_t>(coordinates.size()));
  path_style_ids.push_back(style_id);
}

void Geometry2D::append(const Geometry2D& other) {
  const std::uint32_t command_base = static_cast<std::uint32_t>(commands.size());
  const std::uint32_t coordinate_base =
      static_cast<std::uint32_t>(coordinates.size());
  const std::uint32_t style_base = static_cast<std::uint32_t>(styles.size());
  commands.insert(commands.end(), other.commands.begin(), other.commands.end());
  coordinates.insert(coordinates.end(), other.coordinates.begin(),
                     other.coordinates.end());
  styles.insert(styles.end(), other.styles.begin(), other.styles.end());
  for (std::size_t i = 1; i < other.path_command_offsets.size(); ++i) {
    path_command_offsets.push_back(command_base + other.path_command_offsets[i]);
    path_coordinate_offsets.push_back(coordinate_base +
                                      other.path_coordinate_offsets[i]);
  }
  for (auto id : other.path_style_ids) path_style_ids.push_back(style_base + id);
}

std::vector<std::array<double, 2>> Geometry2D::path_points(
    std::size_t path_index, std::size_t curve_steps) const {
  if (path_index >= path_count()) return {};
  std::vector<std::array<double, 2>> result;
  std::size_t coord = path_coordinate_offsets[path_index];
  const auto begin = path_command_offsets[path_index];
  const auto end = path_command_offsets[path_index + 1];
  std::array<double, 2> current{};
  for (std::size_t command_index = begin; command_index < end; ++command_index) {
    const auto command = commands[command_index];
    if (command == PathCommand::MoveTo || command == PathCommand::LineTo) {
      current = {coordinates[coord], coordinates[coord + 1]};
      result.push_back(current);
    } else if (command == PathCommand::QuadraticTo) {
      const std::array<double, 2> control{coordinates[coord], coordinates[coord + 1]};
      const std::array<double, 2> target{coordinates[coord + 2], coordinates[coord + 3]};
      for (std::size_t step = 1; step <= curve_steps; ++step) {
        const double t = static_cast<double>(step) / static_cast<double>(curve_steps);
        const double inv = 1.0 - t;
        result.push_back({inv * inv * current[0] + 2.0 * inv * t * control[0] + t * t * target[0],
                          inv * inv * current[1] + 2.0 * inv * t * control[1] + t * t * target[1]});
      }
      current = target;
    } else if (command == PathCommand::CubicTo) {
      const std::array<double, 2> c1{coordinates[coord], coordinates[coord + 1]};
      const std::array<double, 2> c2{coordinates[coord + 2], coordinates[coord + 3]};
      const std::array<double, 2> target{coordinates[coord + 4], coordinates[coord + 5]};
      for (std::size_t step = 1; step <= curve_steps; ++step) {
        const double t = static_cast<double>(step) / static_cast<double>(curve_steps);
        const double inv = 1.0 - t;
        result.push_back({inv * inv * inv * current[0] + 3.0 * inv * inv * t * c1[0] +
                              3.0 * inv * t * t * c2[0] + t * t * t * target[0],
                          inv * inv * inv * current[1] + 3.0 * inv * inv * t * c1[1] +
                              3.0 * inv * t * t * c2[1] + t * t * t * target[1]});
      }
      current = target;
    } else if (command == PathCommand::ArcTo) {
      const double rx_input = std::abs(coordinates[coord]);
      const double ry_input = std::abs(coordinates[coord + 1]);
      const double rotation = coordinates[coord + 2] * kPi / 180.0;
      const bool large_arc = coordinates[coord + 3] != 0.0;
      const bool sweep = coordinates[coord + 4] != 0.0;
      const std::array<double, 2> target{coordinates[coord + 5],
                                         coordinates[coord + 6]};
      if (rx_input <= 1e-12 || ry_input <= 1e-12 ||
          (std::abs(current[0] - target[0]) <= 1e-12 &&
           std::abs(current[1] - target[1]) <= 1e-12)) {
        current = target;
        result.push_back(current);
        coord += coordinate_count(command);
        continue;
      }

      const double cos_rotation = std::cos(rotation);
      const double sin_rotation = std::sin(rotation);
      const double half_dx = (current[0] - target[0]) * 0.5;
      const double half_dy = (current[1] - target[1]) * 0.5;
      const double x_prime = cos_rotation * half_dx + sin_rotation * half_dy;
      const double y_prime = -sin_rotation * half_dx + cos_rotation * half_dy;
      double rx = rx_input;
      double ry = ry_input;
      const double radii_scale = x_prime * x_prime / (rx * rx) +
                                 y_prime * y_prime / (ry * ry);
      if (radii_scale > 1.0) {
        const double scale = std::sqrt(radii_scale);
        rx *= scale;
        ry *= scale;
      }
      const double rx2 = rx * rx;
      const double ry2 = ry * ry;
      const double xp2 = x_prime * x_prime;
      const double yp2 = y_prime * y_prime;
      const double denominator = rx2 * yp2 + ry2 * xp2;
      const double numerator = std::max(0.0, rx2 * ry2 - denominator);
      const double sign = large_arc == sweep ? -1.0 : 1.0;
      const double coefficient = denominator > 1e-24
          ? sign * std::sqrt(numerator / denominator) : 0.0;
      const double center_x_prime = coefficient * rx * y_prime / ry;
      const double center_y_prime = -coefficient * ry * x_prime / rx;
      const double center_x = cos_rotation * center_x_prime -
                              sin_rotation * center_y_prime +
                              (current[0] + target[0]) * 0.5;
      const double center_y = sin_rotation * center_x_prime +
                              cos_rotation * center_y_prime +
                              (current[1] + target[1]) * 0.5;
      const double ux = (x_prime - center_x_prime) / rx;
      const double uy = (y_prime - center_y_prime) / ry;
      const double vx = (-x_prime - center_x_prime) / rx;
      const double vy = (-y_prime - center_y_prime) / ry;
      const double start_angle = std::atan2(uy, ux);
      double delta_angle = std::atan2(ux * vy - uy * vx,
                                      ux * vx + uy * vy);
      if (!sweep && delta_angle > 0.0) delta_angle -= 2.0 * kPi;
      if (sweep && delta_angle < 0.0) delta_angle += 2.0 * kPi;
      const auto steps = std::max<std::size_t>(
          1, static_cast<std::size_t>(std::ceil(
                 curve_steps * std::abs(delta_angle) / (2.0 * kPi))));
      for (std::size_t step = 1; step <= steps; ++step) {
        const double angle = start_angle +
            delta_angle * static_cast<double>(step) / static_cast<double>(steps);
        const double x = rx * std::cos(angle);
        const double y = ry * std::sin(angle);
        result.push_back({center_x + cos_rotation * x - sin_rotation * y,
                          center_y + sin_rotation * x + cos_rotation * y});
      }
      current = target;
    }
    coord += coordinate_count(command);
  }
  return result;
}

bool Geometry2D::path_closed(std::size_t path_index) const {
  if (path_index >= path_count()) return false;
  const auto end = path_command_offsets[path_index + 1];
  return end > path_command_offsets[path_index] && commands[end - 1] == PathCommand::Close;
}

const PathStyle& Geometry2D::path_style(std::size_t path_index) const {
  static const PathStyle fallback{};
  if (path_index >= path_count() || path_index >= path_style_ids.size()) return fallback;
  const auto id = path_style_ids[path_index];
  return id < styles.size() ? styles[id] : fallback;
}

double SurfaceDomain::radius(double y) const noexcept {
  return std::lerp(radius_start, radius_end, std::clamp(y / height, 0.0, 1.0));
}

std::array<double, 3> SurfaceDomain::position(double x, double y) const noexcept {
  const double theta = 2.0 * kPi * std::remainder(x, width) / width +
                       phase_degrees * kPi / 180.0;
  const double r = radius(y);
  return {r * std::cos(theta) + translation[0],
          r * std::sin(theta) + translation[1],
          y / height * axial_length + translation[2]};
}

double ScalarField2D::sample(double x, double y, double /*z*/) const {
  if (root < 0 || static_cast<std::size_t>(root) >= instructions.size()) return 0.5;
  const auto raster_sample = [&](const FieldInstruction& instruction,
                                 double sample_x, double sample_y) {
    if (instruction.raster < 0 || static_cast<std::size_t>(instruction.raster) >= rasters.size()) return 0.0;
    const auto& raster = rasters[static_cast<std::size_t>(instruction.raster)];
    const auto& args = instruction.args;
    if (raster.width == 0 || raster.height == 0 || raster.values.size() !=
        static_cast<std::size_t>(raster.width) * raster.height) return 0.0;
    const double image_x = clamp01(sample_x / std::max(1e-12, args[0])) * (raster.width - 1);
    const double image_y = clamp01(sample_y / std::max(1e-12, args[1])) * (raster.height - 1);
    const auto x0 = static_cast<std::uint32_t>(std::floor(image_x));
    const auto y0 = static_cast<std::uint32_t>(std::floor(image_y));
    const auto x1 = std::min(x0 + 1, raster.width - 1);
    const auto y1 = std::min(y0 + 1, raster.height - 1);
    const double tx = image_x - x0, ty = image_y - y0;
    const auto at = [&](std::uint32_t px, std::uint32_t py) {
      return raster.values[static_cast<std::size_t>(py) * raster.width + px] / 255.0;
    };
    const double top = at(x0, y0) * (1.0 - tx) + at(x1, y0) * tx;
    const double bottom = at(x0, y1) * (1.0 - tx) + at(x1, y1) * tx;
    return top * (1.0 - ty) + bottom * ty;
  };
  const auto surface_sample = [](const FieldInstruction& instruction, double sx, double sy) {
    if (!instruction.surface) return 0.5;
    const auto& s = *instruction.surface;
    const auto& a = instruction.args;
    if (instruction.opcode == FieldOpcode::SurfaceRadius)
      return s.radius(sy) / std::max(s.radius_start, s.radius_end);
    const auto p = s.position(sx + a[6], sy);
    const double scale = std::max(1e-9, a[1]);
    const int octaves = std::clamp(static_cast<int>(a[2]), 1, 12);
    double amplitude = 1.0, frequency = 1.0, total = 0.0, weights = 0.0;
    for (int i = 0; i < octaves; ++i) {
      const double px = (p[0] + a[5]) / scale * frequency;
      const double py = p[1] / scale * frequency;
      const double pz = (p[2] + a[7]) / scale * frequency;
      if (!std::isfinite(px) || !std::isfinite(py) || !std::isfinite(pz) ||
          std::max({std::abs(px), std::abs(py), std::abs(pz)}) > 1e8) break;
      total += perlin(px, py, pz, static_cast<std::int32_t>(a[0])) * amplitude;
      weights += amplitude;
      amplitude *= a[3];
      frequency *= a[4];
    }
    return clamp01(0.5 + 0.5 * (weights > 0.0 ? total / weights : 0.0));
  };
  // Coordinate offsets need to resample their source at another position.
  // Evaluate the expression recursively only when one is present; ordinary
  // fields keep the allocation-free linear evaluator below.
  if (std::any_of(instructions.begin(), instructions.end(), [](const auto& instruction) {
        return instruction.opcode == FieldOpcode::Offset ||
               instruction.opcode == FieldOpcode::Neighborhood;
      })) {
    auto evaluate = [&](auto&& self, std::int32_t index, double sample_x, double sample_y) -> double {
      const auto& instruction = instructions[static_cast<std::size_t>(index)];
      const auto& a = instruction.args;
      const auto lhs = instruction.lhs >= 0 ? self(self, instruction.lhs, sample_x, sample_y) : 0.0;
      const auto rhs = instruction.rhs >= 0 ? self(self, instruction.rhs, sample_x, sample_y) : 0.0;
      switch (instruction.opcode) {
        case FieldOpcode::Constant: return a[0];
        case FieldOpcode::RasterSample: return raster_sample(instruction, sample_x, sample_y);
        case FieldOpcode::LinearY: return a[1] == a[0] ? 0.0 : clamp01((sample_y - a[0]) / (a[1] - a[0]));
        case FieldOpcode::Radial: return a[2] <= 0.0 ? 0.0 : clamp01(std::hypot(sample_x - a[0], sample_y - a[1]) / a[2]);
        case FieldOpcode::SurfacePerlin:
        case FieldOpcode::SurfaceRadius: return surface_sample(instruction, sample_x, sample_y);
        case FieldOpcode::Perlin2D:
        case FieldOpcode::Perlin3D: {
          const double scale = std::max(1e-9, a[1]); const int octaves = std::max(1, static_cast<int>(a[2]));
          double amplitude = 1.0, frequency = 1.0, total = 0.0, weights = 0.0;
          for (int octave = 0; octave < octaves; ++octave) {
            total += perlin(sample_x / scale * frequency, sample_y / scale * frequency,
                            instruction.opcode == FieldOpcode::Perlin3D ? a[5] * frequency : 0.0,
                            static_cast<std::int32_t>(a[0])) * amplitude;
            weights += amplitude; amplitude *= a[3]; frequency *= a[4];
          }
          return clamp01(0.5 + 0.5 * (weights > 0.0 ? total / weights : 0.0));
        }
        case FieldOpcode::Flame: {
          const double scale = std::max(1e-9, a[1]), stretch = std::max(1e-9, a[5]);
          const int octaves = std::max(1, static_cast<int>(a[2]));
          double amplitude = 1.0, frequency = 1.0, total = 0.0, weights = 0.0;
          for (int octave = 0; octave < octaves; ++octave) {
            total += perlin(sample_x / scale * frequency, (sample_y - a[6]) / (scale * stretch) * frequency,
                            a[7] * frequency, static_cast<std::int32_t>(a[0])) * amplitude;
            weights += amplitude; amplitude *= a[3]; frequency *= a[4];
          }
          return 1.0 - clamp01(std::abs(weights > 0.0 ? total / weights : 0.0) * 2.0);
        }
        case FieldOpcode::Gamma:
          return a[0] == 1.0 ? clamp01(lhs) : std::pow(clamp01(lhs), a[0]);
        case FieldOpcode::Log: return clamp01(a[1] * std::log(1.0 + std::max(0.0, lhs)) / std::log(std::max(1.000001, a[0])));
        case FieldOpcode::Invert: return 1.0 - lhs;
        case FieldOpcode::Sine: return clamp01(0.5 + 0.5 * std::sin(lhs * a[0] + a[1]));
        case FieldOpcode::Add: return lhs + rhs;
        case FieldOpcode::Subtract: return lhs - rhs;
        case FieldOpcode::Multiply: return lhs * rhs;
        case FieldOpcode::Divide: return std::abs(rhs) < 1e-12 ? 0.0 : lhs / rhs;
        case FieldOpcode::Min: return std::min(lhs, rhs);
        case FieldOpcode::Max: return std::max(lhs, rhs);
        case FieldOpcode::Math: {
          const auto third = instruction.third >= 0 ? self(self, instruction.third, sample_x, sample_y) : 0.0;
          return evaluate_field_math(static_cast<FieldMathOperation>(a[0]), lhs, rhs, third, a[1] != 0.0);
        }
        case FieldOpcode::Offset: return self(self, instruction.lhs, sample_x - a[0], sample_y - a[1]);
        case FieldOpcode::Quantize: { const auto levels = std::max(2.0, std::round(a[0])); return std::round(clamp01(lhs) * (levels - 1.0)) / (levels - 1.0); }
        case FieldOpcode::Remap: return std::abs(a[1] - a[0]) < 1e-12 ? a[2] : a[2] + ((lhs - a[0]) / (a[1] - a[0])) * (a[3] - a[2]);
        case FieldOpcode::Neighborhood: {
          const double radius = std::max(1e-6, a[1]);
          const auto sample = [&](int dx, int dy) {
            return self(self, instruction.lhs, sample_x + dx * radius,
                        sample_y + dy * radius);
          };
          if (a[0] == 0.0 || a[0] == 1.0) {
            double blurred = 0.0;
            for (int dy = -1; dy <= 1; ++dy)
              for (int dx = -1; dx <= 1; ++dx)
                blurred += sample(dx, dy) * ((dx == 0 ? 2.0 : 1.0) * (dy == 0 ? 2.0 : 1.0));
            blurred /= 16.0;
            return a[0] == 0.0 ? blurred : clamp01(lhs + a[2] * (lhs - blurred));
          }
          if (a[0] == 2.0) {
            const double tl = sample(-1, -1), tc = sample(0, -1), tr = sample(1, -1);
            const double ml = sample(-1, 0),                    mr = sample(1, 0);
            const double bl = sample(-1, 1), bc = sample(0, 1), br = sample(1, 1);
            const double gx = (tr + 2.0 * mr + br - tl - 2.0 * ml - bl) / 4.0;
            const double gy = (bl + 2.0 * bc + br - tl - 2.0 * tc - tr) / 4.0;
            return clamp01(std::hypot(gx, gy) * a[2]);
          }
          if (a[0] == 3.0) {
            const double response = sample(0, -1) + sample(-1, 0) +
                sample(1, 0) + sample(0, 1) - 4.0 * lhs;
            return clamp01(0.5 + response * a[2]);
          }
          double sum = 0.0, sum_squares = 0.0;
          for (int dy = -2; dy <= 2; ++dy) {
            for (int dx = -2; dx <= 2; ++dx) {
              const double value = sample(dx, dy);
              sum += value;
              sum_squares += value * value;
            }
          }
          const double mean = sum / 25.0;
          const double deviation = std::sqrt(std::max(1e-8, sum_squares / 25.0 - mean * mean));
          return clamp01(0.5 + (lhs - mean) * a[2] / (2.0 * deviation));
        }
      }
      return 0.0;
    };
    return evaluate(evaluate, root, x, y);
  }
  // Field sampling is commonly performed once per path (for example by
  // gradient Offset). Reuse per-thread scratch storage instead of allocating
  // and freeing an instruction array for every sample.
  thread_local std::vector<double> values;
  values.resize(instructions.size());
  for (std::size_t index = 0; index < instructions.size(); ++index) {
    const auto& instruction = instructions[index];
    const auto lhs = instruction.lhs >= 0 ? values[static_cast<std::size_t>(instruction.lhs)] : 0.0;
    const auto rhs = instruction.rhs >= 0 ? values[static_cast<std::size_t>(instruction.rhs)] : 0.0;
    const auto& a = instruction.args;
    switch (instruction.opcode) {
      case FieldOpcode::Constant: values[index] = a[0]; break;
      case FieldOpcode::RasterSample: values[index] = raster_sample(instruction, x, y); break;
      case FieldOpcode::LinearY:
        values[index] = a[1] == a[0] ? 0.0 : clamp01((y - a[0]) / (a[1] - a[0]));
        break;
      case FieldOpcode::Radial:
        values[index] = a[2] <= 0.0 ? 0.0 : clamp01(std::hypot(x - a[0], y - a[1]) / a[2]);
        break;
      case FieldOpcode::SurfacePerlin:
      case FieldOpcode::SurfaceRadius:
        values[index] = surface_sample(instruction, x, y);
        break;
      case FieldOpcode::Perlin2D:
      case FieldOpcode::Perlin3D: {
        const double scale = std::max(1e-9, a[1]);
        const int octaves = std::max(1, static_cast<int>(a[2]));
        double amplitude = 1.0;
        double frequency = 1.0;
        double total = 0.0;
        double weights = 0.0;
        for (int octave = 0; octave < octaves; ++octave) {
          total += perlin(x / scale * frequency, y / scale * frequency,
                          instruction.opcode == FieldOpcode::Perlin3D ? a[5] * frequency : 0.0,
                          static_cast<std::int32_t>(a[0])) * amplitude;
          weights += amplitude;
          amplitude *= a[3];
          frequency *= a[4];
        }
        values[index] = clamp01(0.5 + 0.5 * (weights > 0.0 ? total / weights : 0.0));
        break;
      }
      case FieldOpcode::Flame: {
        const double scale = std::max(1e-9, a[1]);
        const double stretch = std::max(1e-9, a[5]);
        const int octaves = std::max(1, static_cast<int>(a[2]));
        double amplitude = 1.0;
        double frequency = 1.0;
        double total = 0.0;
        double weights = 0.0;
        for (int octave = 0; octave < octaves; ++octave) {
          total += perlin(x / scale * frequency,
                          (y - a[6]) / (scale * stretch) * frequency,
                          a[7] * frequency,
                          static_cast<std::int32_t>(a[0])) * amplitude;
          weights += amplitude;
          amplitude *= a[3];
          frequency *= a[4];
        }
        const double billow = std::abs(weights > 0.0 ? total / weights : 0.0);
        values[index] = 1.0 - clamp01(billow * 2.0);
        break;
      }
      case FieldOpcode::Gamma:
        values[index] = a[0] == 1.0
            ? clamp01(lhs) : std::pow(clamp01(lhs), a[0]);
        break;
      case FieldOpcode::Log:
        values[index] = clamp01(a[1] * std::log(1.0 + std::max(0.0, lhs)) /
                                std::log(std::max(1.000001, a[0])));
        break;
      case FieldOpcode::Invert: values[index] = 1.0 - lhs; break;
      case FieldOpcode::Sine: values[index] = clamp01(0.5 + 0.5 * std::sin(lhs * a[0] + a[1])); break;
      case FieldOpcode::Add: values[index] = lhs + rhs; break;
      case FieldOpcode::Subtract: values[index] = lhs - rhs; break;
      case FieldOpcode::Multiply: values[index] = lhs * rhs; break;
      case FieldOpcode::Divide: values[index] = std::abs(rhs) < 1e-12 ? 0.0 : lhs / rhs; break;
      case FieldOpcode::Min: values[index] = std::min(lhs, rhs); break;
      case FieldOpcode::Max: values[index] = std::max(lhs, rhs); break;
      case FieldOpcode::Math: {
        const auto third = instruction.third >= 0 ? values[static_cast<std::size_t>(instruction.third)] : 0.0;
        values[index] = evaluate_field_math(static_cast<FieldMathOperation>(a[0]), lhs, rhs, third, a[1] != 0.0);
        break;
      }
      case FieldOpcode::Offset: values[index] = lhs; break;
      case FieldOpcode::Quantize: {
        const auto levels = std::max(2.0, std::round(a[0]));
        values[index] = std::round(clamp01(lhs) * (levels - 1.0)) / (levels - 1.0);
        break;
      }
      case FieldOpcode::Remap:
        values[index] = std::abs(a[1] - a[0]) < 1e-12 ? a[2] :
            a[2] + ((lhs - a[0]) / (a[1] - a[0])) * (a[3] - a[2]);
        break;
      case FieldOpcode::Neighborhood:
        values[index] = lhs;
        break;  // Evaluated by the recursive path above.
    }
  }
  return values[static_cast<std::size_t>(root)];
}

std::size_t ScalarField2D::byte_size() const noexcept {
  std::size_t size = instructions.size() * sizeof(FieldInstruction);
  for (const auto& raster : rasters) size += raster.values.size();
  return size;
}

std::size_t Mesh3D::byte_size() const noexcept {
  return positions.size() * sizeof(float) + normals.size() * sizeof(float) +
         indices.size() * sizeof(std::uint32_t) +
         material_ids.size() * sizeof(std::uint32_t) +
         materials.size() * sizeof(ColorRGBA);
}

ValueType value_type(const Value& value) noexcept {
  return static_cast<ValueType>(value.index());
}

std::string value_type_name(ValueType type) {
  static constexpr const char* names[] = {
      "None", "Float64", "Int32", "Bool", "String", "Color",
      "Geometry2D", "ScalarField2D", "AttributeArray", "Histogram",
      "FitnessPredicate", "Mesh3D", "ImageRGBA8", "Artifact", "Generic",
      "FieldOrAttribute"};
  const auto index = static_cast<std::size_t>(type);
  return index < std::size(names) ? names[index] : "Unknown";
}

std::size_t value_byte_size(const Value& value) noexcept {
  return std::visit([](const auto& item) -> std::size_t {
    using T = std::decay_t<decltype(item)>;
    if constexpr (std::is_same_v<T, GeometryPtr>) return item ? item->byte_size() : 0;
    if constexpr (std::is_same_v<T, FieldPtr>) return item ? item->byte_size() : 0;
    if constexpr (std::is_same_v<T, AttributePtr>) return item ? item->values.size() * sizeof(double) : 0;
    if constexpr (std::is_same_v<T, HistogramPtr>) return item ? item->buckets.size() * sizeof(std::int32_t) : 0;
    if constexpr (std::is_same_v<T, MeshPtr>) return item ? item->byte_size() : 0;
    if constexpr (std::is_same_v<T, ImagePtr>) return item ? item->pixels.size() : 0;
    if constexpr (std::is_same_v<T, ArtifactPtr>) return item ? item->bytes.size() : 0;
    if constexpr (std::is_same_v<T, std::string>) return item.size();
    return sizeof(T);
  }, value);
}

bool types_compatible(ValueType source, ValueType target) noexcept {
  if (source == target || source == ValueType::Generic || target == ValueType::Generic) return true;
  if (target == ValueType::FieldOrAttribute)
    return source == ValueType::ScalarField2D || source == ValueType::AttributeArray;
  if (source == ValueType::FieldOrAttribute)
    return target == ValueType::ScalarField2D || target == ValueType::AttributeArray;
  return (source == ValueType::Int32 || source == ValueType::Float64) &&
         (target == ValueType::Int32 || target == ValueType::Float64);
}

}  // namespace shade
