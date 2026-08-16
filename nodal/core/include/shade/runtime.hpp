#pragma once

#include "shade/nodes.hpp"

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <queue>
#include <shared_mutex>
#include <thread>
#include <unordered_map>
#include <unordered_set>

namespace shade {

class WorkStealingPool;

struct NodeTiming {
  std::string node_id;
  double started_milliseconds{0.0};
  double milliseconds{0.0};
  bool cache_hit{false};
};

struct EvaluationResult {
  std::uint64_t revision{0};
  bool cancelled{false};
  std::unordered_map<std::string, OutputMap> sinks;
  std::vector<Diagnostic> diagnostics;
  std::vector<NodeTiming> timings;
  std::vector<std::string> executed_nodes;
};

struct RuntimeOptions {
  std::size_t thread_count{0};
  std::size_t cache_budget_bytes{512ULL * 1024ULL * 1024ULL};
};

using ProgressCallback = std::function<void(std::uint64_t, const std::string&,
                                            std::size_t, std::size_t)>;

class Runtime {
 public:
  explicit Runtime(RuntimeOptions options = {});
  ~Runtime();
  Runtime(const Runtime&) = delete;
  Runtime& operator=(const Runtime&) = delete;

  [[nodiscard]] std::vector<Diagnostic> load_graph(GraphDocument document);
  [[nodiscard]] std::vector<Diagnostic> apply_parameter(
      const std::string& node_id, const std::string& key, Json value,
      std::uint64_t revision);
  [[nodiscard]] std::vector<Diagnostic> apply_edits(
      GraphDocument document, std::uint64_t revision);
  void set_active_sinks(std::vector<std::string> sinks);
  void mark_dirty(const std::unordered_set<std::string>& nodes,
                  std::uint64_t revision);
  void cancel_before(std::uint64_t revision) noexcept;
  [[nodiscard]] EvaluationResult evaluate(const RenderContext& context,
                                          ProgressCallback progress = {});
  [[nodiscard]] std::optional<Value> output(const std::string& node_id,
                                            const std::string& port) const;
  [[nodiscard]] Json catalog_json() const;
  [[nodiscard]] const CompiledGraph* graph() const noexcept;

 private:
  struct CacheEntry {
    OutputMap outputs;
    std::uint64_t generation{0};
    std::size_t bytes{0};
    std::uint64_t last_used{0};
    double cost_ms{1.0};
  };

  [[nodiscard]] bool evict_if_needed(const std::unordered_set<std::string>& pinned);

  RuntimeOptions options_;
  std::unique_ptr<WorkStealingPool> pool_;
  NodeCatalog catalog_;
  std::shared_ptr<CompiledGraph> graph_;
  std::vector<std::string> active_sinks_;
  std::unordered_set<std::string> dirty_;
  mutable std::shared_mutex mutex_;
  std::unordered_map<std::string, CacheEntry> cache_;
  std::atomic<std::uint64_t> cancellation_epoch_{0};
  std::uint64_t access_clock_{0};
  std::size_t cache_bytes_{0};
  RenderContext last_render_context_{};
  bool has_render_context_{false};
};

}  // namespace shade
