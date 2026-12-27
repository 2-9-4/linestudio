#pragma once

#include <array>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <variant>
#include <vector>

namespace shade {

struct ColorRGBA {
  std::uint8_t r{0};
  std::uint8_t g{0};
  std::uint8_t b{0};
  std::uint8_t a{255};

  [[nodiscard]] static ColorRGBA parse(const std::string& value);
  [[nodiscard]] std::string to_hex() const;
  bool operator==(const ColorRGBA&) const = default;
};

enum class PathCommand : std::uint8_t {
  MoveTo,
  LineTo,
  QuadraticTo,
  CubicTo,
  ArcTo,
  Close,
};

struct PathStyle {
  ColorRGBA stroke{0, 0, 0, 255};
  ColorRGBA fill{0, 0, 0, 0};
  double stroke_width{1.0};
  double fill_opacity{1.0};
  bool has_stroke{true};
  bool has_fill{false};
  bool operator==(const PathStyle&) const = default;
};

struct CanvasShape {
  double width{900.0};
  double height{700.0};
  bool operator==(const CanvasShape&) const = default;
};

// Columnar path storage. Each command consumes a fixed number of doubles:
// M/L=2, Q=4, C=6, A=(rx,ry,rotation,large,sweep,x,y)=7, Z=0.
struct Geometry2D {
  std::optional<CanvasShape> shape;
  std::vector<PathCommand> commands;
  std::vector<double> coordinates;
  std::vector<std::uint32_t> path_command_offsets{0};
  std::vector<std::uint32_t> path_coordinate_offsets{0};
  std::vector<std::uint32_t> path_style_ids;
  std::vector<PathStyle> styles;

  [[nodiscard]] std::size_t path_count() const noexcept;
  [[nodiscard]] std::size_t byte_size() const noexcept;
  [[nodiscard]] bool empty() const noexcept { return path_count() == 0; }
  void add_polyline(const std::vector<std::array<double, 2>>& points,
                    bool closed, const PathStyle& style);
  void append(const Geometry2D& other);
  [[nodiscard]] std::vector<std::array<double, 2>> path_points(
      std::size_t path_index, std::size_t curve_steps = 8) const;
  [[nodiscard]] bool path_closed(std::size_t path_index) const;
  [[nodiscard]] const PathStyle& path_style(std::size_t path_index) const;
};

// Rectangular chart of a positive-radius surface of revolution.
struct SurfaceDomain {
  double width{376.991118430775}, height{200.0};
  double axial_length{200.0}, radius_start{60.0}, radius_end{53.0158461};
  double phase_degrees{0.0};
  std::array<double, 3> translation{};
  int columns{120}, rows{80};
  std::string grid_pattern{"grid"};

  [[nodiscard]] double radius(double y) const noexcept;
  [[nodiscard]] std::array<double, 3> position(double x, double y) const noexcept;
};

enum class FieldOpcode : std::uint8_t {
  Constant,
  LinearY,
  Radial,
  Perlin2D,
  Perlin3D,
  Flame,
  Gamma,
  Log,
  Invert,
  Sine,
  Add,
  Subtract,
  Multiply,
  Divide,
  Min,
  Max,
  Offset,
  Quantize,
  Remap,
  RasterSample,
  Neighborhood,
  SurfacePerlin,
  SurfaceRadius,
  Math,
};

struct FieldInstruction {
  FieldOpcode opcode{FieldOpcode::Constant};
  std::array<double, 8> args{};
  std::int32_t lhs{-1};
  std::int32_t rhs{-1};
  std::int32_t raster{-1};
  std::optional<SurfaceDomain> surface{};
  std::int32_t third{-1};
};

struct RasterFieldData {
  std::uint32_t width{0};
  std::uint32_t height{0};
  std::vector<std::uint8_t> values;
};

struct ScalarField2D {
  std::vector<FieldInstruction> instructions;
  std::int32_t root{-1};
  std::vector<RasterFieldData> rasters;
  std::optional<CanvasShape> shape;

  [[nodiscard]] double sample(double x, double y, double z = 0.0) const;
  [[nodiscard]] std::size_t byte_size() const noexcept;
};

struct AttributeArray {
  std::vector<double> values;
};

struct Histogram {
  std::shared_ptr<const Geometry2D> geometry;
  std::vector<std::int32_t> buckets;
  std::int32_t bucket_count{0};
};

enum class FitnessKind : std::uint8_t { MinArea, MinAspect, FitsSquare, All };

struct FitnessPredicate {
  FitnessKind kind{FitnessKind::MinArea};
  std::array<double, 4> args{};
  std::vector<std::shared_ptr<const FitnessPredicate>> children;
};

struct Mesh3D {
  std::vector<float> positions;
  std::vector<float> normals;
  std::vector<std::uint32_t> indices;
  std::vector<std::uint32_t> material_ids;
  std::vector<ColorRGBA> materials;
  std::optional<SurfaceDomain> surface{};
  // Axis origin for preview-only rotation about Z; does not imply a UV domain.
  std::optional<std::array<double, 3>> spin_origin{};

  [[nodiscard]] std::size_t byte_size() const noexcept;
};

struct ImageRGBA8 {
  std::uint32_t width{0};
  std::uint32_t height{0};
  std::vector<std::uint8_t> pixels;
  std::optional<CanvasShape> shape;
};

struct Artifact {
  std::string mime_type;
  std::string file_name;
  std::vector<std::uint8_t> bytes;
  std::optional<SurfaceDomain> preview_surface{};
};

using GeometryPtr = std::shared_ptr<const Geometry2D>;
using FieldPtr = std::shared_ptr<const ScalarField2D>;
using AttributePtr = std::shared_ptr<const AttributeArray>;
using HistogramPtr = std::shared_ptr<const Histogram>;
using FitnessPtr = std::shared_ptr<const FitnessPredicate>;
using MeshPtr = std::shared_ptr<const Mesh3D>;
using ImagePtr = std::shared_ptr<const ImageRGBA8>;
using ArtifactPtr = std::shared_ptr<const Artifact>;

using Value = std::variant<std::monostate, double, std::int32_t, bool,
                           std::string, ColorRGBA, GeometryPtr, FieldPtr,
                           AttributePtr, HistogramPtr, FitnessPtr, MeshPtr,
                           ImagePtr, ArtifactPtr>;

enum class ValueType : std::uint8_t {
  None,
  Float64,
  Int32,
  Bool,
  String,
  Color,
  Geometry2D,
  ScalarField2D,
  AttributeArray,
  Histogram,
  FitnessPredicate,
  Mesh3D,
  ImageRGBA8,
  Artifact,
  Generic,
  FieldOrAttribute,
};

[[nodiscard]] ValueType value_type(const Value& value) noexcept;
[[nodiscard]] std::string value_type_name(ValueType type);
[[nodiscard]] std::size_t value_byte_size(const Value& value) noexcept;
[[nodiscard]] bool types_compatible(ValueType source, ValueType target) noexcept;

}  // namespace shade
