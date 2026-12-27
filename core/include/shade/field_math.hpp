#pragma once

#include <algorithm>
#include <cmath>
#include <numbers>
#include <string_view>

namespace shade {

// Keep the supported operations and their operand counts in one place. The
// native catalog, field compiler and both sampling paths use this definition.
enum class FieldMathOperation {
  Add, Subtract, Multiply, Divide, MultiplyAdd, Power, Logarithm, Modulo,
  FloorModulo, Absolute, Negate, Sign, Square, Sqrt, InverseSqrt, Cbrt, Reciprocal,
  Exp, Exp2, Ln, Log2, Log10, Min, Max, SmoothMin, SmoothMax, Hypot,
  Sin, Cos, Tan, Asin, Acos, Atan, Atan2, Sinh, Cosh, Tanh, Asinh, Acosh, Atanh,
  Radians, Degrees, Floor, Ceil, Round, Truncate, Fraction, Snap, Wrap, PingPong,
  LessThan, LessEqual, GreaterThan, GreaterEqual, Equal, NotEqual, Compare,
  Step, Smoothstep, Clamp, Saturate, Lerp,
};

struct FieldMathSpec {
  std::string_view name;
  FieldMathOperation operation;
  int arity;
  bool scalar_b{false};  // Compatibility aliases deliberately ignore field B.
};

using FM = FieldMathOperation;
inline constexpr FieldMathSpec kFieldMathOperations[] = {
  {"add", FM::Add, 2}, {"subtract", FM::Subtract, 2},
  {"multiply", FM::Multiply, 2}, {"divide", FM::Divide, 2},
  {"multiply_add", FM::MultiplyAdd, 3}, {"power", FM::Power, 2},
  {"logarithm", FM::Logarithm, 2}, {"modulo", FM::Modulo, 2},
  {"floored_modulo", FM::FloorModulo, 2},
  {"absolute", FM::Absolute, 1}, {"negate", FM::Negate, 1},
  {"sign", FM::Sign, 1}, {"square", FM::Square, 1},
  {"square_root", FM::Sqrt, 1}, {"inverse_square_root", FM::InverseSqrt, 1},
  {"cube_root", FM::Cbrt, 1}, {"reciprocal", FM::Reciprocal, 1},
  {"exp", FM::Exp, 1}, {"exp2", FM::Exp2, 1}, {"ln", FM::Ln, 1},
  {"log2", FM::Log2, 1}, {"log10", FM::Log10, 1},
  {"min", FM::Min, 2}, {"max", FM::Max, 2},
  {"smooth_min", FM::SmoothMin, 3}, {"smooth_max", FM::SmoothMax, 3},
  {"hypot", FM::Hypot, 2},
  {"sin", FM::Sin, 1}, {"cos", FM::Cos, 1}, {"tan", FM::Tan, 1},
  {"asin", FM::Asin, 1}, {"acos", FM::Acos, 1}, {"atan", FM::Atan, 1},
  {"atan2", FM::Atan2, 2}, {"sinh", FM::Sinh, 1}, {"cosh", FM::Cosh, 1},
  {"tanh", FM::Tanh, 1}, {"asinh", FM::Asinh, 1}, {"acosh", FM::Acosh, 1},
  {"atanh", FM::Atanh, 1}, {"radians", FM::Radians, 1}, {"degrees", FM::Degrees, 1},
  {"floor", FM::Floor, 1}, {"ceil", FM::Ceil, 1}, {"round", FM::Round, 1},
  {"truncate", FM::Truncate, 1}, {"fraction", FM::Fraction, 1},
  {"snap", FM::Snap, 2}, {"wrap", FM::Wrap, 3}, {"ping_pong", FM::PingPong, 2},
  {"less_than", FM::LessThan, 2}, {"less_equal", FM::LessEqual, 2},
  {"greater_than", FM::GreaterThan, 2}, {"greater_equal", FM::GreaterEqual, 2},
  {"equal", FM::Equal, 2}, {"not_equal", FM::NotEqual, 2}, {"compare", FM::Compare, 3},
  {"step", FM::Step, 2}, {"smoothstep", FM::Smoothstep, 3},
  {"clamp", FM::Clamp, 3}, {"saturate", FM::Saturate, 1}, {"lerp", FM::Lerp, 3},
  {"scale", FM::Multiply, 2, true}, {"add scalar", FM::Add, 2, true},
};

inline const FieldMathSpec* find_field_math_operation(std::string_view name) {
  for (const auto& spec : kFieldMathOperations)
    if (spec.name == name) return &spec;
  return nullptr;
}

// Invalid real-valued operations and nonfinite results become zero rather
// than propagating NaN/Inf into geometry, noise sampling or exporters.
inline double evaluate_field_math(FieldMathOperation operation, double a, double b, double c,
                                  bool clamp_output) {
  if (!std::isfinite(a) || !std::isfinite(b) || !std::isfinite(c)) return 0.0;
  const auto floor_modulo = [](double x, double y) {
    if (y == 0.0) return 0.0;
    const double r = std::fmod(x, y);
    return r != 0.0 && std::signbit(r) != std::signbit(y) ? r + y : r;
  };
  const auto smooth_min = [](double x, double y, double k) {
    if (k <= 0.0) return std::min(x, y);
    const double h = std::max(k - std::abs(x - y), 0.0) / k;
    return std::min(x, y) - h * h * k * 0.25;
  };
  double result = 0.0;
  switch (operation) {
    case FM::Add: result = a + b; break;
    case FM::Subtract: result = a - b; break;
    case FM::Multiply: result = a * b; break;
    case FM::Divide: result = b == 0.0 ? 0.0 : a / b; break;
    case FM::MultiplyAdd: result = std::fma(a, b, c); break;
    case FM::Power: result = std::pow(a, b); break;
    case FM::Logarithm: result = b > 0.0 && b != 1.0 ? std::log(a) / std::log(b) : 0.0; break;
    case FM::Modulo: result = b == 0.0 ? 0.0 : std::fmod(a, b); break;
    case FM::FloorModulo: result = floor_modulo(a, b); break;
    case FM::Absolute: result = std::abs(a); break;
    case FM::Negate: result = -a; break;
    case FM::Sign: result = (a > 0.0) - (a < 0.0); break;
    case FM::Square: result = a * a; break;
    case FM::Sqrt: result = std::sqrt(a); break;
    case FM::InverseSqrt: result = a > 0.0 ? 1.0 / std::sqrt(a) : 0.0; break;
    case FM::Cbrt: result = std::cbrt(a); break;
    case FM::Reciprocal: result = a == 0.0 ? 0.0 : 1.0 / a; break;
    case FM::Exp: result = std::exp(a); break;
    case FM::Exp2: result = std::exp2(a); break;
    case FM::Ln: result = std::log(a); break;
    case FM::Log2: result = std::log2(a); break;
    case FM::Log10: result = std::log10(a); break;
    case FM::Min: result = std::min(a, b); break;
    case FM::Max: result = std::max(a, b); break;
    case FM::SmoothMin: result = smooth_min(a, b, c); break;
    case FM::SmoothMax: result = -smooth_min(-a, -b, c); break;
    case FM::Hypot: result = std::hypot(a, b); break;
    case FM::Sin: result = std::sin(a); break;
    case FM::Cos: result = std::cos(a); break;
    case FM::Tan: result = std::tan(a); break;
    case FM::Asin: result = std::asin(a); break;
    case FM::Acos: result = std::acos(a); break;
    case FM::Atan: result = std::atan(a); break;
    case FM::Atan2: result = std::atan2(a, b); break;
    case FM::Sinh: result = std::sinh(a); break;
    case FM::Cosh: result = std::cosh(a); break;
    case FM::Tanh: result = std::tanh(a); break;
    case FM::Asinh: result = std::asinh(a); break;
    case FM::Acosh: result = std::acosh(a); break;
    case FM::Atanh: result = std::atanh(a); break;
    case FM::Radians: result = a * (std::numbers::pi / 180.0); break;
    case FM::Degrees: result = a * (180.0 / std::numbers::pi); break;
    case FM::Floor: result = std::floor(a); break;
    case FM::Ceil: result = std::ceil(a); break;
    case FM::Round: result = std::round(a); break;
    case FM::Truncate: result = std::trunc(a); break;
    case FM::Fraction: result = a - std::floor(a); break;
    case FM::Snap: result = b == 0.0 ? 0.0 : std::floor(a / std::abs(b)) * std::abs(b); break;
    case FM::Wrap: {
      const auto lo = std::min(b, c), hi = std::max(b, c);
      result = lo + floor_modulo(a - lo, hi - lo);
      break;
    }
    case FM::PingPong: {
      const double k = std::abs(b);
      result = k == 0.0 ? 0.0 : k - std::abs(floor_modulo(a, 2.0 * k) - k);
      break;
    }
    case FM::LessThan: result = a < b; break;
    case FM::LessEqual: result = a <= b; break;
    case FM::GreaterThan: result = a > b; break;
    case FM::GreaterEqual: result = a >= b; break;
    case FM::Equal: result = a == b; break;
    case FM::NotEqual: result = a != b; break;
    case FM::Compare: result = std::abs(a - b) <= std::abs(c); break;
    case FM::Step: result = a >= b; break;
    case FM::Smoothstep: {
      const double t = b == c ? (a >= b ? 1.0 : 0.0) : std::clamp((a - b) / (c - b), 0.0, 1.0);
      result = t * t * (3.0 - 2.0 * t);
      break;
    }
    case FM::Clamp: result = std::clamp(a, std::min(b, c), std::max(b, c)); break;
    case FM::Saturate: result = std::clamp(a, 0.0, 1.0); break;
    case FM::Lerp: result = std::lerp(a, b, c); break;
  }
  if (!std::isfinite(result)) return 0.0;
  return clamp_output ? std::clamp(result, 0.0, 1.0) : result;
}

}  // namespace shade
