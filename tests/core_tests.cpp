#include "shade/export.hpp"
#include "shade/field_math.hpp"
#include "shade/runtime.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <future>
#include <iostream>
#include <memory>
#include <numeric>
#include <stdexcept>
#include <string>

namespace {

void require(bool condition, const std::string& message) {
  if (!condition) throw std::runtime_error(message);
}

shade::GraphNode node(std::string id, std::string type,
                      shade::Json parameters = shade::Json::object()) {
  return {std::move(id), std::move(type), 1, {}, std::move(parameters)};
}

shade::GraphEdge edge(std::string id, std::string source, std::string source_port,
                      std::string target, std::string target_port) {
  return {std::move(id), {std::move(source), std::move(source_port)},
          {std::move(target), std::move(target_port)}};
}

shade::FieldPtr constant_field(double value) {
  auto field = std::make_shared<shade::ScalarField2D>();
  shade::FieldInstruction instruction;
  instruction.opcode = shade::FieldOpcode::Constant;
  instruction.args[0] = value;
  field->instructions.push_back(instruction);
  field->root = 0;
  return std::const_pointer_cast<const shade::ScalarField2D>(field);
}

shade::GeometryPtr line_crackle(double frequency, double amplitude, std::int32_t seed,
                                shade::FieldPtr amplitude_field = {},
                                shade::FieldPtr noise_field = {}) {
  auto geometry = std::make_shared<shade::Geometry2D>();
  geometry->add_polyline({{0, 0}, {100, 0}}, false, {});
  shade::InputMap inputs{{"geometry", std::const_pointer_cast<const shade::Geometry2D>(geometry)}};
  if (amplitude_field) inputs["amplitude_field"] = std::move(amplitude_field);
  if (noise_field) inputs["noise_field"] = std::move(noise_field);
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto result = shade::execute_node({
      node("crackle", "deform/LineCrackle",
           {{"frequency", frequency}, {"amplitude", amplitude}, {"seed", seed}}),
      inputs, render, cancellation});
  return std::get<shade::GeometryPtr>(result.outputs.at("geometry"));
}

shade::GraphDocument example_graph() {
  shade::GraphDocument graph;
  graph.graph_id = "scheduler-test";
  graph.nodes = {
      node("line", "generate/Line", {{"x1", 0}, {"y1", 0}, {"x2", 100}, {"y2", 100}}),
      node("rotate", "deform/Rotate", {{"angle", 0}, {"cx", 50}, {"cy", 50}}),
      node("output", "svg/SVGOutput", {{"file_name", "test"}, {"width", 100}, {"height", 100},
                                         {"background", false}}),
      node("unrelated", "util/Float", {{"value", 99}}),
  };
  graph.edges = {
      edge("e1", "line", "geometry", "rotate", "geometry"),
      edge("e2", "rotate", "geometry", "output", "geometry"),
  };
  graph.selected_output = "output";
  return graph;
}

void gradient_math_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto run = [&](shade::Json parameters, shade::InputMap inputs = {}, unsigned version = 2) {
    auto n = node("math", "gradient/Math", std::move(parameters));
    n.type_version = version;
    return shade::execute_node({n, inputs, render, cancellation});
  };
  const auto field = [](const shade::NodeResult& result) {
    require(result.diagnostics.empty(), "Gradient Math returned a diagnostic");
    return std::get<shade::FieldPtr>(result.outputs.at("field"));
  };
  const double pi = std::acos(-1.0);
  struct Case { const char* operation; double a, b, c, expected; };
  const std::vector<Case> cases{
    {"add", 2, 3, 0, 5}, {"subtract", 2, 3, 0, -1},
    {"multiply", -2, 3, 0, -6}, {"divide", 3, 2, 0, 1.5},
    {"multiply_add", 2, 3, 4, 10}, {"power", 2, 3, 0, 8},
    {"logarithm", 8, 2, 0, 3}, {"modulo", -5.5, 2, 0, -1.5},
    {"floored_modulo", -5.5, 2, 0, .5},
    {"absolute", -2, 0, 0, 2}, {"negate", 3, 0, 0, -3},
    {"sign", -4, 0, 0, -1}, {"square", -4, 0, 0, 16},
    {"square_root", 9, 0, 0, 3}, {"inverse_square_root", 4, 0, 0, .5},
    {"cube_root", -8, 0, 0, -2}, {"reciprocal", 4, 0, 0, .25},
    {"exp", 1, 0, 0, std::exp(1.)}, {"exp2", 3, 0, 0, 8},
    {"ln", std::exp(2.), 0, 0, 2}, {"log2", 16, 0, 0, 4},
    {"log10", 1000, 0, 0, 3}, {"min", -3, 4, 0, -3}, {"max", -3, 4, 0, 4},
    {"smooth_min", 2, 2, 4, 1}, {"smooth_max", 2, 2, 4, 3},
    {"hypot", 3, 4, 0, 5},
    {"sin", -pi / 2, 0, 0, -1}, {"cos", pi, 0, 0, -1},
    {"tan", pi / 4, 0, 0, 1}, {"asin", .5, 0, 0, pi / 6},
    {"acos", .5, 0, 0, pi / 3}, {"atan", 1, 0, 0, pi / 4},
    {"atan2", 1, -1, 0, 3 * pi / 4},
    {"sinh", 1, 0, 0, std::sinh(1.)}, {"cosh", 1, 0, 0, std::cosh(1.)},
    {"tanh", 1, 0, 0, std::tanh(1.)}, {"asinh", std::sinh(1.), 0, 0, 1},
    {"acosh", std::cosh(1.), 0, 0, 1}, {"atanh", std::tanh(1.), 0, 0, 1},
    {"degrees", pi, 0, 0, 180}, {"radians", 180, 0, 0, pi},
    {"floor", -1.6, 0, 0, -2}, {"ceil", -1.6, 0, 0, -1},
    {"round", -1.5, 0, 0, -2}, {"truncate", -1.6, 0, 0, -1},
    {"fraction", -1.25, 0, 0, .75}, {"snap", -1.25, .5, 0, -1.5},
    {"wrap", -3, 1, 4, 3}, {"ping_pong", -3, 2, 0, 1},
    {"less_than", 2, 3, 0, 1}, {"less_equal", 3, 3, 0, 1},
    {"greater_than", 2, 3, 0, 0}, {"greater_equal", 3, 3, 0, 1},
    {"equal", 3, 3, 0, 1}, {"not_equal", 3, 3, 0, 0}, {"compare", .4, .5, .2, 1},
    {"step", .25, .5, 0, 0}, {"smoothstep", .25, 0, 1, .15625},
    {"clamp", 5, 3, 1, 3}, {"saturate", -3, 0, 0, 0}, {"lerp", 2, 6, .25, 3},
    {"scale", 2, 3, 0, 6}, {"add scalar", 2, 3, 0, 5},
  };
  shade::NodeCatalog catalog;
  const auto* descriptor = catalog.find("gradient/Math");
  require(descriptor && descriptor->version == 2, "Gradient Math catalog version");
  const auto& choices = descriptor->parameters.front().choices;
  require(choices.size() == cases.size(), "missing Gradient Math operation test");
  auto linear = std::make_shared<shade::ScalarField2D>();
  linear->instructions.push_back({shade::FieldOpcode::LinearY, {0, 100}, -1, -1});
  linear->root = 0;
  linear->shape = shade::CanvasShape{100, 100};
  const auto offset = shade::execute_node({node("offset", "gradient/Offset", {{"offset_y", 10}}),
      {{"input", shade::FieldPtr(linear)}}, render, cancellation});
  const auto shifted = std::get<shade::FieldPtr>(offset.outputs.at("output"));
  require(std::abs(shifted->sample(0, 50) - .4) < 1e-12, "offset test fixture");
  // Every operation exercises both the linear and recursive expression
  // evaluators; a shifted constant forces the latter without changing values.
  for (const auto& t : cases) {
    require(std::find(choices.begin(), choices.end(), t.operation) != choices.end(),
            std::string("unlisted operation ") + t.operation);
    auto inputs = shade::InputMap{{"a", constant_field(t.a)}, {"b", constant_field(t.b)},
        {"c", constant_field(t.c)}};
    const shade::Json parameters{{"operation", t.operation}, {"value_a", t.a},
        {"value", t.b}, {"value_c", t.c}};
    const auto scalar = field(run(parameters));
    const auto connected = field(run(parameters, inputs));
    const auto constant_offset = shade::execute_node({node("offset", "gradient/Offset", {{"offset_y", 10}}),
        {{"input", constant_field(t.a)}}, render, cancellation});
    inputs["a"] = std::get<shade::FieldPtr>(constant_offset.outputs.at("output"));
    const auto recursive = field(run(parameters, inputs));
    for (const auto& f : {scalar, connected, recursive})
      require(std::abs(f->sample(7, 50) - t.expected) < 1e-10,
              std::string("Gradient Math incorrect: ") + t.operation);
  }
  // A/B/C all vary in space, and the third operand is rebased when the
  // compiled field is appended as another expression's operand.
  const auto ternary = field(run({{"operation", "multiply_add"}},
      {{"a", shade::FieldPtr(linear)}, {"b", constant_field(2)}, {"c", shifted}}));
  const auto nested = field(run({{"operation", "subtract"}},
      {{"a", constant_field(3)}, {"b", ternary}}));
  require(nested->shape.has_value() && std::abs(nested->sample(0, 50) - 1.6) < 1e-12,
          "nested field or third operand lost during compilation");
  const auto repeated = field(run({{"operation", "multiply_add"}},
      {{"a", shade::FieldPtr(linear)}, {"b", shade::FieldPtr(linear)}, {"c", shade::FieldPtr(linear)}}));
  require(repeated->instructions.size() == 2 && std::abs(repeated->sample(0, 50) - .75) < 1e-12,
          "repeated input field should be shared");
  require(std::abs(field(run({{"operation", "multiply"}}, {{"a", shade::FieldPtr(linear)},
      {"value", 4.0}}))->sample(0, 50) - 2.0) < 1e-12, "wired scalar fallback ignored");
  require(field(run({{"operation", "scale"}, {"value", 3.0}, {"clamp_output", true}},
      {{"a", constant_field(.6)}, {"b", constant_field(0)}}))->sample(0, 0) == 1.0,
      "old scale alias or output clipping changed");
  require(field(run({{"operation", "subtract"}}, {{"a", constant_field(.2)},
      {"b", constant_field(.8)}}, 1))->sample(0, 0) == 0.0, "legacy clipping changed");
  for (const auto& t : std::vector<Case>{
      {"divide", 1, 0, 0, 0}, {"modulo", 1, 0, 0, 0}, {"square_root", -1, 0, 0, 0},
      {"power", -1, .5, 0, 0}, {"logarithm", 2, 1, 0, 0}, {"ln", 0, 0, 0, 0},
      {"asin", 2, 0, 0, 0}, {"exp", 1000, 0, 0, 0}, {"reciprocal", 0, 0, 0, 0}}) {
    const auto f = field(run({{"operation", t.operation}, {"value_a", t.a}, {"value", t.b}}));
    require(f->sample(0, 0) == 0.0, std::string("invalid math must produce finite zero: ") + t.operation);
  }
  require(!run({{"operation", "not_a_math_operation"}}).diagnostics.empty(), "unknown math operation accepted");
  shade::GraphDocument old;
  old.nodes = {node("math", "gradient/Math", {{"operation", "add"}, {"value", .5}})};
  const auto migrated = shade::GraphDocument::from_json(old.to_json()).nodes.front();
  require(migrated.type_version == 2 && migrated.parameters.at("clamp_output") == true,
          "old Gradient Math should migrate with clipping enabled");
}

