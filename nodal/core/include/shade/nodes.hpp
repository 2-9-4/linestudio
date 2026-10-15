#pragma once

#include "shade/graph.hpp"

#include <atomic>
#include <functional>
#include <string>
#include <unordered_map>

namespace shade {

using InputMap = std::unordered_map<std::string, Value>;
using OutputMap = std::unordered_map<std::string, Value>;

struct RenderContext {
  std::uint64_t revision{0};
  double time_seconds{0.0};
  double duration_seconds{1.0};
  double progress{0.0};
  std::int32_t frame{0};
  std::int32_t frame_count{1};
  std::int32_t variation_index{0};
  std::int32_t variation_count{1};
  bool export_artifacts{false};
};

struct NodeExecutionContext {
  const GraphNode& node;
  const InputMap& inputs;
  const RenderContext& render;
  const std::atomic<std::uint64_t>& cancellation_epoch;
  std::optional<CanvasShape> inferred_shape;

  [[nodiscard]] bool cancelled() const noexcept {
    return cancellation_epoch.load(std::memory_order_relaxed) > render.revision;
  }
};

struct NodeResult {
  OutputMap outputs;
  std::vector<Diagnostic> diagnostics;
};

[[nodiscard]] NodeResult execute_node(const NodeExecutionContext& context);
[[nodiscard]] double number_parameter(const GraphNode& node,
                                      const std::string& key,
                                      double fallback);
[[nodiscard]] std::int32_t integer_parameter(const GraphNode& node,
                                             const std::string& key,
                                             std::int32_t fallback);
[[nodiscard]] bool boolean_parameter(const GraphNode& node,
                                     const std::string& key, bool fallback);
[[nodiscard]] std::string string_parameter(const GraphNode& node,
                                           const std::string& key,
                                           std::string fallback);

}  // namespace shade
