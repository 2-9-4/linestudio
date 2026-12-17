#include "shade/runtime.hpp"

#include <algorithm>
#include <cstring>
#include <memory>
#include <string>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
EM_JS(void, shade_emit_progress,
      (double revision, const char* node, std::size_t completed, std::size_t total), {
  self.postMessage({
    type: 'runtimeEvent',
    event: {
      operation: 'progress', revision: revision, nodeId: UTF8ToString(node),
      completed: completed, total: total
    }
  });
});
#endif

namespace {

struct WasmRuntime {
  explicit WasmRuntime(shade::RuntimeOptions options) : runtime(options) {}
  shade::Runtime runtime;
  std::string event;
};

shade::Json diagnostic_json(const shade::Diagnostic& diagnostic) {
  shade::Json result{{"code", diagnostic.code}, {"message", diagnostic.message}};
  switch (diagnostic.severity) {
    case shade::Diagnostic::Severity::Info: result["severity"] = "info"; break;
    case shade::Diagnostic::Severity::Warning: result["severity"] = "warning"; break;
    case shade::Diagnostic::Severity::Error: result["severity"] = "error"; break;
  }
  if (diagnostic.node_id) result["nodeId"] = *diagnostic.node_id;
  if (diagnostic.edge_id) result["edgeId"] = *diagnostic.edge_id;
  return result;
}

shade::Json diagnostics_json(const std::vector<shade::Diagnostic>& diagnostics) {
  auto result = shade::Json::array();
  for (const auto& diagnostic : diagnostics) result.push_back(diagnostic_json(diagnostic));
  return result;
}

shade::Json value_json(const shade::Value& value) {
  if (const auto* geometry = std::get_if<shade::GeometryPtr>(&value); geometry && *geometry) {
    auto commands = shade::Json::array();
    for (const auto command : (*geometry)->commands)
      commands.push_back(static_cast<std::uint8_t>(command));
    auto styles = shade::Json::array();
    for (const auto& style : (*geometry)->styles) {
      styles.push_back({
          {"stroke", style.stroke.to_hex()}, {"fill", style.fill.to_hex()},
          {"strokeWidth", style.stroke_width}, {"fillOpacity", style.fill_opacity},
          {"hasStroke", style.has_stroke}, {"hasFill", style.has_fill},
      });
    }
    return {{"kind", "geometry"}, {"commands", std::move(commands)},
            {"coordinates", (*geometry)->coordinates},
            {"pathCommandOffsets", (*geometry)->path_command_offsets},
            {"pathCoordinateOffsets", (*geometry)->path_coordinate_offsets},
            {"pathStyleIds", (*geometry)->path_style_ids}, {"styles", std::move(styles)}};
  }
  if (const auto* artifact = std::get_if<shade::ArtifactPtr>(&value); artifact && *artifact) {
    shade::Json result{{"kind", "artifact"}, {"mimeType", (*artifact)->mime_type},
            {"fileName", (*artifact)->file_name},
            {"text", std::string((*artifact)->bytes.begin(), (*artifact)->bytes.end())}};
    if ((*artifact)->preview_surface) {
      const auto& s = *(*artifact)->preview_surface;
      result["surface"] = {{"width", s.width}, {"height", s.height},
          {"axialLength", s.axial_length}, {"radiusStart", s.radius_start},
          {"radiusEnd", s.radius_end}};
    }
    return result;
  }
  if (const auto* image = std::get_if<shade::ImagePtr>(&value); image && *image) {
    return {{"kind", "image"}, {"width", (*image)->width}, {"height", (*image)->height},
            {"pixels", (*image)->pixels}};
  }
  if (const auto* mesh = std::get_if<shade::MeshPtr>(&value); mesh && *mesh) {
    auto materials = shade::Json::array();
    for (const auto& material : (*mesh)->materials)
      materials.push_back(material.to_hex());
    shade::Json result{{"kind", "mesh"}, {"positions", (*mesh)->positions},
            {"normals", (*mesh)->normals}, {"indices", (*mesh)->indices},
            {"materialIds", (*mesh)->material_ids},
            {"materials", std::move(materials)}};
    if ((*mesh)->spin_origin) result["spinOrigin"] = *(*mesh)->spin_origin;
    else if ((*mesh)->surface) result["spinOrigin"] = (*mesh)->surface->translation;
    return result;
  }
  if (const auto* number = std::get_if<double>(&value)) return {{"kind", "float"}, {"value", *number}};
  if (const auto* integer = std::get_if<std::int32_t>(&value)) return {{"kind", "integer"}, {"value", *integer}};
  return {{"kind", "none"}};
}

}  // namespace

