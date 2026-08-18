#include "shade/export.hpp"
#include "shade/runtime.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <future>
#include <iostream>
#include <memory>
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

void catalog_test() {
  shade::NodeCatalog catalog;
  require(catalog.nodes().size() == 67, "catalog must expose all 67 legacy node types");
  require(catalog.find("generate/VoronoiFracture") != nullptr, "Voronoi node missing");
  require(catalog.find("svg/SVGOutput") != nullptr, "SVG output missing");
  require(catalog.find("svg/SVGOutput")->inputs.front().type == shade::ValueType::Geometry2D,
          "SVG output must have typed geometry input");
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
  require(sink->second.contains("preview"), "packed geometry preview missing");
  require(!sink->second.contains("artifact"), "live evaluation serialized an SVG artifact");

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
  all_nodes_dispatch_test();
  graph_validation_test();
  incremental_runtime_test();
  parallel_scheduler_test();
  cancellation_and_all_sinks_test();
  geometry_and_export_test();
  line_crackle_inputs_test();
  seeded_stability_test();
  std::cout << "all shade core tests passed\n";
  return EXIT_SUCCESS;
} catch (const std::exception& exception) {
  std::cerr << "test failure: " << exception.what() << '\n';
  return EXIT_FAILURE;
}
