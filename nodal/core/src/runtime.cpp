#include "shade/runtime.hpp"

#include <algorithm>
#include <cmath>
#include <exception>
#include <deque>
#include <future>
#include <limits>
#include <set>
#include <string_view>

namespace shade {
class WorkStealingPool {
 public:
  explicit WorkStealingPool(std::size_t count) {
    queues_.reserve(count);
    for (std::size_t index = 0; index < count; ++index)
      queues_.push_back(std::make_unique<Queue>());
    threads_.reserve(count);
    for (std::size_t index = 0; index < count; ++index)
      threads_.emplace_back([this, index] { run(index); });
  }

  ~WorkStealingPool() {
    stopping_.store(true, std::memory_order_release);
    wake_.notify_all();
    for (auto& thread : threads_)
      if (thread.joinable()) thread.join();
  }

  std::future<void> submit(std::function<void()> function) {
    auto task = std::make_shared<std::packaged_task<void()>>(std::move(function));
    auto future = task->get_future();
    const auto target = next_queue_.fetch_add(1, std::memory_order_relaxed) % queues_.size();
    {
      std::lock_guard lock(queues_[target]->mutex);
      queues_[target]->tasks.emplace_back([task] { (*task)(); });
    }
    queued_.fetch_add(1, std::memory_order_release);
    wake_.notify_one();
    return future;
  }

 private:
  struct Queue {
    std::mutex mutex;
    std::deque<std::function<void()>> tasks;
  };

  bool take(std::size_t own, std::function<void()>& task) {
    for (std::size_t offset = 0; offset < queues_.size(); ++offset) {
      const auto index = (own + offset) % queues_.size();
      std::lock_guard lock(queues_[index]->mutex);
      if (queues_[index]->tasks.empty()) continue;
      if (offset == 0) {
        task = std::move(queues_[index]->tasks.back());
        queues_[index]->tasks.pop_back();
      } else {
        task = std::move(queues_[index]->tasks.front());
        queues_[index]->tasks.pop_front();
      }
      queued_.fetch_sub(1, std::memory_order_acq_rel);
      return true;
    }
    return false;
  }

  void run(std::size_t index) {
    while (!stopping_.load(std::memory_order_acquire)) {
      std::function<void()> task;
      if (take(index, task)) {
        task();
        continue;
      }
      std::unique_lock lock(wake_mutex_);
      wake_.wait(lock, [&] {
        return stopping_.load(std::memory_order_acquire) ||
               queued_.load(std::memory_order_acquire) > 0;
      });
    }
  }