void frustum_taper_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto run = [&](shade::GraphNode n) {
    return shade::execute_node({n, {}, render, cancellation});
  };
  for (double base : {59.0, 57.0}) {
    for (double taper : {5.0, 0.0, -5.0}) {
      auto n = node("surface", "3d/FrustumSurface",
          {{"base_radius", base}, {"taper_degrees", taper}, {"axial_length", 120.0}});
      n.type_version = 2;
      const auto result = run(n);
      const auto& s = *std::get<shade::MeshPtr>(result.outputs.at("mesh"))->surface;
      const double expected = base - 120.0 * std::tan(taper * std::acos(-1.0) / 180.0);
      require(std::abs(s.radius_end - expected) < 1e-10 && s.radius_start == base &&
              s.axial_length == 120.0, "frustum taper/axial dimensions incorrect");
      require(std::abs(s.width - 2 * std::acos(-1.0) * base) < 1e-10 &&
              std::abs(s.height - std::hypot(120.0, expected - base)) < 1e-10,
              "frustum automatic chart dimensions incorrect");
    }
  }
  for (double taper : {90.0, -90.0, 45.0}) {
    const auto result = run(node("invalid", "3d/FrustumSurface",
        {{"base_radius", 59.0}, {"taper_degrees", taper}, {"axial_length", 120.0}}));
    require(result.outputs.empty() && !result.diagnostics.empty(), "invalid taper accepted");
  }
  shade::GraphDocument old;
  old.nodes = {node("surface", "3d/FrustumSurface",
      {{"radius_start", 60.0}, {"radius_end", 50.0}, {"axial_length", 200.0}})};
  const auto migrated = shade::GraphDocument::from_json(old.to_json()).nodes.front();
  require(migrated.type_version == 2 && !migrated.parameters.contains("radius_end") &&
          !migrated.parameters.contains("radius_start"), "legacy frustum not migrated");
  const auto result = run(migrated);
  const auto& surface = *std::get<shade::MeshPtr>(result.outputs.at("mesh"))->surface;
  require(std::abs(surface.radius_end - 50.0) < 1e-10, "legacy frustum geometry changed");
}

void multi_layer_viewer_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto surface = std::get<shade::MeshPtr>(shade::execute_node({
      node("surface", "3d/FrustumSurface", {{"radius_start", 60.0}, {"radius_end", 50.0},
           {"domain_width", 100.0}, {"domain_height", 200.0}, {"axial_length", 200.0}}),
      {}, render, cancellation}).outputs.at("mesh"));
  auto lines = std::make_shared<shade::Geometry2D>();
  shade::PathStyle style;
  style.stroke = shade::ColorRGBA::parse("#ff000080");
  style.stroke_width = 0.4;
  lines->add_polyline({{0, 100}, {100, 100}}, false, style);
  const auto make = [&](shade::Json p) {
    return std::get<shade::MeshPtr>(shade::execute_node({
        node("ribbon", "3d/SurfaceStrokeMesh", std::move(p)),
        {{"surface", surface}, {"geometry", shade::GeometryPtr(lines)}},
        render, cancellation}).outputs.at("mesh"));
  };
  const auto a = make({{"radial_offset", 0.0}});
  const auto b = make({{"radial_offset", 0.0}, {"surface_axial_offset", 2.0},
                      {"override_color", true}, {"color", "#0000ff80"}});
  require(a->materials[0].to_hex() == "#ff000080" &&
          b->materials[0].to_hex() == "#0000ff80", "ribbon material RGBA lost");
  require(std::abs(b->positions[2] - a->positions[2] - 2.0) < 1e-5 &&
          std::abs(b->positions[0] - a->positions[0] + 0.1) < 1e-5,
          "surface axial offset must follow the taper");
  const auto result = shade::execute_node({
      node("viewer", "3d/Viewer3D", {{"surface_inset", 0.6}, {"surface_opacity", 0.75},
           {"mesh_1_spin", -3.0}, {"mesh_2_spin", 3.0}}),
      {{"surface", surface}, {"mesh_1", a}, {"mesh_2", b}}, render, cancellation});
  require(std::get<shade::MeshPtr>(result.outputs.at("mesh_1")) == a &&
          std::get<shade::MeshPtr>(result.outputs.at("mesh_2")) == b,
          "viewer merged or copied rotating layers");
  const auto inset = std::get<shade::MeshPtr>(result.outputs.at("surface"));
  require(std::abs(inset->positions[0] - 59.4) < 1e-5 &&
          surface->positions[0] == 60.0F, "inset must not mutate source");
  require(std::get<double>(result.outputs.at("mesh_1_spin")) == -3.0 &&
          std::get<double>(result.outputs.at("mesh_2_spin")) == 3.0 &&
          std::get<double>(result.outputs.at("surface_opacity")) == 0.75,
          "viewer layer defaults lost");
  const auto legacy = shade::execute_node({node("viewer", "3d/Viewer3D"),
      {{"mesh", a}}, render, cancellation});
  require(std::get<shade::MeshPtr>(legacy.outputs.at("mesh")) == a,
          "legacy Viewer3D mesh input broke");
}

void surface_stroke_mesh_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto surface = std::get<shade::MeshPtr>(shade::execute_node({
      node("surface", "3d/CylinderSurface", {{"radius_start", 20.0}, {"domain_width", 100.0},
           {"domain_height", 40.0}, {"axial_length", 40.0}}),
      {}, render, cancellation}).outputs.at("mesh"));
  auto geometry = std::make_shared<shade::Geometry2D>();
  shade::PathStyle style;
  style.stroke_width = 2.0;
  geometry->add_polyline({{0.0, 10.0}, {100.0, 10.0}}, false, style);
  const shade::InputMap inputs{{"surface", surface}, {"geometry", shade::GeometryPtr(geometry)}};
  const auto make = [&](shade::Json parameters) {
    return std::get<shade::MeshPtr>(shade::execute_node({
        node("ribbon", "3d/SurfaceStrokeMesh", std::move(parameters)),
        inputs, render, cancellation}).outputs.at("mesh"));
  };
  const auto mesh = make({{"radial_offset", 2.0}, {"rotation_degrees", 90.0},
                         {"axial_offset", 3.0}, {"max_segment_length", 100.0}});
  require(mesh->positions.size() >= 73*2*3, "full ring was collapsed to a chord");
  require(mesh->indices.size() == (mesh->positions.size()/6 - 1)*6 &&
          mesh->material_ids.size() == mesh->indices.size()/3,
          "ribbon triangle/material count incorrect");
  for (std::size_t i = 0; i < mesh->positions.size(); i += 3)
    require(std::abs(std::hypot(mesh->positions[i], mesh->positions[i+1]) - 22.0) < 1e-4,
            "ribbon radial offset wrong");
  require(std::abs(mesh->positions[0]) < 1e-5 &&
          std::abs(mesh->positions[1] - 22.0) < 1e-5 &&
          std::abs(mesh->positions[2] - 12.0) < 1e-5 &&
          std::abs(mesh->positions[5] - 14.0) < 1e-5,
          "rotation, axial translation or ribbon width wrong");
  for (int i = 0; i < 6; ++i)
    require(std::abs(mesh->positions[i] - mesh->positions[mesh->positions.size()-6+i]) < 1e-5,
            "full ring seam mismatch");
  for (auto index : mesh->indices)
    require(index < mesh->positions.size()/3, "ribbon index out of range");
  const auto hidden = make({{"width_scale", 0.0}});
  require(hidden->indices.empty(), "zero width scale should hide layer");
  auto axial = std::make_shared<shade::Geometry2D>();
  axial->add_polyline({{0, 0}, {0, 40}}, false, style);
  const auto physical = std::get<shade::MeshPtr>(shade::execute_node({
      node("physical", "3d/SurfaceStrokeMesh", {{"radial_offset", 0.0}, {"width_mode", "physical"}}),
      {{"surface", surface}, {"geometry", shade::GeometryPtr(axial)}},
      render, cancellation}).outputs.at("mesh"));
  const double chord = std::hypot(physical->positions[0] - physical->positions[3],
                                  physical->positions[1] - physical->positions[4]);
  require(std::abs(chord - 2.0) < 0.002, "physical width compensation incorrect");
}

