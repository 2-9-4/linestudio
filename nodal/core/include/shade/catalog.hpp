#pragma once

#include "shade/value.hpp"

#include <nlohmann/json_fwd.hpp>

#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace shade {

enum class ParameterKind : std::uint8_t {
  Float,
  Integer,
  Boolean,
  String,
  Color,
  Choice,
};

struct ParameterDescriptor {
  std::string key;
  std::string label;
  ParameterKind kind{ParameterKind::Float};
  std::string default_json;
  std::optional<double> minimum;
  std::optional<double> maximum;
  double step{1.0};
  std::vector<std::string> choices;
};

struct PortDescriptor {
  std::string key;
  std::string label;
  ValueType type{ValueType::None};
  bool optional{false};
};

struct NodeDescriptor {
  std::string type;
  std::string title;
  std::string category;
  std::uint32_t version{1};
  std::vector<ParameterDescriptor> parameters;
  std::vector<PortDescriptor> inputs;
  std::vector<PortDescriptor> outputs;
  bool sink{false};
  bool shardable{false};
};

class NodeCatalog {
 public:
  NodeCatalog();

  [[nodiscard]] const NodeDescriptor* find(const std::string& type) const;
  [[nodiscard]] const std::vector<NodeDescriptor>& nodes() const noexcept;
  [[nodiscard]] nlohmann::json to_json() const;

 private:
  std::vector<NodeDescriptor> nodes_;
  std::unordered_map<std::string, std::size_t> by_type_;
};

[[nodiscard]] std::string parameter_kind_name(ParameterKind kind);
[[nodiscard]] bool has_canvas_dimensions(const std::string& type);

}  // namespace shade
