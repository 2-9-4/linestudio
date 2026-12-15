#pragma once

#include "shade/catalog.hpp"

#include <nlohmann/json.hpp>

#include <cstdint>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace shade {

using Json = nlohmann::json;

struct Position {
  double x{0.0};
  double y{0.0};
};

struct GraphNode {
  std::string id;
  std::string type;
  std::uint32_t type_version{1};
  Position position;
  Json parameters{Json::object()};
};

struct EdgeEndpoint {
  std::string node;
  std::string port;
};

struct GraphEdge {
  std::string id;
  EdgeEndpoint from;
  EdgeEndpoint to;
};

struct Viewport {
  double x{0.0};
  double y{0.0};
  double zoom{1.0};
};

struct RepeatGroupDocument {
  std::string id;
  std::vector<std::string> node_ids;
  std::int32_t count{1};
};

struct GraphDocument {
  std::uint32_t schema_version{1};
  std::string graph_id;
  std::vector<GraphNode> nodes;
  std::vector<GraphEdge> edges;
  std::vector<RepeatGroupDocument> repeat_groups;
  Viewport viewport;
  std::string selected_output;
  std::vector<std::string> pinned_previews;

  [[nodiscard]] static GraphDocument from_json(const Json& json);
  [[nodiscard]] Json to_json() const;
};

[[nodiscard]] GraphDocument expand_repeat_groups(GraphDocument document,
                                                  const NodeCatalog& catalog);

struct Diagnostic {
  enum class Severity : std::uint8_t { Info, Warning, Error };
  Severity severity{Severity::Error};
  std::string code;
  std::string message;
  std::optional<std::string> node_id;
  std::optional<std::string> edge_id;
};

class CompiledGraph {
 public:
  explicit CompiledGraph(GraphDocument document, const NodeCatalog& catalog);

  [[nodiscard]] const GraphDocument& document() const noexcept;
  [[nodiscard]] const GraphNode* node(const std::string& id) const;
  [[nodiscard]] const GraphEdge* input_edge(const std::string& node,
                                             const std::string& port) const;
  [[nodiscard]] const std::vector<std::size_t>& incoming(
      const std::string& node) const;
  [[nodiscard]] const std::vector<std::size_t>& outgoing(
      const std::string& node) const;
  [[nodiscard]] std::unordered_set<std::string> ancestors_of(
      const std::vector<std::string>& sinks) const;
  [[nodiscard]] std::unordered_set<std::string> descendants_of(
      const std::unordered_set<std::string>& roots) const;
  [[nodiscard]] std::vector<std::string> topological_order() const;
  [[nodiscard]] const std::vector<Diagnostic>& diagnostics() const noexcept;
  [[nodiscard]] bool valid() const noexcept;
  [[nodiscard]] bool would_create_cycle(const GraphEdge& edge) const;

 private:
  void compile(const NodeCatalog& catalog);

  GraphDocument document_;
  std::unordered_map<std::string, std::size_t> node_indices_;
  std::unordered_map<std::string, std::vector<std::size_t>> incoming_;
  std::unordered_map<std::string, std::vector<std::size_t>> outgoing_;
  std::unordered_map<std::string, std::size_t> input_edges_;
  std::vector<Diagnostic> diagnostics_;
};

}  // namespace shade