void staggered_surface_preview_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto mesh = std::get<shade::MeshPtr>(shade::execute_node({
      node("surface", "3d/FrustumSurface", {{"radius_start", 60.0}, {"radius_end", 50.0},
           {"domain_width", 120.0}, {"domain_height", 40.0}, {"columns", 6}, {"rows", 4},
           {"grid_pattern", "staggered_triangles"}}),
      {}, render, cancellation}).outputs.at("mesh"));
  require(mesh->positions.size() == 6*5*3 && mesh->indices.size() == 6*4*6,
          "staggered mesh topology count incorrect");
  const auto expected = mesh->surface->position(10, 10);
  for (int i = 0; i < 3; ++i)
    require(std::abs(mesh->positions[18+i] - expected[i]) < 1e-5,
            "odd row not shifted by half a cell");
  require(mesh->indices[0] == 0 && mesh->indices[1] == 1 && mesh->indices[2] == 6,
          "even row triangle connectivity incorrect");
  const auto grid = std::get<shade::GeometryPtr>(shade::execute_node({
      node("grid", "3d/SurfaceGrid"), {{"surface", mesh}}, render, cancellation}).outputs.at("geometry"));
  require(grid->path_count() == 5 + 2*6*4, "staggered grid edge count incorrect");
  const auto diagonal = grid->path_points(5);
  require(diagonal[0][0] == 0 && diagonal[1][0] == -10,
          "staggered seam edge lost its unwrapped coordinate");
  const auto wrapped = std::get<shade::GeometryPtr>(shade::execute_node({
      node("wrap", "deform/SurfaceWrap"), {{"surface", mesh}, {"geometry", grid}},
      render, cancellation}).outputs.at("geometry"));
  const auto with_surface = shade::execute_node({
      node("output", "svg/SVGOutput", {{"width", 120.0}, {"height", 40.0}}),
      {{"surface", mesh}, {"geometry", wrapped}}, render, cancellation});
  const auto preview = std::get<shade::ArtifactPtr>(with_surface.outputs.at("preview"));
  require(preview->preview_surface && preview->preview_surface->radius_end == 50.0,
          "SVG preview lost surface dimensions");
  const auto plain = std::get<shade::ArtifactPtr>(shade::execute_node({
      node("output", "svg/SVGOutput", {{"width", 120.0}, {"height", 40.0}}),
      {{"geometry", wrapped}}, render, cancellation}).outputs.at("preview"));
  require(!plain->preview_surface && plain->bytes == preview->bytes,
          "surface preview changed exported SVG bytes");
}

void surface_moire_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto mesh = std::get<shade::MeshPtr>(shade::execute_node({
      node("surface", "3d/FrustumSurface", {{"domain_width", 400.0}, {"domain_height", 200.0},
           {"radius_start", 60.0}, {"radius_end", 50.0}, {"columns", 12}, {"rows", 5}}),
      {}, render, cancellation}).outputs.at("mesh"));
  require(mesh->surface.has_value(), "frustum lost parameter domain");
  require(mesh->positions.size() == 12 * 6 * 3 && mesh->indices.size() == 12 * 5 * 6,
          "surface topology has duplicate seam vertices or wrong triangle count");
  const auto& s = *mesh->surface;
  require(s.position(0, 25) == s.position(400, 25), "surface positions disagree at seam");
  require(std::abs(s.radius(200) - 50.0) < 1e-9, "taper radius wrong");
  const shade::InputMap surface_input{{"surface", mesh}};
  const auto noise = std::get<shade::FieldPtr>(shade::execute_node({
      node("noise", "gradient/SurfacePerlin", {{"noise_scale", 23.0}, {"seed", 17}}),
      surface_input, render, cancellation}).outputs.at("field"));
  for (double y : {0.0, 37.0, 200.0}) {
    require(std::abs(noise->sample(0, y) - noise->sample(400, y)) < 1e-12,
            "surface noise seam discontinuity");
    require(std::abs(noise->sample(-0.25, y) - noise->sample(399.75, y)) < 1e-12,
            "negative surface coordinate did not wrap");
    const double h = 0.001;
    require(std::abs((noise->sample(h, y) - noise->sample(0, y)) -
                     (noise->sample(400+h, y) - noise->sample(400, y))) < 1e-12,
            "surface noise seam slope discontinuity");
  }
  require(std::abs(noise->sample(43, 37) - noise->sample(91, 37)) > 1e-6,
          "surface noise is constant");
  const auto shifted = std::get<shade::FieldPtr>(shade::execute_node({
      node("offset", "gradient/Offset", {{"offset_x", 19.0}}),
      {{"input", noise}}, render, cancellation}).outputs.at("output"));
  require(std::abs(shifted->sample(0, 37) - shifted->sample(400, 37)) < 1e-12,
          "recursive field evaluation lost surface periodicity");
  require(std::abs(shifted->sample(0, 37) - noise->sample(-19, 37)) < 1e-12,
          "surface offset did not resample");
  const auto grid = std::get<shade::GeometryPtr>(shade::execute_node({
      node("grid", "3d/SurfaceGrid"), surface_input, render, cancellation}).outputs.at("geometry"));
  require(grid->path_count() == 6 + 12, "grid repeats seam meridian");
  const auto spiral = std::get<shade::GeometryPtr>(shade::execute_node({
      node("spiral", "3d/SurfaceGrid", {{"pattern", "horizontal"}, {"theta_path", "spiral"}}),
      surface_input, render, cancellation}).outputs.at("geometry"));
  const auto spiral_points = spiral->path_points(0);
  require(spiral->path_count() == 1 && spiral_points.front()[0] == 0 && spiral_points.front()[1] == 0 &&
          spiral_points.back()[0] == 2000 && spiral_points.back()[1] == 200, "spiral must make one turn per row");
  const auto triangles = std::get<shade::GeometryPtr>(shade::execute_node({
      node("triangles", "3d/SurfaceGrid", {{"pattern", "triangles"}}),
      surface_input, render, cancellation}).outputs.at("geometry"));
  require(triangles->path_count() == 6 + 12 + 12 * 5, "triangular wireframe wrong");
  auto stroke = std::make_shared<shade::Geometry2D>();
  stroke->add_polyline({{-10, 25}, {10, 25}}, false, {});
  const auto wrapped = std::get<shade::GeometryPtr>(shade::execute_node({
      node("wrap", "deform/SurfaceWrap"),
      {{"surface", mesh}, {"geometry", shade::GeometryPtr(stroke)}}, render, cancellation}).outputs.at("geometry"));
  require(wrapped->path_count() == 2, "wrap should split crossing stroke");
  require(wrapped->path_points(0).front()[0] == 390 &&
          wrapped->path_points(0).back()[0] == 400 &&
          wrapped->path_points(1).front()[0] == 0 &&
          wrapped->path_points(1).back()[0] == 10, "wrap endpoints incorrect");
  auto lines = std::make_shared<shade::Geometry2D>();
  lines->add_polyline({{10, 0}, {10, 1}}, false, {});
  lines->add_polyline({{10, 199}, {10, 200}}, false, {});
  const auto widths = std::get<shade::GeometryPtr>(shade::execute_node({
      node("width", "deform/SurfaceStrokeWidth"),
      {{"surface", mesh}, {"geometry", shade::GeometryPtr(lines)}}, render, cancellation}).outputs.at("geometry"));
  require(widths->path_count() == 2 && widths->path_style(1).stroke_width >
          widths->path_style(0).stroke_width, "constant physical width needs wider UV meridians at small radius");
}

void catalog_test() {
  shade::NodeCatalog catalog;
  require(catalog.nodes().size() == 93, "catalog must expose all 93 node types");
  require(catalog.find("generate/VoronoiFracture") != nullptr, "Voronoi node missing");
  require(catalog.find("generate/LineGrid") != nullptr, "Line Grid node missing");
  require(catalog.find("svg/SVGOutput") != nullptr, "SVG output missing");
  require(catalog.find("svg/SVGOutput")->inputs.front().type == shade::ValueType::Geometry2D,
          "SVG output must have typed geometry input");
  for (const auto& descriptor : catalog.nodes()) {
    for (const auto& input : descriptor.inputs) {
      if (input.type != shade::ValueType::Float64) continue;
      require(std::any_of(descriptor.parameters.begin(), descriptor.parameters.end(),
                  [&](const auto& parameter) {
                    return parameter.key == input.key &&
                           parameter.kind == shade::ParameterKind::Float;
                  }),
              descriptor.type + "." + input.key +
                  " must have a default for its unconnected float input");
    }
  }
}

void rotary_toolpath_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto surface = std::get<shade::MeshPtr>(shade::execute_node({
      node("surface", "3d/FrustumSurface", {{"domain_width", 360.0}, {"domain_height", 200.0},
          {"radius_start", 60.0}, {"radius_end", 42.5022673}, {"axial_length", 200.0}}),
      {}, render, cancellation}).outputs.at("mesh"));
  auto geometry = std::make_shared<shade::Geometry2D>();
  geometry->add_polyline({{0, 20}, {360, 20}}, false, {});
  geometry->add_polyline({{359, 30}, {361, 30}}, false, {});
  geometry->add_polyline({{10, -5}, {10, 5}}, false, {});
  const auto result = shade::execute_node({
      node("rotary", "output/RotaryToolpath", {{"layers", 4}, {"first_layer", "theta_rings"},
          {"other_layers", "alternate"}, {"anchor_ring_width", 5}}),
      {{"surface", surface}, {"geometry", shade::GeometryPtr(geometry)}}, render, cancellation});
  require(result.diagnostics.empty(), "rotary export rejected valid paths");
  const auto artifact = std::get<shade::ArtifactPtr>(result.outputs.at("artifact"));
  const auto job = shade::Json::parse(artifact->bytes.begin(), artifact->bytes.end());
  require(job["schema"] == "cylpath-v1" && job["print"]["layers"] == 4, "rotary schema");
  require(job["print"]["first_layer"] == "theta_rings" &&
          job["print"]["other_layers"] == "alternate" &&
          job["print"]["anchor_ring_width_mm"] == 5, "rotary layer settings");
  require(job["paths"][0][1][1] == 360 && job["paths"][1][1][1] == 361,
          "rotary export lost winding");
  require(job["paths"][2][0][0] == 15 && job["paths"][2][1][0] == 20,
          "rotary axial clipping/offset incorrect");
  auto pieces = std::make_shared<shade::Geometry2D>();
  pieces->add_polyline({{0, 20}, {360, 30}}, false, {});
  pieces->add_polyline({{0, 30}, {360, 40}}, false, {});
  pieces->add_polyline({{0, 40}, {360, 50}}, false, {});
  const auto joined = shade::execute_node({
      node("rotary", "output/RotaryToolpath", {{"join_connected_paths", true}}),
      {{"surface", surface}, {"geometry", shade::GeometryPtr(pieces)}}, render, cancellation});
  require(joined.diagnostics.empty(), "joined rotary export failed");
  const auto joined_artifact = std::get<shade::ArtifactPtr>(joined.outputs.at("artifact"));
  const auto joined_job = shade::Json::parse(joined_artifact->bytes.begin(), joined_artifact->bytes.end());
  require(joined_job["paths"].size() == 1 && joined_job["paths"][0].back()[1] == 1080,
          "seam pieces must retain continuous winding");
}

