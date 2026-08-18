#include "shade/graph.hpp"

#include <algorithm>
#include <cmath>
#include <deque>
#include <stdexcept>

namespace shade {
namespace {

std::string input_key(const std::string& node, const std::string& port) {
  return node + "\x1f" + port;
}

Diagnostic error(std::string code, std::string message,
                 std::optional<std::string> node = std::nullopt,
                 std::optional<std::string> edge = std::nullopt) {
  return {Diagnostic::Severity::Error, std::move(code), std::move(message),
          std::move(node), std::move(edge)};
}

}  // namespace

GraphDocument GraphDocument::from_json(const Json& json) {
  GraphDocument result;
  result.schema_version = json.value("schemaVersion", 1U);
  result.graph_id = json.value("graphId", std::string{});
  if (result.schema_version != 1)
    throw std::runtime_error("unsupported graph schemaVersion " +
                             std::to_string(result.schema_version));

  for (const auto& item : json.value("nodes", Json::array())) {
    GraphNode node;
    node.id = item.at("id").get<std::string>();
    node.type = item.at("type").get<std::string>();
    node.type_version = item.value("typeVersion", 1U);
    const auto position = item.value("position", Json::object());
    node.position = {position.value("x", 0.0), position.value("y", 0.0)};
    node.parameters = item.value("parameters", Json::object());
    // Version-1 documents used a scalar tonal offset.  It was originally the
    // X coordinate of the legacy Gradient Offset node, so retain it as such
    // while supplying the formerly omitted Y coordinate.
    if (node.type == "gradient/Offset" && node.parameters.contains("offset")) {
      node.parameters["offset_x"] = node.parameters["offset"];
      node.parameters["offset_y"] = 0.0;
      node.parameters.erase("offset");
    }
    result.nodes.push_back(std::move(node));
  }
  for (const auto& item : json.value("edges", Json::array())) {
    GraphEdge edge;
    edge.id = item.at("id").get<std::string>();
    edge.from = {item.at("from").at("node").get<std::string>(),
                 item.at("from").at("port").get<std::string>()};
    edge.to = {item.at("to").at("node").get<std::string>(),
               item.at("to").at("port").get<std::string>()};
    result.edges.push_back(std::move(edge));
  }
  const auto ui = json.value("ui", Json::object());
  const auto viewport = ui.value("viewport", Json::object());
  result.viewport = {viewport.value("x", 0.0), viewport.value("y", 0.0),
                     viewport.value("zoom", 1.0)};
  result.selected_output = ui.value("selectedOutput", std::string{});
  result.pinned_previews =
      ui.value("pinnedPreviews", std::vector<std::string>{});
  return result;
}

Json GraphDocument::to_json() const {
  Json result{{"schemaVersion", schema_version}, {"graphId", graph_id}};
  result["nodes"] = Json::array();
  for (const auto& node : nodes) {
    result["nodes"].push_back({
        {"id", node.id},
        {"type", node.type},
        {"typeVersion", node.type_version},
        {"position", {{"x", node.position.x}, {"y", node.position.y}}},
        {"parameters", node.parameters},
    });
  }
  result["edges"] = Json::array();
  for (const auto& edge : edges) {
    result["edges"].push_back({
        {"id", edge.id},
        {"from", {{"node", edge.from.node}, {"port", edge.from.port}}},
        {"to", {{"node", edge.to.node}, {"port", edge.to.port}}},
    });
  }
  result["ui"] = {
      {"viewport", {{"x", viewport.x}, {"y", viewport.y}, {"zoom", viewport.zoom}}},
      {"selectedOutput", selected_output},
      {"pinnedPreviews", pinned_previews},
  };
  return result;
}

CompiledGraph::CompiledGraph(GraphDocument document, const NodeCatalog& catalog)
    : document_(std::move(document)) {
  compile(catalog);
}

void CompiledGraph::compile(const NodeCatalog& catalog) {
  for (std::size_t index = 0; index < document_.nodes.size(); ++index) {
    const auto& node = document_.nodes[index];
    if (node.id.empty()) {
      diagnostics_.push_back(error("node.id.empty", "Node IDs cannot be empty"));
      continue;
    }
    if (!node_indices_.emplace(node.id, index).second) {
      diagnostics_.push_back(error("node.id.duplicate", "Duplicate node ID: " + node.id,
                                   node.id));
    }
    const auto* descriptor = catalog.find(node.type);
    if (!descriptor) {
      diagnostics_.push_back(error("node.type.unknown", "Unknown node type: " + node.type,
                                   node.id));
    } else if (node.type_version > descriptor->version) {
      diagnostics_.push_back(error("node.version.newer",
                                   "Node requires a newer runtime: " + node.type,
                                   node.id));
    } else {
      for (const auto& [key, value] : node.parameters.items()) {
        const auto parameter = std::find_if(
            descriptor->parameters.begin(), descriptor->parameters.end(),
            [&](const ParameterDescriptor& item) { return item.key == key; });
        if (parameter == descriptor->parameters.end()) {
          diagnostics_.push_back(error("node.parameter.unknown",
              "Unknown parameter " + key + " on " + node.type, node.id));
          continue;
        }
        bool correct_type = false;
        switch (parameter->kind) {
          case ParameterKind::Float: correct_type = value.is_number(); break;
          case ParameterKind::Integer:
            correct_type = value.is_number() &&
                std::floor(value.get<double>()) == value.get<double>();
            break;
          case ParameterKind::Boolean: correct_type = value.is_boolean(); break;
          case ParameterKind::String:
          case ParameterKind::Color:
          case ParameterKind::Choice: correct_type = value.is_string(); break;
        }
        if (!correct_type) {
          diagnostics_.push_back(error("node.parameter.type",
              "Parameter " + key + " has the wrong type", node.id));
          continue;
        }
        if (value.is_number()) {
          const auto number = value.get<double>();
          if ((parameter->minimum && number < *parameter->minimum) ||
              (parameter->maximum && number > *parameter->maximum)) {
            diagnostics_.push_back(error("node.parameter.range",
                "Parameter " + key + " is outside its allowed range", node.id));
          }
        }
        if (parameter->kind == ParameterKind::Choice &&
            std::find(parameter->choices.begin(), parameter->choices.end(),
                      value.get<std::string>()) == parameter->choices.end()) {
          diagnostics_.push_back(error("node.parameter.choice",
              "Parameter " + key + " has an unsupported choice", node.id));
        }
      }
    }
    incoming_[node.id];
    outgoing_[node.id];
  }

  std::unordered_set<std::string> edge_ids;
  for (std::size_t index = 0; index < document_.edges.size(); ++index) {
    const auto& edge = document_.edges[index];
    if (!edge_ids.insert(edge.id).second) {
      diagnostics_.push_back(error("edge.id.duplicate", "Duplicate edge ID: " + edge.id,
                                   std::nullopt, edge.id));
    }
    const auto source = node(edge.from.node);
    const auto target = node(edge.to.node);
    if (!source || !target) {
      diagnostics_.push_back(error("edge.node.missing", "Edge references a missing node",
                                   std::nullopt, edge.id));
      continue;
    }
    const auto* source_descriptor = catalog.find(source->type);
    const auto* target_descriptor = catalog.find(target->type);
    if (!source_descriptor || !target_descriptor) continue;
    const auto output = std::find_if(
        source_descriptor->outputs.begin(), source_descriptor->outputs.end(),
        [&](const PortDescriptor& port) { return port.key == edge.from.port; });
    const auto input = std::find_if(
        target_descriptor->inputs.begin(), target_descriptor->inputs.end(),
        [&](const PortDescriptor& port) { return port.key == edge.to.port; });
    if (output == source_descriptor->outputs.end()) {
      diagnostics_.push_back(error("edge.output.unknown",
                                   "Unknown output port " + edge.from.port,
                                   source->id, edge.id));
      continue;
    }
    if (input == target_descriptor->inputs.end()) {
      diagnostics_.push_back(error("edge.input.unknown", "Unknown input port " + edge.to.port,
                                   target->id, edge.id));
      continue;
    }
    if (!types_compatible(output->type, input->type)) {
      diagnostics_.push_back(error(
          "edge.type.mismatch",
          value_type_name(output->type) + " cannot connect to " +
              value_type_name(input->type),
          target->id, edge.id));
      continue;
    }
    const auto key = input_key(edge.to.node, edge.to.port);
    if (!input_edges_.emplace(key, index).second) {
      diagnostics_.push_back(error("edge.input.multiple",
                                   "An input may have only one connection", target->id,
                                   edge.id));
      continue;
    }
    outgoing_[edge.from.node].push_back(index);
    incoming_[edge.to.node].push_back(index);
  }

  if (topological_order().size() != document_.nodes.size())
    diagnostics_.push_back(error("graph.cycle", "Graph must be acyclic"));
}

const GraphDocument& CompiledGraph::document() const noexcept { return document_; }

const GraphNode* CompiledGraph::node(const std::string& id) const {
  const auto found = node_indices_.find(id);
  return found == node_indices_.end() ? nullptr : &document_.nodes[found->second];
}

const GraphEdge* CompiledGraph::input_edge(const std::string& node_id,
                                           const std::string& port) const {
  const auto found = input_edges_.find(input_key(node_id, port));
  return found == input_edges_.end() ? nullptr : &document_.edges[found->second];
}

const std::vector<std::size_t>& CompiledGraph::incoming(const std::string& node_id) const {
  static const std::vector<std::size_t> empty;
  const auto found = incoming_.find(node_id);
  return found == incoming_.end() ? empty : found->second;
}

const std::vector<std::size_t>& CompiledGraph::outgoing(const std::string& node_id) const {
  static const std::vector<std::size_t> empty;
  const auto found = outgoing_.find(node_id);
  return found == outgoing_.end() ? empty : found->second;
}

std::unordered_set<std::string> CompiledGraph::ancestors_of(
    const std::vector<std::string>& sinks) const {
  std::unordered_set<std::string> result;
  std::vector<std::string> pending = sinks;
  while (!pending.empty()) {
    auto id = std::move(pending.back());
    pending.pop_back();
    if (!node(id) || !result.insert(id).second) continue;
    for (const auto edge_index : incoming(id))
      pending.push_back(document_.edges[edge_index].from.node);
  }
  return result;
}

std::unordered_set<std::string> CompiledGraph::descendants_of(
    const std::unordered_set<std::string>& roots) const {
  std::unordered_set<std::string> result;
  std::vector<std::string> pending(roots.begin(), roots.end());
  while (!pending.empty()) {
    auto id = std::move(pending.back());
    pending.pop_back();
    if (!node(id) || !result.insert(id).second) continue;
    for (const auto edge_index : outgoing(id))
      pending.push_back(document_.edges[edge_index].to.node);
  }
  return result;
}

std::vector<std::string> CompiledGraph::topological_order() const {
  std::unordered_map<std::string, std::size_t> degrees;
  std::deque<std::string> ready;
  for (const auto& node_value : document_.nodes) {
    degrees[node_value.id] = incoming(node_value.id).size();
    if (degrees[node_value.id] == 0) ready.push_back(node_value.id);
  }
  std::vector<std::string> result;
  while (!ready.empty()) {
    auto id = std::move(ready.front());
    ready.pop_front();
    result.push_back(id);
    for (const auto edge_index : outgoing(id)) {
      auto& degree = degrees[document_.edges[edge_index].to.node];
      if (degree > 0 && --degree == 0) ready.push_back(document_.edges[edge_index].to.node);
    }
  }
  return result;
}

const std::vector<Diagnostic>& CompiledGraph::diagnostics() const noexcept {
  return diagnostics_;
}

bool CompiledGraph::valid() const noexcept {
  return std::none_of(diagnostics_.begin(), diagnostics_.end(), [](const Diagnostic& item) {
    return item.severity == Diagnostic::Severity::Error;
  });
}

bool CompiledGraph::would_create_cycle(const GraphEdge& edge) const {
  if (edge.from.node == edge.to.node) return true;
  const auto descendants = descendants_of({edge.to.node});
  return descendants.contains(edge.from.node);
}

}  // namespace shade
