#include "shade/runtime.hpp"

#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <iostream>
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

int main() {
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