void all_nodes_dispatch_test() {
  shade::NodeCatalog catalog;
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  for (const auto& descriptor : catalog.nodes()) {
    shade::Json parameters = shade::Json::object();
    for (const auto& parameter : descriptor.parameters)
      parameters[parameter.key] = shade::Json::parse(parameter.default_json);
    const auto graph_node = node("smoke", descriptor.type, std::move(parameters));
    const shade::InputMap inputs;
    const auto result = shade::execute_node({graph_node, inputs, render, cancellation});
    require(std::none_of(result.diagnostics.begin(), result.diagnostics.end(),
        [](const auto& diagnostic) { return diagnostic.code == "node.unimplemented"; }),
        "catalog node has no C++ dispatcher: " + descriptor.type);
  }
}

void graph_validation_test() {
  shade::NodeCatalog catalog;
  auto graph = example_graph();
  shade::CompiledGraph compiled(graph, catalog);
  require(compiled.valid(), "example graph should compile");
  require(compiled.topological_order().size() == graph.nodes.size(), "topological order incomplete");
  require(compiled.ancestors_of({"output"}).size() == 3, "selected sink ancestors incorrect");
  const auto round_trip = shade::GraphDocument::from_json(graph.to_json());
  require(round_trip.graph_id == graph.graph_id && round_trip.nodes.size() == graph.nodes.size() &&
              round_trip.edges.size() == graph.edges.size(),
          "graph schema round-trip changed the document");

  graph.edges.push_back(edge("bad", "unrelated", "value", "output", "geometry"));
  shade::CompiledGraph mismatched(graph, catalog);
  require(!mismatched.valid(), "typed mismatch should be rejected");

  shade::GraphDocument cyclic;
  cyclic.nodes = {node("a", "util/Reroute"), node("b", "util/Reroute")};
  cyclic.edges = {edge("a-b", "a", "output", "b", "input"),
                  edge("b-a", "b", "output", "a", "input")};
  shade::CompiledGraph cycle(cyclic, catalog);
  require(!cycle.valid(), "cycle should be rejected");

  auto invalid_parameter = example_graph();
  invalid_parameter.nodes.front().parameters["stroke_width"] = "wide";
  invalid_parameter.nodes.front().parameters["legacy_typo"] = 1;
  shade::CompiledGraph bad_parameter(invalid_parameter, catalog);
  require(!bad_parameter.valid(), "invalid or unknown parameters should be rejected");
  require(std::any_of(bad_parameter.diagnostics().begin(), bad_parameter.diagnostics().end(),
      [](const auto& diagnostic) { return diagnostic.code == "node.parameter.type"; }),
      "wrong parameter type diagnostic missing");
  require(std::any_of(bad_parameter.diagnostics().begin(), bad_parameter.diagnostics().end(),
      [](const auto& diagnostic) { return diagnostic.code == "node.parameter.unknown"; }),
      "unknown parameter diagnostic missing");
}

void incremental_runtime_test() {
  shade::Runtime runtime({4, 64 * 1024 * 1024});
  const auto diagnostics = runtime.load_graph(example_graph());
  require(diagnostics.empty(), "load emitted diagnostics");
  runtime.set_active_sinks({"output"});
  shade::RenderContext first;
  first.revision = 1;
  const auto initial = runtime.evaluate(first);
  require(!initial.cancelled, "initial evaluation cancelled");
  require(initial.executed_nodes.size() == 3, "initial evaluation should skip unrelated branch");
  require(std::find(initial.executed_nodes.begin(), initial.executed_nodes.end(), "unrelated") ==
              initial.executed_nodes.end(),
          "unrelated node executed");
  const auto sink = initial.sinks.find("output");
  require(sink != initial.sinks.end(), "sink output missing");
  require(sink->second.contains("preview"), "SVG preview missing");
  require(std::holds_alternative<shade::ArtifactPtr>(sink->second.at("preview")),
          "SVG preview was not serialized as an artifact");
  require(!sink->second.contains("artifact"), "live evaluation exposed the export artifact");

  const auto edit_diagnostics = runtime.apply_parameter("rotate", "angle", 45, 2);
  require(edit_diagnostics.empty(), "parameter edit failed");
  shade::RenderContext second;
  second.revision = 2;
  const auto changed = runtime.evaluate(second);
  require(changed.executed_nodes.size() == 2, "edit should run rotate and output only");
  require(std::find(changed.executed_nodes.begin(), changed.executed_nodes.end(), "line") ==
              changed.executed_nodes.end(),
          "cached upstream generator reran");

  const auto cached = runtime.evaluate(second);
  require(cached.executed_nodes.empty(), "unchanged graph should be a complete cache hit");

  shade::RenderContext exporting = second;
  exporting.revision = 3;
  exporting.export_artifacts = true;
  const auto exported = runtime.evaluate(exporting);
  require(exported.executed_nodes.size() == 1 && exported.executed_nodes.front() == "output",
          "export should only rerun the sink serializer");
  require(exported.sinks.at("output").contains("artifact"), "SVG artifact missing from export");

  shade::RenderContext restored = second;
  restored.revision = 4;
  require(runtime.evaluate(restored).executed_nodes.size() == 1,
          "leaving export mode should only restore the preview sink");

  const auto unrelated_edit = runtime.apply_parameter("unrelated", "value", 100, 5);
  require(unrelated_edit.empty(), "unrelated parameter edit failed");
  shade::RenderContext fourth;
  fourth.revision = 5;
  const auto unaffected = runtime.evaluate(fourth);
  require(unaffected.executed_nodes.empty(),
          "an unrelated edit executed nodes on the selected output path");

  auto structural = runtime.graph()->document();
  structural.nodes.push_back(node("reroute", "util/Reroute"));
  structural.edges.erase(std::remove_if(structural.edges.begin(), structural.edges.end(),
      [](const auto& item) { return item.id == "e2"; }), structural.edges.end());
  structural.edges.push_back(edge("rotate-reroute", "rotate", "geometry", "reroute", "input"));
  structural.edges.push_back(edge("reroute-output", "reroute", "output", "output", "geometry"));
  require(runtime.apply_edits(std::move(structural), 6).empty(),
          "batched structural edit failed");
  shade::RenderContext sixth;
  sixth.revision = 6;
  const auto rewired = runtime.evaluate(sixth);
  require(rewired.executed_nodes.size() == 2 &&
              std::find(rewired.executed_nodes.begin(), rewired.executed_nodes.end(), "line") ==
                  rewired.executed_nodes.end() &&
              std::find(rewired.executed_nodes.begin(), rewired.executed_nodes.end(), "rotate") ==
                  rewired.executed_nodes.end(),
          "structural edit discarded unaffected upstream cache entries");
}

void svg_preview_background_test() {
  auto geometry = std::make_shared<shade::Geometry2D>();
  geometry->add_polyline({{0, 0}, {100, 100}}, false, {});
  const shade::InputMap inputs{{"geometry", std::const_pointer_cast<const shade::Geometry2D>(geometry)}};
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;

  const auto with_background = shade::execute_node({
      node("output", "svg/SVGOutput", {{"background", true}, {"background_color", "#123456"}}),
      inputs, render, cancellation});
  const auto background_preview = std::get<shade::ArtifactPtr>(with_background.outputs.at("preview"));
  const std::string background_svg(background_preview->bytes.begin(), background_preview->bytes.end());
  require(background_svg.find("<rect width=\"100%\" height=\"100%\" fill=\"#123456\"/>") != std::string::npos,
          "SVG preview did not include the selected background color");

  const auto without_background = shade::execute_node({
      node("output", "svg/SVGOutput", {{"background", false}, {"background_color", "#123456"}}),
      inputs, render, cancellation});
  const auto transparent_preview = std::get<shade::ArtifactPtr>(without_background.outputs.at("preview"));
  const std::string transparent_svg(transparent_preview->bytes.begin(), transparent_preview->bytes.end());
  require(transparent_svg.find("<rect ") == std::string::npos,
          "SVG preview included a background while the setting was disabled");
}

