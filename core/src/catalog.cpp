#include "shade/catalog.hpp"
#include "shade/field_math.hpp"

#include <nlohmann/json.hpp>

#include <initializer_list>
#include <utility>

namespace shade {
namespace {

using PK = ParameterKind;
using VT = ValueType;

ParameterDescriptor p(std::string key, PK kind, std::string default_json,
                      std::optional<double> minimum = std::nullopt,
                      std::optional<double> maximum = std::nullopt,
                      double step = 1.0,
                      std::vector<std::string> choices = {}) {
  auto label = key;
  for (auto& character : label)
    if (character == '_') character = ' ';
  return {std::move(key), std::move(label), kind, std::move(default_json),
          minimum, maximum, step, std::move(choices)};
}

PortDescriptor port(std::string key, VT type, bool optional = false) {
  auto label = key;
  for (auto& character : label)
    if (character == '_') character = ' ';
  return {std::move(key), std::move(label), type, optional};
}

NodeDescriptor n(std::string type, std::string title,
                 std::vector<ParameterDescriptor> parameters,
                 std::vector<PortDescriptor> inputs,
                 std::vector<PortDescriptor> outputs, bool sink = false,
                 bool shardable = false) {
  const auto slash = type.find('/');
  auto category = slash == std::string::npos ? std::string{} : type.substr(0, slash);
  return {std::move(type), std::move(title),
          std::move(category),
          1, std::move(parameters), std::move(inputs), std::move(outputs), sink,
          shardable};
}

}  // namespace

bool has_canvas_dimensions(const std::string& type) {
  return type == "particle/Distribute" || type == "svg/SVGOutput" || type == "output/GradientPNG" ||
      type == "gradient/Preview" || type == "generate/SquareGrid" ||
      type == "generate/LineGrid" || type == "generate/HexGrid" ||
      type == "generate/MeanderingFill" || type == "generate/TriSubdiv" ||
      type == "generate/HalftoneDither" || type == "generate/CirclePacking" ||
      type == "generate/VoronoiFracture";
}

NodeCatalog::NodeCatalog() {
  // Generate
  nodes_.push_back(n("generate/Line", "Line",
      {p("x1", PK::Float, "0"), p("y1", PK::Float, "100"),
       p("x2", PK::Float, "300"), p("y2", PK::Float, "100"),
       p("stroke", PK::Color, "\"#000000\""),
       p("stroke_width", PK::Float, "1", 0.0)}, {},
      {port("geometry", VT::Geometry2D)}));
  nodes_.push_back(n("generate/Circle", "Solid Circle",
      {p("cx", PK::Float, "450"), p("cy", PK::Float, "350"),
       p("radius", PK::Float, "100", 0.1),
       p("fill_enabled", PK::Boolean, "true"), p("fill", PK::Color, "\"#000000\""),
       p("stroke_enabled", PK::Boolean, "true"), p("stroke", PK::Color, "\"#000000\""),
       p("stroke_width", PK::Float, "0", 0.0)}, {},
      {port("geometry", VT::Geometry2D)}));
  nodes_.push_back(n("generate/SolidRectangle", "Solid Rectangle",
      {p("cx", PK::Float, "450"), p("cy", PK::Float, "350"),
       p("width", PK::Float, "200", 0.0), p("height", PK::Float, "200", 0.0),
       p("fill_enabled", PK::Boolean, "true"), p("fill", PK::Color, "\"#000000\""),
       p("stroke_enabled", PK::Boolean, "true"), p("stroke", PK::Color, "\"#000000\""),
       p("stroke_width", PK::Float, "0", 0.0)}, {},
      {port("geometry", VT::Geometry2D)}));
  nodes_.push_back(n("generate/SquareGrid", "Square Grid",
      {p("width", PK::Float, "900", 1.0), p("height", PK::Float, "700", 1.0),
       p("cols", PK::Integer, "12", 1.0, 200.0),
       p("rows", PK::Integer, "10", 1.0, 200.0),
       p("stroke", PK::Color, "\"#000000\""),
       p("stroke_width", PK::Float, "1", 0.0)}, {},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("generate/LineGrid", "Line Grid",
      {p("width", PK::Float, "900", 1.0), p("height", PK::Float, "700", 1.0),
       p("cols", PK::Integer, "12", 1.0, 200.0),
       p("rows", PK::Integer, "10", 1.0, 200.0),
       p("stroke", PK::Color, "\"#000000\""),
       p("stroke_width", PK::Float, "1", 0.0)}, {},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("generate/HexGrid", "Hex Grid",
      {p("width", PK::Float, "900", 1.0), p("height", PK::Float, "700", 1.0),
       p("size", PK::Float, "40", 1.0), p("stroke", PK::Color, "\"#000000\""),
       p("stroke_width", PK::Float, "1", 0.0),
       p("shape", PK::Choice, "\"hexagon\"", {}, {}, 1.0, {"hexagon", "circle"})},
      {}, {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("generate/Spiral", "Spiral",
      {p("cx", PK::Float, "450"), p("cy", PK::Float, "350"),
       p("starts", PK::Integer, "1", 1.0, 8.0), p("turns", PK::Float, "5", 0.1),
       p("r_start", PK::Float, "0", 0.0), p("r_end", PK::Float, "300", 0.0),
       p("resolution", PK::Integer, "60", 2.0), p("angular_res", PK::Float, "1", 0.01),
       p("stroke", PK::Color, "\"#000000\""), p("stroke_width", PK::Float, "1", 0.0)},
      {}, {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("generate/Spirograph", "Spirograph",
      {p("cx", PK::Float, "450"), p("cy", PK::Float, "350"),
       p("fixed_radius", PK::Float, "180", 0.1),
       p("rolling_radius", PK::Float, "60", 0.1),
       p("pen_offset", PK::Float, "120", 0.0),
       p("curve", PK::Choice, "\"hypotrochoid\"", {}, {}, 1.0,
         {"hypotrochoid", "epitrochoid"}),
       p("turns", PK::Float, "3", 0.1, 200.0, 0.1),
       p("snap_to_full_pattern", PK::Boolean, "false"),
       p("samples_per_turn", PK::Integer, "240", 8.0, 2000.0),
       p("phase_degrees", PK::Float, "0", {}, {}, 1.0),
       p("rotation", PK::Float, "0", {}, {}, 1.0),
       p("scale_x", PK::Float, "1", -20.0, 20.0, 0.01),
       p("scale_y", PK::Float, "1", -20.0, 20.0, 0.01),
       p("close_path", PK::Boolean, "false"),
       p("stroke", PK::Color, "\"#000000\""),
       p("stroke_width", PK::Float, "1", 0.0)},
      {}, {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("generate/MeanderingFill", "Meandering Fill",
      {p("width", PK::Float, "900", 1.0), p("height", PK::Float, "700", 1.0),
       p("spacing", PK::Float, "12", 0.1), p("margin", PK::Float, "20", 0.0),
       p("stroke", PK::Color, "\"#000000\""), p("stroke_width", PK::Float, "1", 0.0)},
      {}, {port("geometry", VT::Geometry2D)}));
  nodes_.push_back(n("generate/TriSubdiv", "Triangle Subdivision",
      {p("width", PK::Float, "900", 1.0), p("height", PK::Float, "700", 1.0),
       p("base_size", PK::Float, "100", 1.0), p("max_level", PK::Integer, "2", 0.0),
       p("stroke", PK::Color, "\"#000000\""), p("stroke_width", PK::Float, "1", 0.0),
       p("cx", PK::Float, "450"), p("cy", PK::Float, "350"),
       p("pattern", PK::Choice, "\"triangle\"", {}, {}, 1.0, {"triangle", "hexagon"})},
      {port("gradient", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("generate/HalftoneDither", "Halftone Dither",
      {p("width", PK::Float, "900", 1.0), p("height", PK::Float, "700", 1.0),
       p("spacing", PK::Float, "12", 1.0), p("max_radius", PK::Float, "5", 0.0),
       p("color", PK::Color, "\"#000000\""),
       p("fill", PK::Boolean, "true"), p("crop_overlaps", PK::Boolean, "false")},
      {port("gradient", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("generate/CirclePacking", "Circle Packing",
      {p("width", PK::Float, "900", 1.0), p("height", PK::Float, "700", 1.0),
       p("margin", PK::Float, "30", 0.0), p("min_radius", PK::Float, "2", 0.1),
       p("max_radius", PK::Float, "30", 0.1), p("attempts", PK::Integer, "2000", 1.0),
       p("stroke", PK::Color, "\"#000000\""), p("stroke_width", PK::Float, "1", 0.0),
       p("seed", PK::Integer, "42")},
      {port("gradient", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("generate/VoronoiFracture", "Voronoi Fracture",
      {p("width", PK::Float, "900", 1.0), p("height", PK::Float, "700", 1.0),
       p("margin", PK::Float, "20", 0.0), p("cells", PK::Integer, "100", 1.0),
       p("min_dist", PK::Float, "20", 0.01, {}, 0.1), p("max_dist", PK::Float, "80", 0.1),
       p("seed", PK::Integer, "42"), p("stroke", PK::Color, "\"#000000\""),
       p("stroke_width", PK::Float, "1", 0.0)},
      {port("gradient", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));

  // Particles use one single-point geometry path per particle, so ordinary
  // geometry nodes can transform, color, and combine particle results.
  nodes_.push_back(n("particle/Distribute", "Particle Distribution",
      {p("count", PK::Integer, "100", 0.0, 10000.0), p("seed", PK::Integer, "42"),
       p("width", PK::Float, "900", 1.0), p("height", PK::Float, "700", 1.0),
       p("minimum", PK::Float, "0", 0.0, 1.0, 0.01),
       p("maximum", PK::Float, "1", 0.0, 1.0, 0.01)},
      {port("geometry", VT::Geometry2D, true), port("region", VT::ScalarField2D, true),
       port("density", VT::ScalarField2D, true)}, {port("particles", VT::Geometry2D)}));
  nodes_.push_back(n("particle/GradientWalk", "Gradient Walk",
      {p("mode", PK::Choice, "\"route\"", {}, {}, 1.0, {"route", "descent"}),
       p("stochastic", PK::Boolean, "false"), p("seed", PK::Integer, "42"),
       p("target", PK::Float, "0.05", {}, {}, 0.01),
       p("uphill_penalty", PK::Float, "20", 0.0),
       p("max_steps", PK::Integer, "10000", 1.0, 100000.0),
       p("max_length", PK::Float, "1000", 0.0),
       p("progress", PK::Float, "1", 0.0, 1.0, 0.01),
       p("step_size", PK::Float, "2", 0.001),
       p("stroke_width", PK::Float, "2", 0.0)},
      {port("particles", VT::Geometry2D), port("gradient", VT::ScalarField2D),
       port("network", VT::Geometry2D, true), port("progress", VT::Float64, true)},
      {port("geometry", VT::Geometry2D), port("particles", VT::Geometry2D)}));

  // Gradient and field nodes.
  nodes_.push_back(n("gradient/PNG", "PNG Gradient",
      {p("png_data", PK::String, "\"\""), p("scale", PK::Float, "1", 0.01, 20.0, 0.01)}, {},
      {{"field", "grayscale", VT::ScalarField2D, false},
       {"r", "R", VT::ScalarField2D, false}, {"g", "G", VT::ScalarField2D, false},
       {"b", "B", VT::ScalarField2D, false}}));
  nodes_.push_back(n("gradient/Linear", "Linear Gradient",
      {p("top", PK::Float, "0"), p("bottom", PK::Float, "700")}, {},
      {port("field", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/Radial", "Radial Gradient",
      {p("cx", PK::Float, "450"), p("cy", PK::Float, "350"),
       p("radius", PK::Float, "300", 0.001)}, {},
      {port("field", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/SurfacePerlin", "Surface Perlin 3D",
      {p("seed", PK::Integer, "42"),
       p("noise_scale", PK::Float, "30", 0.001),
       p("octaves", PK::Integer, "3", 1, 12),
       p("persistence", PK::Float, "0.5", 0, 1, 0.05),
       p("lacunarity", PK::Float, "2", 1, 4, 0.1),
       p("phase_x", PK::Float, "0"),
       p("offset_3d_x", PK::Float, "0"),
       p("offset_3d_z", PK::Float, "0")},
      {port("surface", VT::Mesh3D)},
      {port("field", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/SurfaceRadius", "Surface Radius",
      {},
      {port("surface", VT::Mesh3D)},
      {port("field", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/PerlinNoise", "Perlin Noise",
      {p("seed", PK::Integer, "42"), p("noise_scale", PK::Float, "120", 0.001),
       p("octaves", PK::Integer, "3"), p("persistence", PK::Float, "0.5"),
       p("lacunarity", PK::Float, "2")}, {},
      {port("field", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/PerlinNoise3D", "Perlin Noise 3D",
      {p("seed", PK::Integer, "42"), p("noise_scale", PK::Float, "120", 0.001),
       p("time_scale", PK::Float, "1", 0.001), p("octaves", PK::Integer, "3", 1.0),
       p("persistence", PK::Float, "0.5"), p("lacunarity", PK::Float, "2"),
       p("time", PK::Float, "0", {}, {}, 0.01)},
      {port("time", VT::Float64, true)}, {port("field", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/FlameNoise", "Flame Noise",
      {p("seed", PK::Integer, "42"), p("scale", PK::Float, "100", 0.001),
       p("stretch", PK::Float, "3", 0.01), p("rise_speed", PK::Float, "80", 0.0),
       p("time", PK::Float, "0"), p("octaves", PK::Integer, "5", 1.0),
       p("persistence", PK::Float, "0.45", 0.0, 1.0),
       p("lacunarity", PK::Float, "2.2", 1.0)}, {},
      {port("field", VT::ScalarField2D)}));
  for (const auto& [type, title, parameters] : std::vector<std::tuple<std::string, std::string, std::vector<ParameterDescriptor>>>{
           {"gradient/Gamma", "Gamma", {p("gamma", PK::Float, "1.2")}},
           {"gradient/Log", "Log", {p("base", PK::Float, "2", 1.0001), p("amplitude", PK::Float, "1")}},
           {"gradient/Sine", "Sine", {p("frequency", PK::Float, "3", 0.1), p("phase", PK::Float, "0")}},
           {"gradient/Offset", "Gradient Offset", {p("offset_x", PK::Float, "0"),
                                                     p("offset_y", PK::Float, "0")}},
           {"gradient/Quantize", "Gradient Quantize", {p("levels", PK::Integer, "5", 2.0)}},
           {"gradient/Remap", "Remap", {p("output_min", PK::Float, "0"), p("output_max", PK::Float, "1"),
                                             p("input_min", PK::Float, "0"), p("input_max", PK::Float, "0"),
                                             p("sample_x", PK::Float, "0"), p("sample_y", PK::Float, "0"),
                                             p("sample_width", PK::Float, "1000", 1.0),
                                             p("sample_height", PK::Float, "1000", 1.0)}}}) {
    nodes_.push_back(n(type, title, parameters, {port("input", VT::FieldOrAttribute)},
                       {port("output", VT::FieldOrAttribute)}, false, true));
  }
  nodes_.push_back(n("gradient/Invert", "Invert", {},
      {port("input", VT::ScalarField2D)}, {port("field", VT::ScalarField2D)}));
  std::vector<std::string> math_choices;
  for (const auto& spec : kFieldMathOperations) math_choices.emplace_back(spec.name);
  nodes_.push_back(n("gradient/Math", "Gradient Math",
      {p("operation", PK::Choice, "\"add\"", {}, {}, 1.0, std::move(math_choices)),
       p("value_a", PK::Float, "0", {}, {}, 0.1),
       p("value", PK::Float, "1", {}, {}, 0.1),
       p("value_c", PK::Float, "0", {}, {}, 0.1),
       p("clamp_output", PK::Boolean, "false")},
      {port("a", VT::ScalarField2D, true), port("b", VT::ScalarField2D, true),
       port("c", VT::ScalarField2D, true)},
      {port("field", VT::ScalarField2D)}));
  nodes_.back().version = 2;
  nodes_.back().parameters[1].label = "A scalar";
  nodes_.back().parameters[2].label = "B scalar";
  nodes_.back().parameters[3].label = "C scalar";
  nodes_.back().inputs[0].label = "A field";
  nodes_.back().inputs[1].label = "B field";
  nodes_.back().inputs[2].label = "C field";
  nodes_.push_back(n("gradient/Blur", "Gaussian Blur",
      {p("radius", PK::Float, "2", 0.001, 100.0)},
      {port("input", VT::ScalarField2D)}, {port("output", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/Sharpen", "Sharpen",
      {p("radius", PK::Float, "2", 0.001, 100.0), p("amount", PK::Float, "1", 0.0, 4.0)},
      {port("input", VT::ScalarField2D)}, {port("output", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/EdgeDetect", "Sobel Edge Detect",
      {p("radius", PK::Float, "1", 0.001, 100.0), p("gain", PK::Float, "1", 0.0, 8.0)},
      {port("input", VT::ScalarField2D)}, {port("output", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/Laplacian", "Laplacian Edges",
      {p("radius", PK::Float, "1", 0.001, 100.0), p("gain", PK::Float, "1", 0.0, 8.0)},
      {port("input", VT::ScalarField2D)}, {port("output", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/LocalNormalize", "Local Brightness Normalize",
      {p("radius", PK::Float, "4", 0.001, 100.0), p("contrast", PK::Float, "1", 0.0, 4.0)},
      {port("input", VT::ScalarField2D)}, {port("output", VT::ScalarField2D)}));
  nodes_.push_back(n("gradient/Contours", "Find Contours",
      {p("threshold", PK::Float, "0.5", 0.0, 1.0),
       p("resolution", PK::Integer, "256", 16.0, 1024.0),
       p("stroke", PK::Color, "\"#000000\""), p("stroke_width", PK::Float, "1", 0.0)},
      {port("input", VT::ScalarField2D)}, {port("geometry", VT::Geometry2D)}));
  nodes_.push_back(n("gradient/Preview", "Gradient Preview",
      {p("width", PK::Integer, "300", 1.0), p("height", PK::Integer, "200", 1.0)},
      {port("field", VT::ScalarField2D)}, {}, true, true));

  // Deformation nodes.
  nodes_.push_back(n("deform/Rotate", "Rotate",
      {p("angle", PK::Float, "0"), p("cx", PK::Float, "450"), p("cy", PK::Float, "350")},
      {port("geometry", VT::Geometry2D)}, {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/Fisheye", "Fisheye",
      {p("cx", PK::Float, "450"), p("cy", PK::Float, "350"),
       p("radius", PK::Float, "300", 0.001), p("strength", PK::Float, "0.5")},
      {port("geometry", VT::Geometry2D)}, {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/Smooth", "Smooth",
      {p("iterations", PK::Integer, "2", 1.0), p("tension", PK::Float, "0.5", 0.0, 1.0)},
      {port("geometry", VT::Geometry2D)}, {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/ClipBoundary", "Clip Boundary",
      {p("cx", PK::Float, "450"), p("cy", PK::Float, "350"), p("width", PK::Float, "900", 0.0),
       p("height", PK::Float, "700", 0.0),
       p("shape", PK::Choice, "\"rectangle\"", {}, {}, 1.0, {"rectangle", "circle"}),
       p("mode", PK::Choice, "\"clip\"", {}, {}, 1.0, {"clip", "remove"})},
      {port("geometry", VT::Geometry2D)}, {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/ClipToSolid", "Clip to Solid",
      {p("mode", PK::Choice, "\"inside\"", {}, {}, 1.0, {"inside", "outside"}),
       p("operation", PK::Choice, "\"clip\"", {}, {}, 1.0, {"clip", "remove"})},
      {port("geometry", VT::Geometry2D), port("solid", VT::Geometry2D)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/Offset", "Offset",
      {p("mode", PK::Choice, "\"Fixed\"", {}, {}, 1.0, {"Fixed", "Gradient"}),
       p("clamp", PK::Boolean, "false"), p("round", PK::Boolean, "false"),
       p("resolution", PK::Integer, "8", 1.0, 32.0),
       p("distance", PK::Float, "-5")},
      {port("geometry", VT::Geometry2D), port("gradient", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/TopoRound", "Topological Round",
      {p("mode", PK::Choice, "\"Out-In\"", {}, {}, 1.0, {"Out-In", "In-Out"}),
       p("resolution", PK::Integer, "8", 2.0, 32.0),
       p("radius", PK::Float, "10", 0.0)}, {port("geometry", VT::Geometry2D)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/FilletCorners", "Fillet Corners",
      {p("max_radius", PK::Float, "10", 0.0), p("resolution", PK::Integer, "6", 2.0),
       p("mode", PK::Choice, "\"proportional\"", {}, {}, 1.0,
         {"proportional", "stable", "merge", "fixed"})},
      {port("geometry", VT::Geometry2D), port("gradient", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/SurfaceWrap", "Surface Wrap X",
      {p("clip_y", PK::Boolean, "true")},
      {port("geometry", VT::Geometry2D), port("surface", VT::Mesh3D)},
      {port("geometry", VT::Geometry2D)}));
  nodes_.push_back(n("deform/SurfaceStrokeWidth", "Surface Stroke Width",
      {p("mode", PK::Choice, "\"constant_physical\"", {}, {}, 1, {"constant_physical", "radius_scaled_physical", "radius_scaled_uv"}),
       p("strength", PK::Float, "1", 0, 1, 0.05),
       p("segment_length", PK::Float, "2", 0.01),
       p("min_factor", PK::Float, "0.25", 0.001),
       p("max_factor", PK::Float, "4", 0.001)},
      {port("geometry", VT::Geometry2D), port("surface", VT::Mesh3D)},
      {port("geometry", VT::Geometry2D)}));
  nodes_.push_back(n("deform/LineCrackle", "Line Crackle",
      {p("frequency", PK::Float, "12", 0.01, 1000.0),
       p("amplitude", PK::Float, "8", 0.0),
       p("seed", PK::Integer, "42"), p("fade_at_axial_edges", PK::Boolean, "false")},
      {port("geometry", VT::Geometry2D), port("amplitude_field", VT::ScalarField2D, true),
       port("noise_field", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/VoronoiSubdivide", "Voronoi Subdivide",
      {p("density", PK::Float, "2", 0.1, 200.0, 0.1), p("seed", PK::Integer, "42"),
       p("stroke", PK::Color, "\"#000000\""), p("stroke_width", PK::Float, "0.5", 0.1)},
      {port("geometry", VT::Geometry2D), port("gradient", VT::ScalarField2D, true),
       port("fitness", VT::FitnessPredicate, true)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/HatchFill", "Hatch Fill",
      {p("angle", PK::Float, "45"), p("spacing", PK::Float, "8", 0.1),
       p("stroke", PK::Color, "\"#000000\""), p("stroke_width", PK::Float, "1", 0.0)},
      {port("geometry", VT::Geometry2D), port("angle_field", VT::ScalarField2D, true),
       port("spacing_field", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/InscribedSquare", "Inscribed Square",
      {p("margin", PK::Float, "0", 0.0), p("angle", PK::Float, "0")},
      {port("geometry", VT::Geometry2D)}, {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("deform/Extrude3D", "Extrude 3D Projection",
      {p("height", PK::Float, "30"), p("angle", PK::Float, "45"),
       p("stroke", PK::Color, "\"#000000\""), p("stroke_width", PK::Float, "1", 0.0)},
      {port("geometry", VT::Geometry2D), port("gradient", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));

  // Color and attributes.
  nodes_.push_back(n("color/ColorAssign", "Color Assign",
      {p("color", PK::Color, "\"#000000\"")}, {port("geometry", VT::Geometry2D)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("color/CellColors", "Cell Colors",
      {p("colors", PK::Integer, "5", 1.0, 30.0), p("seed", PK::Integer, "44"),
       p("mode", PK::Choice, "\"random\"", {}, {}, 1.0, {"random", "gradient"})},
      {port("geometry", VT::Geometry2D), port("gradient", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("color/FillColor", "Fill Color",
      {p("color_a", PK::Color, "\"#000000\""), p("color_b", PK::Color, "\"#ffffff\""),
       p("opacity", PK::Float, "1", 0.0, 1.0)},
      {port("geometry", VT::Geometry2D), port("gradient", VT::ScalarField2D, true)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("color/BucketColors", "Bucket Colors",
      {p("colors", PK::Integer, "5", 1.0, 30.0)},
      {port("histogram", VT::Histogram)}, {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("attribute/Area", "Area", {}, {port("geometry", VT::Geometry2D)},
      {port("attribute", VT::AttributeArray)}, false, true));
  nodes_.push_back(n("attribute/Perimeter", "Perimeter", {}, {port("geometry", VT::Geometry2D)},
      {port("attribute", VT::AttributeArray)}, false, true));
  nodes_.push_back(n("attribute/PointCount", "Point Count", {}, {port("geometry", VT::Geometry2D)},
      {port("attribute", VT::AttributeArray)}, false, true));

  // Fitness expressions.
  nodes_.push_back(n("fitness/MinArea", "Minimum Area", {p("minimum", PK::Float, "100", 0.0)}, {},
      {port("fitness", VT::FitnessPredicate)}));
  nodes_.push_back(n("fitness/MinAspect", "Minimum Aspect", {p("minimum", PK::Float, "0.2", 0.0, 1.0)}, {},
      {port("fitness", VT::FitnessPredicate)}));
  nodes_.push_back(n("fitness/FitsSquare", "Fits Square", {p("size", PK::Float, "20", 0.0)}, {},
      {port("fitness", VT::FitnessPredicate)}));
  nodes_.push_back(n("fitness/All", "All Fitness",
      {p("count", PK::Integer, "2", 2.0, 4.0)},
      {port("fitness_1", VT::FitnessPredicate, true), port("fitness_2", VT::FitnessPredicate, true),
       port("fitness_3", VT::FitnessPredicate, true), port("fitness_4", VT::FitnessPredicate, true)},
      {port("fitness", VT::FitnessPredicate)}));

  // 3D pipeline.
  nodes_.push_back(n("3d/FrustumSurface", "Frustum Surface",
      {p("base_radius", PK::Float, "60", 0.001, {}, 0.1),
       p("taper_degrees", PK::Float, "2", -89.999, 89.999, 0.1),
       p("axial_length", PK::Float, "200", 0.001),
       p("domain_width", PK::Float, "0", 0),
       p("domain_height", PK::Float, "0", 0),
       p("phase_degrees", PK::Float, "0"),
       p("columns", PK::Integer, "120", 3, 500),
       p("rows", PK::Integer, "80", 1, 500),
       p("grid_pattern", PK::Choice, "\"grid\"", {}, {}, 1, {"grid", "triangles", "staggered_triangles"}),
       p("color", PK::Color, "\"#808080\"")},
      {},
      {port("mesh", VT::Mesh3D), port("domain_width", VT::Float64), port("domain_height", VT::Float64)}));
  nodes_.back().version = 2;
  nodes_.push_back(n("3d/CylinderSurface", "Cylinder Surface",
      {p("radius_start", PK::Float, "60", 0.001),
       p("axial_length", PK::Float, "200", 0.001),
       p("domain_width", PK::Float, "0", 0),
       p("domain_height", PK::Float, "0", 0),
       p("phase_degrees", PK::Float, "0"),
       p("columns", PK::Integer, "120", 3, 500),
       p("rows", PK::Integer, "80", 1, 500),
       p("grid_pattern", PK::Choice, "\"grid\"", {}, {}, 1, {"grid", "triangles", "staggered_triangles"}),
       p("color", PK::Color, "\"#808080\"")},
      {},
      {port("mesh", VT::Mesh3D), port("domain_width", VT::Float64), port("domain_height", VT::Float64)}));
  nodes_.push_back(n("3d/SurfaceGrid", "Surface Grid / Wireframe",
      {p("columns", PK::Integer, "0", 0, 500),
       p("rows", PK::Integer, "0", 0, 500),
       p("pattern", PK::Choice, "\"surface\"", {}, {}, 1, {"surface", "grid", "horizontal", "vertical", "triangles", "staggered_triangles"}),
       p("theta_path", PK::Choice, "\"rings\"", {}, {}, 1, {"rings", "spiral"}),
       p("stroke", PK::Color, "\"#000000\""),
       p("stroke_width", PK::Float, "0.44", 0, {}, 0.01)},
      {port("surface", VT::Mesh3D)},
      {port("geometry", VT::Geometry2D)}));
  nodes_.push_back(n("3d/SurfaceStrokeMesh", "Surface Stroke Mesh",
      {p("radial_offset", PK::Float, "0.5", {}, {}, 0.05),
       p("axial_offset", PK::Float, "0", {}, {}, 0.1),
       p("surface_axial_offset", PK::Float, "0", {}, {}, 0.1),
       p("rotation_degrees", PK::Float, "0", {}, {}, 0.1),
       p("width_scale", PK::Float, "1", 0, {}, 0.05),
       p("width_mode", PK::Choice, "\"chart\"", {}, {}, 1, {"chart", "physical"}),
       p("max_segment_length", PK::Float, "2", 0.05, {}, 0.1),
       p("override_color", PK::Boolean, "false"),
       p("color", PK::Color, "\"#202020\"")},
      {port("geometry", VT::Geometry2D), port("surface", VT::Mesh3D)},
      {port("mesh", VT::Mesh3D)}));
  nodes_.push_back(n("3d/Extrude3D", "Extrude 3D",
      {p("max_height", PK::Float, "60", 0.0), p("base_height", PK::Float, "2", 0.0),
       p("color", PK::Color, "\"#808080\"")},
      {port("geometry", VT::Geometry2D), port("gradient", VT::ScalarField2D, true)},
      {port("mesh", VT::Mesh3D)}, false, true));
  nodes_.push_back(n("3d/Translate3D", "Translate 3D",
      {p("x", PK::Float, "0"), p("y", PK::Float, "0"), p("z", PK::Float, "0")},
      {port("mesh", VT::Mesh3D)}, {port("mesh", VT::Mesh3D)}, false, true));
  nodes_.push_back(n("3d/Combine3D", "Combine 3D", {},
      {port("mesh_1", VT::Mesh3D, true), port("mesh_2", VT::Mesh3D, true),
       port("mesh_3", VT::Mesh3D, true), port("mesh_4", VT::Mesh3D, true)},
      {port("mesh", VT::Mesh3D)}));
  nodes_.push_back(n("3d/Boolean3D", "Boolean 3D",
      {p("operation", PK::Choice, "\"difference\"", {}, {}, 1.0,
         {"union", "difference", "intersection"})},
      {port("a", VT::Mesh3D), port("b", VT::Mesh3D)}, {port("mesh", VT::Mesh3D)}));
  nodes_.push_back(n("3d/Viewer3D", "3D Viewer",
      {p("surface_inset", PK::Float, "0", 0, {}, 0.05),
       p("mesh_spin", PK::Float, "0", -360, 360, 0.1),
       p("mesh_opacity", PK::Float, "1", 0, 1, 0.05),
       p("surface_opacity", PK::Float, "1", 0, 1, 0.05),
       p("mesh_1_spin", PK::Float, "0", -360, 360, 0.1),
       p("mesh_1_opacity", PK::Float, "1", 0, 1, 0.05),
       p("mesh_2_spin", PK::Float, "0", -360, 360, 0.1),
       p("mesh_2_opacity", PK::Float, "1", 0, 1, 0.05),
       p("mesh_3_spin", PK::Float, "0", -360, 360, 0.1),
       p("mesh_3_opacity", PK::Float, "1", 0, 1, 0.05),
       p("mesh_4_spin", PK::Float, "0", -360, 360, 0.1),
       p("mesh_4_opacity", PK::Float, "1", 0, 1, 0.05)},
      {port("mesh", VT::Mesh3D, true),
       port("surface", VT::Mesh3D, true),
       port("mesh_1", VT::Mesh3D, true),
       port("mesh_2", VT::Mesh3D, true),
       port("mesh_3", VT::Mesh3D, true),
       port("mesh_4", VT::Mesh3D, true)},
      {}, true));

  // Utilities and sinks.
  nodes_.push_back(n("util/Float", "Float", {p("value", PK::Float, "1")}, {},
      {port("value", VT::Float64)}));
  nodes_.push_back(n("util/Math", "Math",
      {p("operation", PK::Choice, "\"add\"", {}, {}, 1.0,
         {"add", "subtract", "multiply", "divide", "modulo", "min", "max", "power"}),
       p("a", PK::Float, "0"), p("b", PK::Float, "0")},
      {port("a", VT::Float64, true), port("b", VT::Float64, true)}, {port("result", VT::Float64)}));
  nodes_.push_back(n("util/Multiply", "Multiply", {},
      {port("a", VT::Float64), port("b", VT::Float64)}, {port("result", VT::Float64)}));
  nodes_.push_back(n("util/Time", "Time",
      {p("fps", PK::Float, "30", 1.0), p("duration", PK::Float, "1", 0.01)}, {},
      {port("seconds", VT::Float64), port("frame", VT::Int32), port("progress", VT::Float64)}));
  nodes_.push_back(n("util/SeedVariations", "Seed Variations",
      {p("base", PK::Integer, "42"), p("step", PK::Integer, "1"), p("count", PK::Integer, "1", 1.0)}, {},
      {port("value", VT::Int32)}));
  nodes_.push_back(n("util/RepeatIndex", "Repeat Index",
      {p("index", PK::Integer, "0", 0.0, 63.0), p("count", PK::Integer, "1", 1.0, 64.0)}, {},
      {port("index", VT::Float64), port("normalized", VT::Float64)}));
  nodes_.push_back(n("util/Random", "Indexed Random",
      {p("seed", PK::Integer, "1"), p("index", PK::Float, "0"),
       p("minimum", PK::Float, "0"), p("maximum", PK::Float, "1")}, {},
      {port("value", VT::Float64)}));
  nodes_.push_back(n("util/Reroute", "Reroute", {}, {port("input", VT::Generic)},
      {port("output", VT::Generic)}));
  nodes_.push_back(n("util/Split", "Split", {}, {port("input", VT::Generic)},
      {port("out_1", VT::Generic), port("out_2", VT::Generic), port("out_3", VT::Generic), port("out_4", VT::Generic)}));
  nodes_.push_back(n("util/Switch", "Switch", {p("which", PK::Integer, "0", 0.0, 1.0)},
      {port("a", VT::Generic), port("b", VT::Generic)}, {port("output", VT::Generic)}));
  nodes_.push_back(n("util/Count", "Count", {}, {port("geometry", VT::Geometry2D)},
      {port("geometry", VT::Geometry2D), port("count", VT::Int32)}));
  nodes_.push_back(n("util/CombineSVGs", "Combine SVGs", {},
      {port("geometry_1", VT::Geometry2D, true), port("geometry_2", VT::Geometry2D, true),
       port("geometry_3", VT::Geometry2D, true), port("geometry_4", VT::Geometry2D, true)},
      {port("geometry", VT::Geometry2D)}));
  std::vector<PortDescriptor> repeat_inputs;
  repeat_inputs.reserve(64);
  for (int index = 0; index < 64; ++index)
    repeat_inputs.push_back(port("iteration_" + std::to_string(index), VT::Geometry2D, true));
  nodes_.push_back(n("util/RepeatCollect", "Repeat Collect", {}, std::move(repeat_inputs),
      {port("geometry", VT::Geometry2D)}));
  nodes_.push_back(n("util/PunchHoles", "Punch Holes", {},
      {port("shells", VT::Geometry2D), port("holes", VT::Geometry2D)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("util/FilterMergeSegments", "Filter/Merge Segments",
      {p("minimum", PK::Float, "1", 0.0)}, {port("geometry", VT::Geometry2D)},
      {port("geometry", VT::Geometry2D)}, false, true));
  nodes_.push_back(n("util/Histogram", "Histogram", {p("buckets", PK::Integer, "5", 2.0)},
      {port("geometry", VT::Geometry2D), port("attribute", VT::AttributeArray)},
      {port("histogram", VT::Histogram)}, false, true));
  nodes_.push_back(n("util/BucketFilter", "Bucket Filter",
      {p("minimum", PK::Integer, "0", 0.0), p("maximum", PK::Integer, "4", 0.0)},
      {port("histogram", VT::Histogram)}, {port("geometry", VT::Geometry2D)}, false, true));

  nodes_.push_back(n("svg/SVGOutput", "SVG Output",
      {p("file_name", PK::String, "\"output\""), p("width", PK::Float, "900", 1.0),
       p("height", PK::Float, "700", 1.0), p("background_color", PK::Color, "\"#ffffff\""),
       p("background", PK::Boolean, "true")}, {port("geometry", VT::Geometry2D), port("surface", VT::Mesh3D, true)},
      {port("preview", VT::Artifact), port("artifact", VT::Artifact, true)}, true));
  nodes_.push_back(n("output/RotaryToolpath", "Rotary Toolpath Output",
      {p("file_name", PK::String, "\"grid\""), p("s_start", PK::Float, "15", 0.0, 230.0, 0.1),
       p("layers", PK::Integer, "2", 1.0, 32.0),
       p("layer_height", PK::Float, "0.2", 0.05, 1.0, 0.05),
       p("bead_width", PK::Float, "0.44", 0.05, 3.0, 0.01),
       p("print_speed", PK::Float, "20", 0.1, 100.0, 1.0),
       p("first_layer", PK::Choice, "\"both\"", {}, {}, 1.0,
         {"both", "theta_rings", "axial_lines"}),
       p("other_layers", PK::Choice, "\"both\"", {}, {}, 1.0,
         {"alternate", "both"}),
       p("anchor_ring_width", PK::Float, "5", 0.0, 30.0, 0.1),
       p("join_connected_paths", PK::Boolean, "false")},
      {port("geometry", VT::Geometry2D), port("surface", VT::Mesh3D)},
      {port("artifact", VT::Artifact)}, true));
  nodes_.push_back(n("output/GradientPNG", "Gradient PNG Output",
      {p("file_name", PK::String, "\"gradient\""), p("width", PK::Integer, "900", 1.0),
       p("height", PK::Integer, "700", 1.0), p("scale", PK::Float, "1", 0.1)},
      {port("field", VT::ScalarField2D)}, {port("image", VT::ImageRGBA8)}, true, true));

  for (auto& node : nodes_) {
    if (has_canvas_dimensions(node.type))
      node.parameters.insert(node.parameters.begin(), p("override_size", PK::Boolean, "false"));
  }

  // A standalone floating-point input still needs an editable value when it
  // has no incoming edge. Represent that fallback as a parameter with the
  // same key, just like the catalog's existing connectable parameters.
  for (auto& node : nodes_) {
    for (const auto& input : node.inputs) {
      if (input.type != ValueType::Float64) continue;
      const auto existing = std::find_if(node.parameters.begin(), node.parameters.end(),
          [&](const ParameterDescriptor& parameter) { return parameter.key == input.key; });
      if (existing == node.parameters.end())
        node.parameters.push_back(p(input.key, PK::Float, "0"));
    }
  }

  // Parameters are connectable typed inputs, matching the original editor's
  // widget/input duality without collapsing everything to an untyped port.
  for (auto& node : nodes_) {
    for (const auto& parameter : node.parameters) {
      const auto existing = std::find_if(node.inputs.begin(), node.inputs.end(),
          [&](const PortDescriptor& input) { return input.key == parameter.key; });
      if (existing != node.inputs.end()) continue;
      ValueType type = ValueType::Float64;
      switch (parameter.kind) {
        case ParameterKind::Float: type = ValueType::Float64; break;
        case ParameterKind::Integer: type = ValueType::Int32; break;
        case ParameterKind::Boolean: type = ValueType::Bool; break;
        case ParameterKind::String:
        case ParameterKind::Choice: type = ValueType::String; break;
        case ParameterKind::Color: type = ValueType::Color; break;
      }
      node.inputs.push_back(port(parameter.key, type, true));
    }
  }

  for (std::size_t index = 0; index < nodes_.size(); ++index)
    by_type_.emplace(nodes_[index].type, index);
}

const NodeDescriptor* NodeCatalog::find(const std::string& type) const {
  const auto found = by_type_.find(type);
  return found == by_type_.end() ? nullptr : &nodes_[found->second];
}

const std::vector<NodeDescriptor>& NodeCatalog::nodes() const noexcept { return nodes_; }

nlohmann::json NodeCatalog::to_json() const {
  auto result = nlohmann::json::array();
  for (const auto& node : nodes_) {
    nlohmann::json item{{"type", node.type}, {"title", node.title},
                        {"category", node.category}, {"version", node.version},
                        {"sink", node.sink}, {"shardable", node.shardable}};
    item["parameters"] = nlohmann::json::array();
    for (const auto& parameter : node.parameters) {
      nlohmann::json value{{"key", parameter.key}, {"label", parameter.label},
                           {"kind", parameter_kind_name(parameter.kind)},
                           {"default", nlohmann::json::parse(parameter.default_json)},
                           {"step", parameter.step}};
      if (parameter.minimum) value["minimum"] = *parameter.minimum;
      if (parameter.maximum) value["maximum"] = *parameter.maximum;
      if (!parameter.choices.empty()) value["choices"] = parameter.choices;
      item["parameters"].push_back(std::move(value));
    }
    const auto ports_to_json = [](const std::vector<PortDescriptor>& ports) {
      auto values = nlohmann::json::array();
      for (const auto& port_value : ports)
        values.push_back({{"key", port_value.key}, {"label", port_value.label},
                          {"type", value_type_name(port_value.type)},
                          {"optional", port_value.optional}});
      return values;
    };
    item["inputs"] = ports_to_json(node.inputs);
    item["outputs"] = ports_to_json(node.outputs);
    result.push_back(std::move(item));
  }
  return result;
}

std::string parameter_kind_name(ParameterKind kind) {
  switch (kind) {
    case ParameterKind::Float: return "float";
    case ParameterKind::Integer: return "integer";
    case ParameterKind::Boolean: return "boolean";
    case ParameterKind::String: return "string";
    case ParameterKind::Color: return "color";
    case ParameterKind::Choice: return "choice";
  }
  return "unknown";
}

}  // namespace shade
