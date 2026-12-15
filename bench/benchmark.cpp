#include "shade/runtime.hpp"

#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <unordered_map>
#include <vector>

namespace {

shade::GraphDocument benchmark_graph() {
  shade::GraphDocument graph;
  graph.graph_id = "incremental-benchmark";
  graph.nodes = {
      {"grid", "generate/SquareGrid", 1, {},
       {{"width", 1800}, {"height", 1400}, {"cols", 150}, {"rows", 117},
        {"stroke", "#000000"}, {"stroke_width", 1}}},
      {"rotate", "deform/Rotate", 1, {}, {{"angle", 0}, {"cx", 900}, {"cy", 700}}},
      {"output", "svg/SVGOutput", 1, {},
       {{"file_name", "benchmark"}, {"width", 1800}, {"height", 1400}}},
      {"unrelated", "generate/VoronoiFracture", 1, {}, {{"cells", 500}, {"seed", 9}}},
  };
  graph.edges = {
      {"grid-rotate", {"grid", "geometry"}, {"rotate", "geometry"}},
      {"rotate-output", {"rotate", "geometry"}, {"output", "geometry"}},
  };
  graph.selected_output = "output";
  return graph;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc > 1) {
    std::ifstream input{std::filesystem::path(argv[1])};
    if (!input) {
      std::cerr << "cannot open flow: " << argv[1] << '\n';
      return EXIT_FAILURE;
    }
    shade::Json json;
    input >> json;
    const auto graph = shade::GraphDocument::from_json(json);
    const std::string sink = argc > 2 ? argv[2] : graph.selected_output;
    const int sample_count = argc > 3 ? std::max(1, std::atoi(argv[3])) : 20;
    if (sink.empty()) {
      std::cerr << "flow has no selected output; pass a sink node id\n";
      return EXIT_FAILURE;
    }

    std::vector<double> totals;
    std::unordered_map<std::string, std::vector<double>> node_samples;
    for (int sample = 0; sample < sample_count; ++sample) {
      shade::Runtime runtime({1, 512ULL * 1024ULL * 1024ULL});
      if (!runtime.load_graph(graph).empty()) return EXIT_FAILURE;
      runtime.set_active_sinks({sink});
      shade::RenderContext context;
      context.revision = 1;
      const auto started = std::chrono::steady_clock::now();
      const auto result = runtime.evaluate(context);
      totals.push_back(std::chrono::duration<double, std::milli>(
                           std::chrono::steady_clock::now() - started)
                           .count());
      if (result.cancelled) return EXIT_FAILURE;
      for (const auto& timing : result.timings)
        node_samples[timing.node_id].push_back(timing.milliseconds);
    }
    const auto median = [](std::vector<double> values) {
      std::sort(values.begin(), values.end());
      return values[values.size() / 2];
    };
    std::vector<std::pair<std::string, double>> node_medians;
    for (auto& [node, samples] : node_samples)
      node_medians.emplace_back(node, median(std::move(samples)));
    std::sort(node_medians.begin(), node_medians.end(),
              [](const auto& lhs, const auto& rhs) {
                return lhs.second > rhs.second;
              });
    std::cout << "{\"benchmark\":\"flow\",\"samples\":" << totals.size()
              << ",\"medianMilliseconds\":" << median(std::move(totals))
              << ",\"nodeMedians\":{";
    for (std::size_t index = 0; index < node_medians.size(); ++index) {
      if (index) std::cout << ',';
      std::cout << '\"' << node_medians[index].first << "\":"
                << node_medians[index].second;
    }
    std::cout << "}}\n";
    return EXIT_SUCCESS;
  }

  shade::Runtime runtime;
  const auto diagnostics = runtime.load_graph(benchmark_graph());
  if (!diagnostics.empty()) return EXIT_FAILURE;
  runtime.set_active_sinks({"output"});
  shade::RenderContext context;
  context.revision = 1;
  const auto warmup = runtime.evaluate(context);
  if (warmup.cancelled) return EXIT_FAILURE;

  std::vector<double> samples;
  for (int iteration = 0; iteration < 60; ++iteration) {
    context.revision = static_cast<std::uint64_t>(iteration + 2);
    if (!runtime.apply_parameter("rotate", "angle", iteration * 0.25,
                                 context.revision).empty())
      return EXIT_FAILURE;
    const auto started = std::chrono::steady_clock::now();
    const auto result = runtime.evaluate(context);
    const auto elapsed = std::chrono::duration<double, std::milli>(
        std::chrono::steady_clock::now() - started).count();
    if (result.cancelled || result.executed_nodes.size() != 2) return EXIT_FAILURE;
    samples.push_back(elapsed);
  }
  std::sort(samples.begin(), samples.end());
  const auto p95 = samples[static_cast<std::size_t>(samples.size() * 0.95)];
  std::cout << "{\"benchmark\":\"cached-incremental\",\"samples\":"
            << samples.size() << ",\"p95Milliseconds\":" << p95
            << ",\"budgetMilliseconds\":100}\n";
  return p95 <= 100.0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