void parallel_scheduler_test() {
  shade::GraphDocument graph;
  graph.graph_id = "parallel-test";
  graph.nodes = {
      node("left", "generate/VoronoiFracture", {{"cells", 500}, {"seed", 11}}),
      node("right", "generate/VoronoiFracture", {{"cells", 500}, {"seed", 22}}),
      node("merge", "util/CombineSVGs"),
      node("output", "svg/SVGOutput", {{"file_name", "parallel"}}),
  };
  graph.edges = {
      edge("left-merge", "left", "geometry", "merge", "geometry_1"),
      edge("right-merge", "right", "geometry", "merge", "geometry_2"),
      edge("merge-output", "merge", "geometry", "output", "geometry"),
  };
  graph.selected_output = "output";
  shade::Runtime runtime({4, 256 * 1024 * 1024});
  require(runtime.load_graph(graph).empty(), "parallel graph failed to load");
  runtime.set_active_sinks({"output"});
  shade::RenderContext context;
  context.revision = 1;
  const auto evaluation = runtime.evaluate(context);
  const auto left = std::find_if(evaluation.timings.begin(), evaluation.timings.end(),
      [](const auto& timing) { return timing.node_id == "left"; });
  const auto right = std::find_if(evaluation.timings.begin(), evaluation.timings.end(),
      [](const auto& timing) { return timing.node_id == "right"; });
  require(left != evaluation.timings.end() && right != evaluation.timings.end(),
          "parallel branch timings missing");
  const double latest_start = std::max(left->started_milliseconds, right->started_milliseconds);
  const double earliest_end = std::min(left->started_milliseconds + left->milliseconds,
                                       right->started_milliseconds + right->milliseconds);
  require(latest_start < earliest_end, "independent branches did not overlap");
}

void cancellation_and_all_sinks_test() {
  shade::GraphDocument graph;
  graph.graph_id = "all-sinks-test";
  graph.nodes = {
      node("dots", "generate/HalftoneDither",
           {{"width", 3000}, {"height", 3000}, {"spacing", 1}}),
      node("first", "svg/SVGOutput", {{"file_name", "first"}}),
      node("second", "svg/SVGOutput", {{"file_name", "second"}}),
  };
  graph.edges = {
      edge("dots-first", "dots", "geometry", "first", "geometry"),
      edge("dots-second", "dots", "geometry", "second", "geometry"),
  };
  graph.selected_output = "first";
  shade::Runtime runtime({4, 512 * 1024 * 1024});
  require(runtime.load_graph(graph).empty(), "cancellation graph failed to load");
  runtime.set_active_sinks({"first"});
  shade::RenderContext old;
  old.revision = 10;
  auto stale = std::async(std::launch::async, [&] { return runtime.evaluate(old); });
  std::this_thread::sleep_for(std::chrono::milliseconds(2));
  runtime.cancel_before(11);
  const auto cancelled = stale.get();
  require(cancelled.cancelled && cancelled.sinks.empty(),
          "a stale revision was allowed to publish a preview");

  // Use a light replacement graph for the all-output cache behavior check.
  auto light = example_graph();
  light.nodes.push_back(node("output2", "svg/SVGOutput", {{"file_name", "second"}}));
  light.edges.push_back(edge("line-output2", "line", "geometry", "output2", "geometry"));
  light.selected_output = "output";
  require(runtime.load_graph(light).empty(), "two-sink graph failed to load");
  runtime.set_active_sinks({"output"});
  shade::RenderContext preview;
  preview.revision = 20;
  require(runtime.evaluate(preview).sinks.size() == 1, "inactive sink evaluated initially");
  runtime.set_active_sinks({"output", "output2"});
  shade::RenderContext exporting = preview;
  exporting.revision = 21;
  exporting.export_artifacts = true;
  const auto all = runtime.evaluate(exporting);
  require(all.sinks.size() == 2 && all.sinks.at("output").contains("artifact") &&
              all.sinks.at("output2").contains("artifact"),
          "export all did not evaluate the inactive sink");
}

void geometry_and_export_test() {
  shade::Geometry2D geometry;
  shade::PathStyle style;
  geometry.add_polyline({{0, 0}, {10, 0}, {10, 10}, {0, 10}}, true, style);
  require(geometry.path_count() == 1, "path was not added");
  require(geometry.path_points(0).size() == 4, "path points were not retained");

  shade::ImageRGBA8 image{1, 1, {255, 0, 0, 255}};
  const auto png = shade::encode_png(image);
  require(png.size() > 32, "PNG too small");
  require(png[0] == 137 && png[1] == 80 && png[2] == 78 && png[3] == 71,
          "PNG signature invalid");
  const auto zip = shade::encode_zip({{"test.txt", {'o', 'k'}}});
  require(zip.size() > 32 && zip[0] == 0x50 && zip[1] == 0x4b &&
              zip[2] == 0x03 && zip[3] == 0x04,
          "ZIP local header invalid");
}

void line_grid_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto result = shade::execute_node({
      node("grid", "generate/LineGrid",
           {{"width", 100}, {"height", 60}, {"cols", 2}, {"rows", 3}}),
      {}, render, cancellation});
  const auto geometry = std::get<shade::GeometryPtr>(result.outputs.at("geometry"));
  require(geometry && geometry->path_count() == 7,
          "Line Grid did not emit one path per grid line");
  require(!geometry->path_closed(0) && !geometry->path_closed(4),
          "Line Grid emitted closed paths");
  require(geometry->path_points(0).front() == std::array<double, 2>{0, 0} &&
              geometry->path_points(0).back() == std::array<double, 2>{100, 0},
          "Line Grid horizontal line coordinates are incorrect");
  require(geometry->path_points(4).front() == std::array<double, 2>{0, 0} &&
              geometry->path_points(4).back() == std::array<double, 2>{0, 60},
          "Line Grid vertical line coordinates are incorrect");
}

void line_crackle_inputs_test() {
  const auto positive_noise = constant_field(1.0);
  const auto full_amplitude = constant_field(1.0);
  const auto low_frequency = line_crackle(5.0, 8.0, 42, full_amplitude, positive_noise);
  const auto high_frequency = line_crackle(20.0, 8.0, 42, full_amplitude, positive_noise);
  require(low_frequency->path_points(0).size() == 6,
          "Line Crackle frequency did not set edge subdivision count");
  require(high_frequency->path_points(0).size() == 21,
          "Line Crackle higher frequency did not add edge samples");

  const auto zero_amplitude = line_crackle(
      5.0, 8.0, 42, constant_field(0.0), positive_noise);
  const auto quarter_amplitude = line_crackle(
      5.0, 8.0, 42, constant_field(0.25), positive_noise);
  const auto zero_points = zero_amplitude->path_points(0);
  const auto quarter_points = quarter_amplitude->path_points(0);
  require(std::all_of(zero_points.begin(), zero_points.end(),
                      [](const auto& point) { return std::abs(point[1]) < 1e-9; }),
          "Line Crackle amplitude field zero did not suppress displacement");
  require(std::all_of(quarter_points.begin(), quarter_points.end(),
                      [](const auto& point) { return std::abs(point[1] - 2.0) < 1e-9; }),
          "Line Crackle amplitude field did not scale displacement");

  const auto negative_noise = line_crackle(
      5.0, 8.0, 42, full_amplitude, constant_field(0.0));
  const auto negative_points = negative_noise->path_points(0);
  require(std::all_of(negative_points.begin(), negative_points.end(),
                      [](const auto& point) { return std::abs(point[1] + 8.0) < 1e-9; }),
          "Line Crackle noise field did not control signed displacement");

  const auto seeded_a = line_crackle(12.0, 8.0, 1);
  const auto seeded_b = line_crackle(12.0, 8.0, 2);
  require(seeded_a->coordinates != seeded_b->coordinates,
          "Line Crackle fallback noise ignored seed");
}

void offset_geometry_test() {
  auto geometry = std::make_shared<shade::Geometry2D>();
  geometry->add_polyline(
      {{0, 0}, {10, 0}, {5, 5 * std::sqrt(3.0)}}, true, {});
  const shade::InputMap inputs{
      {"geometry", std::const_pointer_cast<const shade::Geometry2D>(geometry)}};
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto execute_offset = [&](double distance) {
    const auto result = shade::execute_node({
        node("offset", "deform/Offset",
             {{"mode", "Fixed"}, {"clamp", true}, {"round", false},
              {"resolution", 8}, {"distance", distance}}),
        inputs, render, cancellation});
    return std::get<shade::GeometryPtr>(result.outputs.at("geometry"));
  };

  const auto inset = execute_offset(1.0);
  require(inset && inset->path_count() == 1,
          "convex inward Offset dropped a valid polygon");
  auto points = inset->path_points(0);
  std::sort(points.begin(), points.end(), [](const auto& lhs, const auto& rhs) {
    return lhs[0] < rhs[0];
  });
  require(points.size() == 3 && std::abs(points[0][0] - std::sqrt(3.0)) < 2e-4 &&
              std::abs(points[0][1] - 1.0) < 2e-4 &&
              std::abs(points[1][0] - 5.0) < 2e-4 &&
              std::abs(points[1][1] - (5 * std::sqrt(3.0) - 2.0)) < 2e-4 &&
              std::abs(points[2][0] - (10.0 - std::sqrt(3.0))) < 2e-4 &&
              std::abs(points[2][1] - 1.0) < 2e-4,
          "convex inward Offset produced incorrect miter intersections");

  const auto collapsed = execute_offset(3.0);
  require(collapsed && collapsed->path_count() == 0,
          "clamped Offset retained a polygon beyond its inradius");

  const auto area = [](const auto& polygon) {
    double doubled_area = 0.0;
    for (std::size_t index = 0; index < polygon.size(); ++index) {
      const auto& next = polygon[(index + 1) % polygon.size()];
      doubled_area += polygon[index][0] * next[1] -
                      next[0] * polygon[index][1];
    }
    return 0.5 * doubled_area;
  };
  const auto outset = execute_offset(-1.0);
  require(outset && outset->path_count() == 1 &&
              std::abs(area(outset->path_points(0))) >
                  std::abs(area(geometry->path_points(0))),
          "convex outward Offset did not expand the polygon");

  auto clockwise = std::make_shared<shade::Geometry2D>();
  clockwise->add_polyline(
      {{5, 5 * std::sqrt(3.0)}, {10, 0}, {0, 0}}, true, {});
  const shade::InputMap clockwise_inputs{
      {"geometry", std::const_pointer_cast<const shade::Geometry2D>(clockwise)}};
  const auto clockwise_outset_result = shade::execute_node({
      node("offset", "deform/Offset",
           {{"mode", "Fixed"}, {"clamp", false}, {"round", false},
            {"resolution", 1}, {"distance", 1.0}}),
      clockwise_inputs, render, cancellation});
  const auto clockwise_outset =
      std::get<shade::GeometryPtr>(clockwise_outset_result.outputs.at("geometry"));
  require(clockwise_outset && clockwise_outset->path_count() == 1 &&
              std::abs(area(clockwise_outset->path_points(0))) >
                  std::abs(area(clockwise->path_points(0))),
          "clockwise outward Offset did not preserve winding semantics");
}