extern "C" {

void* shade_create(const char* config_json) {
  try {
    shade::RuntimeOptions options;
    if (config_json && *config_json) {
      const auto config = shade::Json::parse(config_json);
      options.thread_count = config.value("threadCount", std::size_t{0});
      options.cache_budget_bytes = config.value("cacheBudgetBytes", options.cache_budget_bytes);
    }
    return new WasmRuntime(options);
  } catch (...) {
    return nullptr;
  }
}

void shade_destroy(void* handle) { delete static_cast<WasmRuntime*>(handle); }

int shade_command(void* handle, const char* command_json) {
  if (!handle || !command_json) return 0;
  auto& wrapper = *static_cast<WasmRuntime*>(handle);
  try {
    const auto command = shade::Json::parse(command_json);
    const auto operation = command.at("operation").get<std::string>();
    shade::Json event{{"operation", operation}};
    if (operation == "catalog") {
      event["catalog"] = wrapper.runtime.catalog_json();
    } else if (operation == "loadGraph") {
      event["diagnostics"] = diagnostics_json(wrapper.runtime.load_graph(
          shade::GraphDocument::from_json(command.at("graph"))));
    } else if (operation == "applyParameter") {
      event["diagnostics"] = diagnostics_json(wrapper.runtime.apply_parameter(
          command.at("nodeId").get<std::string>(), command.at("key").get<std::string>(),
          command.at("value"), command.at("revision").get<std::uint64_t>()));
    } else if (operation == "applyEdits") {
      event["diagnostics"] = diagnostics_json(wrapper.runtime.apply_edits(
          shade::GraphDocument::from_json(command.at("graph")),
          command.at("revision").get<std::uint64_t>()));
    } else if (operation == "setActiveSinks") {
      wrapper.runtime.set_active_sinks(command.at("sinks").get<std::vector<std::string>>());
    } else if (operation == "cancelBefore") {
      wrapper.runtime.cancel_before(command.at("revision").get<std::uint64_t>());
    } else if (operation == "evaluate" || operation == "export") {
      shade::RenderContext context;
      context.revision = command.at("revision").get<std::uint64_t>();
      context.time_seconds = command.value("timeSeconds", 0.0);
      context.duration_seconds = command.value("durationSeconds", 1.0);
      context.progress = command.value("progress", 0.0);
      context.frame = command.value("frame", 0);
      context.frame_count = command.value("frameCount", 1);
      context.variation_index = command.value("variationIndex", 0);
      context.variation_count = command.value("variationCount", 1);
      context.export_artifacts = operation == "export";
      auto result = wrapper.runtime.evaluate(context,
          [](auto revision, const auto& node, auto completed, auto total) {
#ifdef __EMSCRIPTEN__
            shade_emit_progress(static_cast<double>(revision), node.c_str(),
                                completed, total);
#else
            (void)revision; (void)node; (void)completed; (void)total;
#endif
          });
      event["revision"] = result.revision;
      event["cancelled"] = result.cancelled;
      event["diagnostics"] = diagnostics_json(result.diagnostics);
      event["executedNodes"] = result.executed_nodes;
      event["timings"] = shade::Json::array();
      for (const auto& timing : result.timings)
        event["timings"].push_back({{"nodeId", timing.node_id},
                                     {"startedMilliseconds", timing.started_milliseconds},
                                     {"milliseconds", timing.milliseconds},
                                     {"cacheHit", timing.cache_hit}});
      event["sinks"] = shade::Json::object();
      for (const auto& [sink, outputs] : result.sinks)
        for (const auto& [port, value] : outputs)
          event["sinks"][sink][port] = value_json(value);
    } else {
      throw std::runtime_error("unknown operation: " + operation);
    }
    wrapper.event = event.dump();
    return 1;
  } catch (const std::exception& exception) {
    wrapper.event = shade::Json{{"operation", "error"},
                                {"message", exception.what()}}.dump();
    return 0;
  }
}

std::size_t shade_read_event(void* handle, char* output, std::size_t capacity) {
  if (!handle) return 0;
  const auto& event = static_cast<WasmRuntime*>(handle)->event;
  const auto required = event.size() + 1;
  if (output && capacity > 0) {
    const auto count = std::min(event.size(), capacity - 1);
    std::memcpy(output, event.data(), count);
    output[count] = '\0';
  }
  return required;
}

const char* shade_event_data(void* handle) {
  return handle ? static_cast<WasmRuntime*>(handle)->event.c_str() : "";
}

}  // extern "C"