  std::vector<std::unique_ptr<Queue>> queues_;
  std::vector<std::thread> threads_;
  std::atomic<std::size_t> next_queue_{0};
  std::atomic<std::size_t> queued_{0};
  std::atomic<bool> stopping_{false};
  std::mutex wake_mutex_;
  std::condition_variable wake_;
};

namespace {

#ifndef SHADE_SINGLE_THREADED_WASM
std::size_t default_thread_count() {
  const auto detected = std::thread::hardware_concurrency();
  return std::max(1U, detected);
}
#endif

struct ReadyTask {
  double priority{0.0};
  std::string node;
  bool operator<(const ReadyTask& other) const noexcept {
    if (priority != other.priority) return priority < other.priority;
    return node > other.node;
  }
};

std::optional<CanvasShape> shape_of(const Value& value) {
  if (const auto* geometry = std::get_if<GeometryPtr>(&value); geometry && *geometry)
    return (*geometry)->shape;
  if (const auto* field = std::get_if<FieldPtr>(&value); field && *field)
    return (*field)->shape;
  if (const auto* image = std::get_if<ImagePtr>(&value); image && *image)
    return (*image)->shape;
  if (const auto* histogram = std::get_if<HistogramPtr>(&value);
      histogram && *histogram && (*histogram)->geometry)
    return (*histogram)->geometry->shape;
  return std::nullopt;
}

std::optional<CanvasShape> infer_shape(const InputMap& inputs) {
  static constexpr std::string_view preferred[] = {
      "geometry", "input", "field", "gradient", "a", "b", "mesh"};
  for (const auto key : preferred) {
    const auto found = inputs.find(std::string(key));
    if (found == inputs.end()) continue;
    if (auto shape = shape_of(found->second)) return shape;
  }
  for (const auto& [_, value] : inputs)
    if (auto shape = shape_of(value)) return shape;
  return std::nullopt;
}

}  // namespace

Runtime::Runtime(RuntimeOptions options) : options_(options) {
#ifdef SHADE_SINGLE_THREADED_WASM
  options_.thread_count = 1;
#else
  if (options_.thread_count == 0) options_.thread_count = default_thread_count();
#endif
  options_.thread_count = std::max<std::size_t>(1, options_.thread_count);
#ifndef SHADE_SINGLE_THREADED_WASM
  if (options_.thread_count > 1)
    pool_ = std::make_unique<WorkStealingPool>(options_.thread_count);
#endif
}

Runtime::~Runtime() {
  cancel_before(std::numeric_limits<std::uint64_t>::max());
  // Join scheduler workers while every graph/cache member they may reference
  // is still alive (member destruction otherwise happens in reverse order).
  pool_.reset();
}

std::vector<Diagnostic> Runtime::load_graph(GraphDocument document) {
  document = expand_repeat_groups(std::move(document), catalog_);
  auto compiled = std::make_shared<CompiledGraph>(std::move(document), catalog_);
  auto diagnostics = compiled->diagnostics();
  std::unique_lock lock(mutex_);
  graph_ = std::move(compiled);
  cache_.clear();
  cache_bytes_ = 0;
  dirty_.clear();
  active_sinks_.clear();
  has_render_context_ = false;
  if (graph_) {
    for (const auto& node : graph_->document().nodes) dirty_.insert(node.id);
    if (!graph_->document().selected_output.empty())
      active_sinks_.push_back(graph_->document().selected_output);
    if (active_sinks_.empty()) {
      for (const auto& node : graph_->document().nodes) {
        const auto* descriptor = catalog_.find(node.type);
        if (descriptor && descriptor->sink) {
          active_sinks_.push_back(node.id);
          break;
        }
      }
    }
  }
  return diagnostics;
}

std::vector<Diagnostic> Runtime::apply_edits(GraphDocument document,
                                             std::uint64_t revision) {
  document = expand_repeat_groups(std::move(document), catalog_);
  auto compiled = std::make_shared<CompiledGraph>(std::move(document), catalog_);
  auto diagnostics = compiled->diagnostics();
  if (!compiled->valid()) return diagnostics;

  std::unique_lock lock(mutex_);
  if (!graph_) {
    graph_ = std::move(compiled);
    for (const auto& node : graph_->document().nodes) dirty_.insert(node.id);
    cancellation_epoch_.store(revision, std::memory_order_release);
    return diagnostics;
  }

  const auto incoming_signature = [](const CompiledGraph& graph,
                                     const std::string& node_id) {
    std::vector<std::string> signature;
    for (const auto edge_index : graph.incoming(node_id)) {
      const auto& edge = graph.document().edges[edge_index];
      signature.push_back(edge.from.node + "\x1f" + edge.from.port + "\x1f" +
                          edge.to.port);
    }
    std::sort(signature.begin(), signature.end());
    return signature;
  };

  std::unordered_set<std::string> retained;
  for (const auto& node : compiled->document().nodes) {
    retained.insert(node.id);
    const auto* previous = graph_->node(node.id);
    if (!previous || previous->type != node.type ||
        previous->type_version != node.type_version ||
        previous->parameters != node.parameters ||
        incoming_signature(*graph_, node.id) != incoming_signature(*compiled, node.id)) {
      dirty_.insert(node.id);
    }
  }
  for (auto iterator = cache_.begin(); iterator != cache_.end();) {
    if (retained.contains(iterator->first)) {
      ++iterator;
    } else {
      cache_bytes_ -= iterator->second.bytes;
      iterator = cache_.erase(iterator);
    }
  }
  graph_ = std::move(compiled);
  cancellation_epoch_.store(revision, std::memory_order_release);
  return diagnostics;
}

std::vector<Diagnostic> Runtime::apply_parameter(
    const std::string& node_id, const std::string& key, Json value,
    std::uint64_t revision) {
  std::unique_lock lock(mutex_);
  if (!graph_) {
    return {{Diagnostic::Severity::Error, "runtime.graph.missing",
             "No graph is loaded", std::nullopt, std::nullopt}};
  }
  auto document = graph_->document();
  auto found = std::find_if(document.nodes.begin(), document.nodes.end(),
                            [&](const GraphNode& node) { return node.id == node_id; });
  if (found == document.nodes.end()) {
    return {{Diagnostic::Severity::Error, "runtime.node.missing",
             "Unknown node: " + node_id, node_id, std::nullopt}};
  }
  const auto* descriptor = catalog_.find(found->type);
  const auto parameter = descriptor ? std::find_if(
      descriptor->parameters.begin(), descriptor->parameters.end(),
      [&](const ParameterDescriptor& item) { return item.key == key; }) :
      std::vector<ParameterDescriptor>::const_iterator{};
  if (!descriptor || parameter == descriptor->parameters.end()) {
    return {{Diagnostic::Severity::Error, "runtime.parameter.unknown",
             "Unknown parameter: " + key, node_id, std::nullopt}};
  }
  found->parameters[key] = std::move(value);
  auto compiled = std::make_shared<CompiledGraph>(std::move(document), catalog_);
  auto diagnostics = compiled->diagnostics();
  if (!compiled->valid()) return diagnostics;
  graph_ = std::move(compiled);
  dirty_.insert(node_id);
  cancellation_epoch_.store(revision, std::memory_order_release);
  return diagnostics;
}

void Runtime::set_active_sinks(std::vector<std::string> sinks) {
  std::unique_lock lock(mutex_);
  active_sinks_ = std::move(sinks);
}

void Runtime::mark_dirty(const std::unordered_set<std::string>& nodes,
                         std::uint64_t revision) {
  std::unique_lock lock(mutex_);
  dirty_.insert(nodes.begin(), nodes.end());
  cancellation_epoch_.store(revision, std::memory_order_release);
}

void Runtime::cancel_before(std::uint64_t revision) noexcept {
  auto current = cancellation_epoch_.load(std::memory_order_relaxed);
  while (current < revision &&
         !cancellation_epoch_.compare_exchange_weak(
             current, revision, std::memory_order_release,
             std::memory_order_relaxed)) {
  }
}

EvaluationResult Runtime::evaluate(const RenderContext& context,
                                   ProgressCallback progress) {
  const auto evaluation_started = std::chrono::steady_clock::now();
  EvaluationResult evaluation;
  evaluation.revision = context.revision;
  cancel_before(context.revision);

  {
    std::unique_lock lock(mutex_);
    const bool render_changed = !has_render_context_ ||
        context.time_seconds != last_render_context_.time_seconds ||
        context.frame != last_render_context_.frame ||
        context.frame_count != last_render_context_.frame_count ||
        context.variation_index != last_render_context_.variation_index ||
        context.variation_count != last_render_context_.variation_count ||
        context.export_artifacts != last_render_context_.export_artifacts;
    if (render_changed && graph_) {
      for (const auto& node : graph_->document().nodes) {
        const auto* descriptor = catalog_.find(node.type);
        if (node.type == "util/Time" || node.type == "util/SeedVariations" ||
            node.type == "gradient/PerlinNoise3D" ||
            (descriptor && descriptor->sink &&
             context.export_artifacts != last_render_context_.export_artifacts))
          dirty_.insert(node.id);
      }
    }
    last_render_context_ = context;
    has_render_context_ = true;
  }

  std::shared_ptr<const CompiledGraph> graph;
  std::vector<std::string> sinks;
  std::unordered_set<std::string> dirty;
  {
    std::shared_lock lock(mutex_);
    graph = graph_;
    sinks = active_sinks_;
    dirty = dirty_;
  }
  if (!graph) {
    evaluation.diagnostics.push_back({Diagnostic::Severity::Error,
        "runtime.graph.missing", "No graph is loaded", std::nullopt, std::nullopt});
    return evaluation;
  }
  evaluation.diagnostics.insert(evaluation.diagnostics.end(),
                                graph->diagnostics().begin(), graph->diagnostics().end());
  if (!graph->valid()) return evaluation;
  if (sinks.empty()) return evaluation;

  const auto required = graph->ancestors_of(sinks);
  auto affected = graph->descendants_of(dirty);
  std::unordered_set<std::string> to_run;
  {
    std::shared_lock lock(mutex_);
    for (const auto& node : required) {
      if (affected.contains(node) || !cache_.contains(node)) to_run.insert(node);
    }
  }

  if (to_run.empty()) {
    std::unique_lock lock(mutex_);
    for (const auto& sink : sinks) {
      const auto found = cache_.find(sink);
      if (found != cache_.end()) {
        evaluation.sinks[sink] = found->second.outputs;
        found->second.last_used = ++access_clock_;
        evaluation.timings.push_back({sink, 0.0, 0.0, true});
      }
    }
    return evaluation;
  }

  std::unordered_map<std::string, std::size_t> dependencies;
  std::unordered_map<std::string, std::vector<std::string>> dependents;
  for (const auto& node : to_run) dependencies[node] = 0;
  for (const auto& node : to_run) {
    for (const auto edge_index : graph->incoming(node)) {
      const auto& edge = graph->document().edges[edge_index];
      if (to_run.contains(edge.from.node)) {
        ++dependencies[node];
        dependents[edge.from.node].push_back(node);
      }
    }
  }

  // Historical cost plus the longest downstream route provides critical-path
  // priority while retaining deterministic tie breaking by node ID.
  std::unordered_map<std::string, double> priority;
  auto order = graph->topological_order();
  std::reverse(order.begin(), order.end());
  {
    std::shared_lock lock(mutex_);
    for (const auto& node : order) {
      if (!to_run.contains(node)) continue;
      double downstream = 0.0;
      for (const auto& dependent : dependents[node])
        downstream = std::max(downstream, priority[dependent]);
      const auto cached = cache_.find(node);
      const double cost = cached == cache_.end() ? 1.0 : std::max(0.01, cached->second.cost_ms);
      priority[node] = cost + downstream;
    }
  }

  std::priority_queue<ReadyTask> ready;
  for (const auto& [node, count] : dependencies)
    if (count == 0) ready.push({priority[node], node});

  std::mutex scheduler_mutex;
  std::condition_variable scheduler_cv;
  std::size_t completed = 0;
  bool scheduler_cancelled = false;
  const auto worker_count = std::min(options_.thread_count, to_run.size());

  auto worker = [&] {
    while (true) {
      ReadyTask task;
      {
        std::unique_lock lock(scheduler_mutex);
        scheduler_cv.wait(lock, [&] {
          return scheduler_cancelled || !ready.empty() || completed == to_run.size();
        });
        if (scheduler_cancelled || completed == to_run.size()) return;
        task = ready.top();
        ready.pop();
      }

      if (cancellation_epoch_.load(std::memory_order_acquire) > context.revision) {
        std::unique_lock lock(scheduler_mutex);
        scheduler_cancelled = true;
        scheduler_cv.notify_all();
        return;
      }

      const auto* node = graph->node(task.node);
      InputMap inputs;
      if (node) {
        const auto* descriptor = catalog_.find(node->type);
        if (descriptor) {
          std::shared_lock cache_lock(mutex_);
          for (const auto& input_port : descriptor->inputs) {
            const auto* edge = graph->input_edge(node->id, input_port.key);
            if (!edge) continue;
            const auto source_cache = cache_.find(edge->from.node);
            if (source_cache == cache_.end()) continue;
            const auto source_output = source_cache->second.outputs.find(edge->from.port);
            if (source_output != source_cache->second.outputs.end())
              inputs.emplace(input_port.key, source_output->second);
          }
        }
      }

      const auto start = std::chrono::steady_clock::now();
      const auto started_ms = std::chrono::duration<double, std::milli>(
          start - evaluation_started).count();
      NodeResult result;
      try {
        if (node) result = execute_node(
            {*node, inputs, context, cancellation_epoch_, infer_shape(inputs)});
      } catch (const std::exception& exception) {
        result.diagnostics.push_back({Diagnostic::Severity::Error,
            "node.exception", exception.what(), task.node, std::nullopt});
      } catch (...) {
        result.diagnostics.push_back({Diagnostic::Severity::Error,
            "node.exception", "Unknown node exception", task.node, std::nullopt});
      }
      const auto elapsed = std::chrono::duration<double, std::milli>(
          std::chrono::steady_clock::now() - start).count();

      if (cancellation_epoch_.load(std::memory_order_acquire) <= context.revision) {
        std::size_t bytes = 0;
        for (const auto& [_, value] : result.outputs) bytes += value_byte_size(value);
        {
          std::unique_lock cache_lock(mutex_);
          auto& entry = cache_[task.node];
          cache_bytes_ -= entry.bytes;
          entry.outputs = std::move(result.outputs);
          ++entry.generation;
          entry.bytes = bytes;
          entry.last_used = ++access_clock_;
          entry.cost_ms = elapsed;
          cache_bytes_ += entry.bytes;
        }
      }

      std::size_t progress_completed = 0;
      {
        std::unique_lock lock(scheduler_mutex);
        evaluation.executed_nodes.push_back(task.node);
        evaluation.timings.push_back({task.node, started_ms, elapsed, false});
        evaluation.diagnostics.insert(evaluation.diagnostics.end(),
                                      result.diagnostics.begin(), result.diagnostics.end());
        ++completed;
        progress_completed = completed;
        for (const auto& dependent : dependents[task.node]) {
          auto& count = dependencies[dependent];
          if (count > 0 && --count == 0)
            ready.push({priority[dependent], dependent});
        }
        scheduler_cv.notify_all();
      }
      if (progress) progress(context.revision, task.node, progress_completed, to_run.size());
    }
  };

  if (worker_count == 1) {
    worker();
  } else {
    std::vector<std::future<void>> workers;
    workers.reserve(worker_count);
    for (std::size_t i = 0; i < worker_count; ++i)
      workers.push_back(pool_->submit(worker));
    for (auto& pending : workers) pending.get();
  }

  evaluation.cancelled = scheduler_cancelled ||
      cancellation_epoch_.load(std::memory_order_acquire) > context.revision;
  if (!evaluation.cancelled) {
    std::unique_lock lock(mutex_);
    for (const auto& node : to_run) dirty_.erase(node);
    for (const auto& sink : sinks) {
      const auto found = cache_.find(sink);
      if (found != cache_.end()) evaluation.sinks[sink] = found->second.outputs;
    }
  }
  if (!evict_if_needed(std::unordered_set<std::string>(sinks.begin(), sinks.end()))) {
    evaluation.diagnostics.push_back({Diagnostic::Severity::Warning,
        "runtime.memory.pressure",
        "Active preview values exceed the configured result-cache budget",
        std::nullopt, std::nullopt});
  }
  return evaluation;
}

std::optional<Value> Runtime::output(const std::string& node_id,
                                    const std::string& port) const {
  std::shared_lock lock(mutex_);
  const auto node = cache_.find(node_id);
  if (node == cache_.end()) return std::nullopt;
  const auto output = node->second.outputs.find(port);
  return output == node->second.outputs.end() ? std::nullopt : std::optional<Value>(output->second);
}

Json Runtime::catalog_json() const { return catalog_.to_json(); }

const CompiledGraph* Runtime::graph() const noexcept { return graph_.get(); }

bool Runtime::evict_if_needed(const std::unordered_set<std::string>& pinned) {
  std::unique_lock lock(mutex_);
  while (cache_bytes_ > options_.cache_budget_bytes) {
    auto victim = cache_.end();
    for (auto candidate = cache_.begin(); candidate != cache_.end(); ++candidate) {
      if (pinned.contains(candidate->first)) continue;
      if (victim == cache_.end() || candidate->second.last_used < victim->second.last_used)
        victim = candidate;
    }
    if (victim == cache_.end()) break;
    cache_bytes_ -= victim->second.bytes;
    cache_.erase(victim);
  }
  return cache_bytes_ <= options_.cache_budget_bytes;
}

}  // namespace shade