void utility_and_raster_parity_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  render.variation_index = 9;

  const auto variation = shade::execute_node({
      node("variation", "util/SeedVariations",
           {{"base", 10}, {"count", 3}, {"step", 5}}),
      {}, render, cancellation});
  require(std::get<std::int32_t>(variation.outputs.at("value")) == 20,
          "Seed Variations did not clamp the render index to its count");

  const auto modulo = shade::execute_node({
      node("math", "util/Math", {{"operation", "modulo"}, {"a", 5.5}, {"b", 2.0}}),
      {}, render, cancellation});
  require(std::abs(std::get<double>(modulo.outputs.at("result")) - 1.5) < 1e-9,
          "Float Math modulo did not match the legacy operation");

  auto geometry = std::make_shared<shade::Geometry2D>();
  geometry->add_polyline({{0, 0}, {1, 0}, {2, 0}}, false, {});
  const shade::InputMap filter_inputs{
      {"geometry", std::const_pointer_cast<const shade::Geometry2D>(geometry)}};
  const auto filtered = shade::execute_node({
      node("filter", "util/FilterMergeSegments", {{"minimum", 5.0}}),
      filter_inputs, render, cancellation});
  const auto filtered_geometry = std::get<shade::GeometryPtr>(filtered.outputs.at("geometry"));
  require(filtered_geometry->path_points(0).size() == 2 &&
              std::abs(filtered_geometry->path_points(0).back()[0] - 2.0) < 1e-9,
          "Filter Merge Segments dropped an open path endpoint");

  const shade::InputMap raster_inputs{{"field", constant_field(0.5)}};
  const auto raster = shade::execute_node({
      node("png", "output/GradientPNG",
           {{"width", 10}, {"height", 4}, {"scale", 2.0}}),
      raster_inputs, render, cancellation});
  const auto image = std::get<shade::ImagePtr>(raster.outputs.at("image"));
  require(image && image->width == 20 && image->height == 8,
          "Gradient PNG ignored its output scale");
}

void field_and_mesh_parity_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;

  const auto noise_at = [&](double time) {
    const auto result = shade::execute_node({
        node("noise", "gradient/PerlinNoise3D",
             {{"seed", 17}, {"noise_scale", 30.0}, {"time_scale", 1.0},
              {"time", time}, {"octaves", 2}, {"persistence", 0.5},
              {"lacunarity", 2.0}}),
        {}, render, cancellation});
    return std::get<shade::FieldPtr>(result.outputs.at("field"))->sample(13.25, 27.5);
  };
  require(std::abs(noise_at(0.0) - noise_at(1.0)) > 1e-6,
          "Perlin Noise 3D lost its captured time coordinate");

  const shade::InputMap remap_inputs{{"input", constant_field(2.0)}};
  const auto remapped = shade::execute_node({
      node("remap", "gradient/Remap",
           {{"input_min", 0.0}, {"input_max", 1.0},
            {"output_min", 0.0}, {"output_max", 10.0}}),
      remap_inputs, render, cancellation});
  const auto remapped_field = std::get<shade::FieldPtr>(remapped.outputs.at("output"));
  require(std::abs(remapped_field->sample(0, 0) - 20.0) < 1e-9,
          "Gradient Remap incorrectly clamped legacy extrapolation");

  const shade::InputMap offset_inputs{{"input", constant_field(0.25)}};
  const auto offset = shade::execute_node({
      node("offset", "gradient/Offset", {{"offset_x", 1.0}, {"offset_y", 0.0}}),
      offset_inputs, render, cancellation});
  const auto offset_field = std::get<shade::FieldPtr>(offset.outputs.at("output"));
  require(std::abs(offset_field->sample(0, 0) - 0.25) < 1e-9,
          "Gradient Offset changed a constant field");

  const shade::InputMap linear_offset_inputs{{"input", shade::execute_node({
      node("linear", "gradient/Linear", {{"top", 0.0}, {"bottom", 100.0}}),
      {}, render, cancellation}).outputs.at("field")}};
  const auto shifted = shade::execute_node({
      node("offset", "gradient/Offset", {{"offset_x", 10.0}, {"offset_y", 20.0}}),
      linear_offset_inputs, render, cancellation});
  const auto shifted_field = std::get<shade::FieldPtr>(shifted.outputs.at("output"));
  require(std::abs(shifted_field->sample(0, 50) - 0.3) < 1e-9,
          "Gradient Offset did not resample the source at its shifted coordinates");

  auto geometry = std::make_shared<shade::Geometry2D>();
  geometry->add_polyline({{0, 0}, {10, 0}, {0, 10}}, true, {});
  const shade::InputMap mesh_inputs{
      {"geometry", std::const_pointer_cast<const shade::Geometry2D>(geometry)}};
  const auto extruded = shade::execute_node({
      node("extrude", "3d/Extrude3D",
           {{"base_height", 2.0}, {"max_height", 2.0}, {"color", "#123456"}}),
      mesh_inputs, render, cancellation});
  const auto mesh = std::get<shade::MeshPtr>(extruded.outputs.at("mesh"));
  require(mesh && mesh->materials.size() == 1 &&
              mesh->materials.front().to_hex() == "#123456" &&
              mesh->material_ids.size() == mesh->indices.size() / 3,
          "Extrude 3D did not preserve per-triangle material metadata");
}

void png_color_channels_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const shade::InputMap inputs;
  const auto result = shade::execute_node({
      node("png", "gradient/PNG", {{"png_data", "2x2x4:/wAA/wD/AP8AAP//////gA=="}, {"scale", 2}}),
      inputs, render, cancellation});
  require(result.diagnostics.empty() && result.outputs.size() == 4, "PNG color channels missing");
  const std::array<const char*, 4> ports{"field", "r", "g", "b"};
  const std::array<std::array<int, 4>, 4> expected{{
      {54, 182, 18, 128}, {255, 0, 0, 128}, {0, 255, 0, 128}, {0, 0, 255, 128}}};
  const std::array<std::array<double, 2>, 4> corners{{{0, 0}, {4, 0}, {0, 4}, {4, 4}}};
  for (std::size_t channel = 0; channel < ports.size(); ++channel) {
    const auto field = std::get<shade::FieldPtr>(result.outputs.at(ports[channel]));
    require(field->shape == shade::CanvasShape{4, 4}, "PNG color channel lost proportional dimensions");
    for (std::size_t corner = 0; corner < corners.size(); ++corner)
      require(std::abs(field->sample(corners[corner][0], corners[corner][1]) * 255 -
                       expected[channel][corner]) < 1e-6, "PNG channel pixel or alpha is incorrect");
    const double average = std::accumulate(expected[channel].begin(), expected[channel].end(), 0.0) / 4;
    require(std::abs(field->sample(2, 2) * 255 - average) < 1e-6, "PNG channel interpolation is incorrect");
  }
  const auto legacy = shade::execute_node({
      node("legacy", "gradient/PNG", {{"png_data", "1x1:gA=="}}), inputs, render, cancellation});
  require(legacy.diagnostics.empty(), "Previously saved grayscale PNG data failed to load");
  for (const auto port : ports)
    require(std::abs(std::get<shade::FieldPtr>(legacy.outputs.at(port))->sample(0, 0) * 255 - 128) < 1e-6,
            "Legacy grayscale data must remain compatible with all PNG outputs");
}

void png_shape_inheritance_test() {
  shade::GraphDocument graph;
  graph.graph_id = "png-shape-inheritance";
  graph.nodes = {
      node("png", "gradient/PNG", {{"png_data", "2x4:AP8A/wD/AP8="}, {"scale", 2.0}}),
      node("invert", "gradient/Invert"),
      node("packing", "generate/CirclePacking", {{"width", 900}, {"height", 700},
           {"margin", 0}, {"min_radius", 1}, {"max_radius", 1}, {"attempts", 10}}),
      node("colors", "color/CellColors"),
      node("output", "svg/SVGOutput", {{"width", 123}, {"height", 456}}),
      node("preview", "gradient/Preview", {{"width", 300}, {"height", 200}}),
  };
  graph.edges = {
      edge("png-invert", "png", "field", "invert", "input"),
      edge("invert-packing", "invert", "field", "packing", "gradient"),
      edge("packing-colors", "packing", "geometry", "colors", "geometry"),
      edge("colors-output", "colors", "geometry", "output", "geometry"),
      edge("invert-preview", "invert", "field", "preview", "field"),
  };
  shade::Runtime runtime({1, 64 * 1024 * 1024});
  require(runtime.load_graph(graph).empty(), "PNG shape graph failed to load");
  runtime.set_active_sinks({"output", "preview"});
  shade::RenderContext context;
  context.revision = 1;
  shade::CanvasShape expected_preview{4, 8};
  const auto check = [&](double width, double height, double packing_width, double packing_height) {
    const auto result = runtime.evaluate(context);
    require(result.diagnostics.empty(), "PNG shape graph produced diagnostics");
    const auto artifact = std::get<shade::ArtifactPtr>(result.sinks.at("output").at("preview"));
    const std::string svg(artifact->bytes.begin(), artifact->bytes.end());
    const auto expected = "viewBox=\"0 0 " + std::to_string(static_cast<int>(width)) + " " +
        std::to_string(static_cast<int>(height)) + "\"";
    require(svg.find(expected) != std::string::npos, "SVG did not inherit the effective canvas size");
    const auto packed = std::get<shade::GeometryPtr>(*runtime.output("packing", "geometry"));
    require(packed->shape == shade::CanvasShape{packing_width, packing_height},
            "saved generator defaults defeated shape inheritance");
    const auto preview = std::get<shade::ImagePtr>(result.sinks.at("preview").at("image"));
    require(preview->width == expected_preview.width && preview->height == expected_preview.height,
            "gradient preview did not inherit image dimensions");
  };
  check(4, 8, 4, 8);
  context.revision = 2;
  require(runtime.apply_parameter("png", "scale", 3.0, 2).empty(), "PNG scale edit failed");
  expected_preview = {6, 12};
  check(6, 12, 6, 12);
  // Leave the PNG unchanged while enabling and disabling explicit overrides.
  context.revision = 3;
  require(runtime.apply_parameter("packing", "override_size", true, 3).empty(), "size override failed");
  check(900, 700, 900, 700);
  context.revision = 4;
  require(runtime.apply_parameter("packing", "override_size", false, 4).empty(), "size inheritance reset failed");
  check(6, 12, 6, 12);
  context.revision = 5;
  require(runtime.apply_parameter("output", "override_size", true, 5).empty(), "SVG override failed");
  check(123, 456, 6, 12);
}

void clip_to_solid_remove_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  auto solid = std::make_shared<shade::Geometry2D>();
  solid->add_polyline({{0, 0}, {10, 0}, {10, 10}, {0, 10}}, true, {});
  auto source = std::make_shared<shade::Geometry2D>();
  shade::PathStyle style;
  style.stroke = shade::ColorRGBA::parse("#123456");
  style.stroke_width = 2.5;
  source->add_polyline({{2, 2}, {4, 2}, {4, 4}, {2, 4}}, true, style); // inside
  source->add_polyline({{8, 2}, {12, 2}, {12, 4}, {8, 4}}, true, style); // crossing
  source->add_polyline({{20, 2}, {22, 2}, {22, 4}, {20, 4}}, true, style); // outside
  source->add_polyline({{-2, -2}, {12, -2}, {12, 12}, {-2, 12}}, true, style); // encloses mask
  shade::InputMap inputs{{"geometry", shade::GeometryPtr(source)}, {"solid", shade::GeometryPtr(solid)}};
  const auto run = [&](const std::string& mode, bool remove) {
    const auto result = shade::execute_node({node("clip", "deform/ClipToSolid",
        {{"mode", mode}, {"operation", remove ? "remove" : "clip"}}), inputs, render, cancellation});
    require(result.diagnostics.empty(), "Clip to Solid failed");
    return std::get<shade::GeometryPtr>(result.outputs.at("geometry"));
  };
  const auto inside = run("inside", true);
  require(inside->path_count() == 1 && inside->path_points(0) == source->path_points(0),
          "remove inside must keep only fully contained paths");
  const auto outside = run("outside", true);
  require(outside->path_count() == 1 && outside->path_points(0) == source->path_points(2),
          "remove outside must reject crossing and enclosing paths");
  require(outside->path_style(0) == style, "remove changed surviving path style");
  require(run("inside", false)->path_count() == 3, "existing inside clipping changed");
  require(run("outside", false)->path_count() > 1, "existing outside clipping changed");
  const shade::InputMap no_inputs;
  const auto circle_result = shade::execute_node({node("circle", "generate/Circle",
      {{"cx", 30}, {"cy", 30}, {"radius", 2}}), no_inputs, render, cancellation});
  const auto circle = std::get<shade::GeometryPtr>(circle_result.outputs.at("geometry"));
  inputs["geometry"] = circle;
  const auto kept_circle = run("outside", true);
  require(kept_circle->commands == circle->commands && kept_circle->coordinates == circle->coordinates,
          "remove flattened surviving curve commands");
}

void clip_open_paths_and_rectangle_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const shade::InputMap empty;
  const auto rectangle_result = shade::execute_node({node("rectangle", "generate/SolidRectangle",
      {{"cx", 5}, {"cy", 5}, {"width", 10}, {"height", 6}}), empty, render, cancellation});
  const auto rectangle = std::get<shade::GeometryPtr>(rectangle_result.outputs.at("geometry"));
  require(rectangle->path_count() == 1 && rectangle->path_closed(0) &&
          rectangle->path_style(0).has_fill && !rectangle->path_style(0).has_stroke,
          "solid rectangle must be a filled closed path");
  require(rectangle->path_points(0) == std::vector<std::array<double, 2>>({{0, 2}, {10, 2}, {10, 8}, {0, 8}}),
          "solid rectangle dimensions incorrect");
  auto source = std::make_shared<shade::Geometry2D>();
  source->add_polyline({{-2, 5}, {5, 5}, {12, 5}, {12, 8}, {5, 8}, {-2, 8}}, false, {});
  const shade::InputMap inputs{{"geometry", shade::GeometryPtr(source)}};
  for (const auto* shape : {"rectangle", "circle"}) {
    const auto result = shade::execute_node({node("clip", "deform/ClipBoundary",
        {{"cx", 5}, {"cy", 5}, {"width", 10}, {"height", 10}, {"shape", shape}}),
        inputs, render, cancellation});
    const auto clipped = std::get<shade::GeometryPtr>(result.outputs.at("geometry"));
    require(clipped->path_count() == 2, "clipping must split disconnected line fragments");
    for (std::size_t i = 0; i < clipped->path_count(); ++i)
      require(!clipped->path_closed(i), "clipping must preserve open paths");
  }
}

void solid_shape_style_and_canvas_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const shade::InputMap empty;
  for (const auto* type : {"generate/Circle", "generate/SolidRectangle"}) {
    for (const bool fill : {false, true}) for (const bool stroke : {false, true}) {
      const auto result = shade::execute_node({node("shape", type,
          {{"fill_enabled", fill}, {"stroke_enabled", stroke}, {"stroke_width", 2}}),
          empty, render, cancellation});
      const auto geometry = std::get<shade::GeometryPtr>(result.outputs.at("geometry"));
      require(!geometry->shape, "standalone solid shape must not impose canvas dimensions");
      require(geometry->path_style(0).has_fill == fill && geometry->path_style(0).has_stroke == stroke,
              "solid shape fill and stroke switches must be independent");
      const shade::InputMap inputs{{"geometry", geometry}};
      const auto transformed = shade::execute_node({node("rotate", "deform/Rotate"), inputs, render, cancellation});
      require(!std::get<shade::GeometryPtr>(transformed.outputs.at("geometry"))->shape,
              "transformed shapeless geometry must not acquire a default canvas");
    }
  }
  for (const bool shape_first : {false, true}) {
    shade::GraphDocument graph;
    graph.graph_id = "solid-shape-combine";
    graph.nodes = {node("shape", "generate/SolidRectangle"),
        node("grid", "generate/LineGrid", {{"width", 300}, {"height", 200}}),
        node("combine", "util/CombineSVGs"), node("output", "svg/SVGOutput")};
    graph.edges = {edge("shape-edge", "shape", "geometry", "combine", shape_first ? "geometry_1" : "geometry_2"),
        edge("grid-edge", "grid", "geometry", "combine", shape_first ? "geometry_2" : "geometry_1"),
        edge("output-edge", "combine", "geometry", "output", "geometry")};
    shade::Runtime runtime({1, 64 * 1024 * 1024});
    require(runtime.load_graph(graph).empty(), "combined shape graph failed to load");
    runtime.set_active_sinks({"output"});
    const auto result = runtime.evaluate(render);
    require(result.diagnostics.empty(), "combined shape graph failed to render");
    const auto artifact = std::get<shade::ArtifactPtr>(result.sinks.at("output").at("preview"));
    const std::string svg(artifact->bytes.begin(), artifact->bytes.end());
    require(svg.find("viewBox=\"0 0 300 200\"") != std::string::npos,
            "solid shape changed combined canvas dimensions");
  }
}

void stochastic_particle_walk_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  auto network = std::make_shared<shade::Geometry2D>();
  network->add_polyline({{0, 100}, {0, 99}}, false, {}); // slope -0.005
  network->add_polyline({{0, 100}, {std::sqrt(8.0), 99}}, false, {}); // slope -0.005/3
  network->add_polyline({{0, 100}, {0, 101}}, false, {}); // uphill
  network->add_polyline({{0, 100}, {-1, 100}}, false, {}); // flat
  auto seeds = std::make_shared<shade::Geometry2D>();
  for (int i = 0; i < 4096; ++i) seeds->add_polyline({{0, 100}}, false, {});
  auto field = std::make_shared<shade::ScalarField2D>();
  shade::FieldInstruction linear;
  linear.opcode = shade::FieldOpcode::LinearY;
  linear.args[1] = 200;
  field->instructions.push_back(linear); field->root = 0;
  const shade::InputMap inputs{{"particles", shade::GeometryPtr(seeds)},
      {"network", shade::GeometryPtr(network)}, {"gradient", shade::FieldPtr(field)}};
  const auto run = [&](shade::Json parameters) {
    parameters["mode"] = "descent";
    parameters["max_steps"] = 1;
    parameters["max_length"] = 10;
    const auto result = shade::execute_node({node("walk", "particle/GradientWalk", parameters),
        inputs, render, cancellation});
    require(result.diagnostics.empty(), "stochastic walker emitted diagnostics");
    return std::get<shade::GeometryPtr>(result.outputs.at("geometry"));
  };
  const auto deterministic = run({});
  for (std::size_t i = 0; i < deterministic->path_count(); ++i)
    require(deterministic->path_points(i).back() == std::array<double, 2>{0, 99},
            "default descent no longer chooses steepest edge");
  const auto random = run({{"stochastic", true}, {"seed", 17}});
  require(random->path_count() == seeds->path_count(), "stochastic walk lost particles");
  std::size_t best = 0, other = 0;
  for (std::size_t i = 0; i < random->path_count(); ++i) {
    const auto endpoint = random->path_points(i).back();
    if (endpoint == std::array<double, 2>{0, 99}) ++best;
    else if (endpoint == std::array<double, 2>{std::sqrt(8.0), 99}) ++other;
    else require(false, "stochastic descent chose a flat or uphill edge");
  }
  const double fraction = static_cast<double>(best) / random->path_count();
  require(other > 0 && fraction > .72 && fraction < .78,
          "stochastic choices do not follow expected 3:1 downhill slope weights");
  require(run({{"stochastic", true}, {"seed", 17}})->coordinates == random->coordinates,
          "stochastic walks must repeat with the same seed");
  require(run({{"stochastic", true}, {"seed", 18}})->coordinates != random->coordinates,
          "stochastic walk seed did not change choices");
  const auto partial = run({{"stochastic", true}, {"seed", 17}, {"progress", .05}});
  for (std::size_t i = 0; i < random->path_count(); ++i) {
    const auto full_endpoint = random->path_points(i).back();
    const auto partial_endpoint = partial->path_points(i).back();
    require((full_endpoint[0] == 0) == (partial_endpoint[0] == 0),
            "changing progress changed stochastic branch choice");
  }
}

void particle_walk_test() {
  std::atomic<std::uint64_t> cancellation{0};
  shade::RenderContext render;
  render.revision = 1;
  const auto run = [&](const std::string& type, shade::Json parameters, const shade::InputMap& inputs) {
    return shade::execute_node({node("particles", type, parameters), inputs, render, cancellation});
  };
  auto geometry = std::make_shared<shade::Geometry2D>();
  geometry->shape = shade::CanvasShape{100, 100};
  // A downhill dead end at x=8 requires an uphill detour through x=10
  // to reach the target x=0. Duplicate reversed edges must not affect seeding.
  geometry->add_polyline({{8, 0}, {10, 0}, {10, 10}, {0, 10}, {0, 0}}, false, {});
  geometry->add_polyline({{10, 0}, {8, 0}}, false, {});
  geometry->add_polyline({{50, 50}, {60, 50}}, false, {});
  auto field = std::make_shared<shade::ScalarField2D>();
  shade::FieldInstruction radial;
  radial.opcode = shade::FieldOpcode::Radial;
  radial.args[2] = 100;
  field->instructions.push_back(radial); field->root = 0;
  shade::InputMap inputs{{"geometry", shade::GeometryPtr(geometry)}, {"region", shade::FieldPtr(field)}};
  auto result = run("particle/Distribute", {{"count", 20}, {"minimum", .079}, {"maximum", .081}}, inputs);
  const auto seeds = std::get<shade::GeometryPtr>(result.outputs.at("particles"));
  require(result.diagnostics.empty() && seeds->path_count() == 20, "network particle count incorrect");
  require(seeds->shape == geometry->shape, "particle distribution lost network canvas");
  for (std::size_t i = 0; i < seeds->path_count(); ++i)
    require(seeds->path_points(i).front() == std::array<double, 2>{8, 0}, "particle outside seed region");
  const auto again = run("particle/Distribute", {{"count", 20}, {"minimum", .079}, {"maximum", .081}}, inputs);
  require(seeds->coordinates == std::get<shade::GeometryPtr>(again.outputs.at("particles"))->coordinates,
          "seeded distribution must be repeatable");
  const auto varied = run("particle/Distribute", {{"count", 40}, {"seed", 91}}, inputs);
  const auto repeated = run("particle/Distribute", {{"count", 40}, {"seed", 91}}, inputs);
  require(std::get<shade::GeometryPtr>(varied.outputs.at("particles"))->coordinates ==
          std::get<shade::GeometryPtr>(repeated.outputs.at("particles"))->coordinates,
          "multi-vertex distribution must be repeatable");
  inputs["density"] = constant_field(0);
  result = run("particle/Distribute", {{"count", 20}}, inputs);
  require(std::get<shade::GeometryPtr>(result.outputs.at("particles"))->empty() && !result.diagnostics.empty(),
          "zero density must report no eligible seeds");
  auto start = std::make_shared<shade::Geometry2D>();
  start->add_polyline({{8, 0}}, false, {});
  inputs = {{"particles", shade::GeometryPtr(start)}, {"network", shade::GeometryPtr(geometry)},
            {"gradient", shade::FieldPtr(field)}};
  result = run("particle/GradientWalk", {{"target", 0}, {"max_length", 100}}, inputs);
  const auto trail = std::get<shade::GeometryPtr>(result.outputs.at("geometry"));
  require(trail->path_count() == 1 && trail->path_points(0).size() == 5,
          "route failed to escape local minimum along existing edges");
  require(trail->path_points(0).back() == std::array<double, 2>{0, 0}, "route missed target");
  require(trail->shape == geometry->shape, "walker lost canvas");
  result = run("particle/GradientWalk", {{"mode", "descent"}, {"target", 0}}, inputs);
  require(std::get<shade::GeometryPtr>(result.outputs.at("geometry"))->empty(),
          "strict descent must stop at a local minimum");
  result = run("particle/GradientWalk", {{"target", 0}, {"max_length", 3}, {"progress", .5}}, inputs);
  require(std::get<shade::GeometryPtr>(result.outputs.at("geometry"))->path_points(0).back() ==
              std::array<double, 2>{9.5, 0}, "partial edge length/progress incorrect");
  inputs["progress"] = 0.0;
  result = run("particle/GradientWalk", {}, inputs);
  require(std::get<shade::GeometryPtr>(result.outputs.at("geometry"))->empty() &&
          std::get<shade::GeometryPtr>(result.outputs.at("particles"))->path_count() == 1,
          "zero progress must preserve particle without a trail");
  inputs.erase("progress");
  start->coordinates = {50, 50};
  result = run("particle/GradientWalk", {{"target", 0}}, inputs);
  require(!result.diagnostics.empty() && std::get<shade::GeometryPtr>(result.outputs.at("geometry"))->empty(),
          "disconnected seeds must report unreachable targets");
  inputs.erase("network"); start->coordinates = {8, 0};
  result = run("particle/GradientWalk", {{"target", 0}, {"step_size", 3}}, inputs);
  const auto free_path = std::get<shade::GeometryPtr>(result.outputs.at("geometry"))->path_points(0);
  require(std::hypot(free_path.back()[0], free_path.back()[1]) < .001, "free descent failed to converge");
  inputs = {{"density", constant_field(1)}};
  result = run("particle/Distribute", {{"count", 12}, {"width", 50}, {"height", 20}}, inputs);
  const auto free_seeds = std::get<shade::GeometryPtr>(result.outputs.at("particles"));
  require(free_seeds->path_count() == 12, "free particle distribution count incorrect");
  for (std::size_t i = 0; i < free_seeds->path_count(); ++i) {
    const auto p = free_seeds->path_points(i).front();
    require(p[0] >= 0 && p[0] <= 50 && p[1] >= 0 && p[1] <= 20, "free seed outside canvas");
  }
  auto welded = std::make_shared<shade::Geometry2D>();
  welded->add_polyline({{2, 0}, {1.000009, 0}}, false, {});
  welded->add_polyline({{1.000011, 0}, {0, 0}}, false, {});
  start->coordinates = {2, 0};
  inputs = {{"particles", shade::GeometryPtr(start)}, {"network", shade::GeometryPtr(welded)},
            {"gradient", shade::FieldPtr(field)}};
  result = run("particle/GradientWalk", {{"target", 0}}, inputs);
  require(result.diagnostics.empty() &&
          std::get<shade::GeometryPtr>(result.outputs.at("geometry"))->path_points(0).back() ==
              std::array<double, 2>{0, 0}, "welding failed across spatial hash cell boundary");
  cancellation.store(2);
  require(run("particle/Distribute", {}, inputs).outputs.empty(), "particle distribution ignored cancellation");
}

void seeded_stability_test() {
  shade::GraphDocument graph;
  graph.graph_id = "seed-stability";
  graph.nodes = {
      node("voronoi", "generate/VoronoiFracture", {{"cells", 60}, {"seed", 12345}}),
      node("output", "svg/SVGOutput", {{"file_name", "stable"}}),
  };
  graph.edges = {edge("voronoi-output", "voronoi", "geometry", "output", "geometry")};
  graph.selected_output = "output";
  std::vector<std::uint8_t> previous;
  for (int run = 0; run < 2; ++run) {
    shade::Runtime runtime({4, 128 * 1024 * 1024});
    require(runtime.load_graph(graph).empty(), "seeded graph failed to load");
    runtime.set_active_sinks({"output"});
    shade::RenderContext context;
    context.revision = 1;
    context.export_artifacts = true;
    const auto result = runtime.evaluate(context);
    const auto& value = result.sinks.at("output").at("artifact");
    const auto artifact = std::get<shade::ArtifactPtr>(value);
    require(artifact != nullptr, "seeded SVG artifact missing");
    if (run == 0) previous = artifact->bytes;
    else require(previous == artifact->bytes, "repeated seeded run was not byte-stable");
  }
}

}  // namespace

int main() try {
  catalog_test();
  gradient_math_test();
  frustum_taper_test();
  surface_moire_test();
  surface_stroke_mesh_test();
  multi_layer_viewer_test();
  staggered_surface_preview_test();
  rotary_toolpath_test();
  all_nodes_dispatch_test();
  graph_validation_test();
  incremental_runtime_test();
  svg_preview_background_test();
  parallel_scheduler_test();
  cancellation_and_all_sinks_test();
  geometry_and_export_test();
  line_grid_test();
  line_crackle_inputs_test();
  offset_geometry_test();
  utility_and_raster_parity_test();
  field_and_mesh_parity_test();
  png_color_channels_test();
  png_shape_inheritance_test();
  clip_to_solid_remove_test();
  clip_open_paths_and_rectangle_test();
  solid_shape_style_and_canvas_test();
  stochastic_particle_walk_test();
  particle_walk_test();
  seeded_stability_test();
  std::cout << "all shade core tests passed\n";
  return EXIT_SUCCESS;
} catch (const std::exception& exception) {
  std::cerr << "test failure: " << exception.what() << '\n';
  return EXIT_FAILURE;
}
