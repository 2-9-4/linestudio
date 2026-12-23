#include "shade/export.hpp"
#include "shade/runtime.hpp"

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>

namespace {

using shade::Json;

Json read_json(const std::filesystem::path& path) {
  std::ifstream stream(path);
  if (!stream) throw std::runtime_error("cannot open " + path.string());
  Json value;
  stream >> value;
  return value;
}

void write_bytes(const std::filesystem::path& path,
                 const std::vector<std::uint8_t>& bytes) {
  if (!path.parent_path().empty()) std::filesystem::create_directories(path.parent_path());
  std::ofstream stream(path, std::ios::binary);
  if (!stream) throw std::runtime_error("cannot write " + path.string());
  stream.write(reinterpret_cast<const char*>(bytes.data()),
               static_cast<std::streamsize>(bytes.size()));
}

const char* severity_name(shade::Diagnostic::Severity severity) {
  switch (severity) {
    case shade::Diagnostic::Severity::Info: return "info";
    case shade::Diagnostic::Severity::Warning: return "warning";
    case shade::Diagnostic::Severity::Error: return "error";
  }
  return "error";
}

void print_diagnostics(const std::vector<shade::Diagnostic>& diagnostics) {
  for (const auto& diagnostic : diagnostics) {
    std::cerr << severity_name(diagnostic.severity) << " [" << diagnostic.code << "] ";
    if (diagnostic.node_id) std::cerr << "node " << *diagnostic.node_id << ": ";
    std::cerr << diagnostic.message << '\n';
  }
}

bool has_errors(const std::vector<shade::Diagnostic>& diagnostics) {
  return std::any_of(diagnostics.begin(), diagnostics.end(), [](const auto& diagnostic) {
    return diagnostic.severity == shade::Diagnostic::Severity::Error;
  });
}

std::pair<int, int> parse_range(const std::string& value) {
  const auto separator = value.find(':');
  if (separator == std::string::npos) {
    const auto item = std::stoi(value);
    return {item, item};
  }
  auto first = std::stoi(value.substr(0, separator));
  auto last = std::stoi(value.substr(separator + 1));
  if (first > last) std::swap(first, last);
  return {first, last};
}

std::string padded(int value) {
  std::ostringstream output;
  output << std::setw(6) << std::setfill('0') << value;
  return output.str();
}

void usage() {
  std::cout <<
      "Shade/Nodal native renderer\n\n"
      "  shade catalog\n"
      "  shade validate <graph.shade.json>\n"
      "  shade render <graph.shade.json> --out <dir> [--output <id|all>]\n"
      "      [--jobs N] [--frame N | --frames START:END] [--frame-count N] [--fps N]\n"
      "      [--duration S] [--variation N | --variations START:END]\n"
      "      [--variation-count N] [--archive FILE.zip]\n";
}

}  // namespace

int main(int argc, char** argv) try {
  if (argc < 2) { usage(); return 2; }
  const std::string command = argv[1];
  if (command == "catalog") {
    shade::Runtime runtime;
    std::cout << runtime.catalog_json().dump(2) << '\n';
    return 0;
  }
  if (command != "validate" && command != "render") { usage(); return 2; }
  if (argc < 3) { usage(); return 2; }

  const auto graph_path = std::filesystem::path(argv[2]);
  std::filesystem::path output_directory = ".";
  std::string requested_output;
  std::size_t jobs = 0;
  shade::RenderContext render;
  render.revision = 1;
  double fps = 30.0;
  std::optional<std::pair<int, int>> frame_range;
  std::optional<std::pair<int, int>> variation_range;
  std::optional<std::filesystem::path> archive_path;
  bool duration_explicit = false;
  for (int index = 3; index < argc; ++index) {
    const std::string argument = argv[index];
    const auto next = [&]() -> std::string {
      if (++index >= argc) throw std::runtime_error("missing value for " + argument);
      return argv[index];
    };
    if (argument == "--out") output_directory = next();
    else if (argument == "--output") requested_output = next();
    else if (argument == "--jobs") jobs = static_cast<std::size_t>(std::stoul(next()));
    else if (argument == "--frame") render.frame = std::stoi(next());
    else if (argument == "--frames") frame_range = parse_range(next());
    else if (argument == "--frame-count") render.frame_count = std::max(1, std::stoi(next()));
    else if (argument == "--fps") fps = std::stod(next());
    else if (argument == "--duration") { render.duration_seconds = std::stod(next()); duration_explicit = true; }
    else if (argument == "--variation") render.variation_index = std::stoi(next());
    else if (argument == "--variations") variation_range = parse_range(next());
    else if (argument == "--variation-count") render.variation_count = std::max(1, std::stoi(next()));
    else if (argument == "--archive") archive_path = std::filesystem::path(next());
    else throw std::runtime_error("unknown option " + argument);
  }
  render.export_artifacts = command == "render";

  const auto document = shade::GraphDocument::from_json(read_json(graph_path));
  shade::Runtime runtime({jobs, 512ULL * 1024ULL * 1024ULL});
  auto diagnostics = runtime.load_graph(document);
  print_diagnostics(diagnostics);
  if (has_errors(diagnostics)) return 1;
  if (command == "validate") {
    std::cout << "valid: " << document.nodes.size() << " nodes, "
              << document.edges.size() << " edges\n";
    return 0;
  }

  std::vector<std::string> sinks;
  if (!requested_output.empty() && requested_output != "all") {
    sinks.push_back(requested_output);
  } else if (requested_output == "all") {
    for (const auto& node : document.nodes) {
      if (node.type == "svg/SVGOutput" || node.type == "output/RotaryToolpath" || node.type == "output/GradientPNG" ||
          node.type == "3d/Viewer3D" || node.type == "gradient/Preview")
        sinks.push_back(node.id);
    }
  } else if (!document.selected_output.empty()) {
    sinks.push_back(document.selected_output);
  }
  runtime.set_active_sinks(sinks);
  const auto frames = frame_range.value_or(std::pair{render.frame, render.frame});
  const auto variations = variation_range.value_or(
      std::pair{render.variation_index, render.variation_index});
  render.frame_count = std::max(render.frame_count, frames.second + 1);
  render.variation_count = std::max(render.variation_count, variations.second + 1);
  if (!duration_explicit && fps > 0.0)
    render.duration_seconds = static_cast<double>(render.frame_count) / fps;
  const bool batch = frames.first != frames.second || variations.first != variations.second;
  std::vector<shade::ArchiveEntry> archive_entries;
  std::size_t written = 0;
  std::uint64_t revision = 0;
  for (int variation = variations.first; variation <= variations.second; ++variation) {
    for (int frame = frames.first; frame <= frames.second; ++frame) {
      render.revision = ++revision;
      render.frame = frame;
      render.variation_index = variation;
      render.time_seconds = fps > 0.0 ? frame / fps : 0.0;
      render.progress = render.frame_count > 1 ?
          static_cast<double>(frame) / static_cast<double>(render.frame_count - 1) : 0.0;
      auto result = runtime.evaluate(render, [](auto, const auto& node, auto complete, auto total) {
        std::cerr << "\r" << complete << '/' << total << " " << node << "        " << std::flush;
      });
      std::cerr << '\n';
      print_diagnostics(result.diagnostics);
      if (result.cancelled || has_errors(result.diagnostics)) return 1;

      std::filesystem::path prefix;
      if (batch) {
        if (variations.first != variations.second)
          prefix /= "variation-" + padded(variation);
        if (frames.first != frames.second) prefix /= "frame-" + padded(frame);
      }
      for (const auto& [sink, outputs] : result.sinks) {
        for (const auto& [port_name, value] : outputs) {
          std::filesystem::path relative;
          std::vector<std::uint8_t> bytes;
          if (const auto* artifact = std::get_if<shade::ArtifactPtr>(&value); artifact && *artifact) {
            relative = prefix / (*artifact)->file_name;
            bytes = (*artifact)->bytes;
          } else if (const auto* image = std::get_if<shade::ImagePtr>(&value); image && *image) {
            relative = prefix / (sink + ".png");
            bytes = shade::encode_png(**image);
          } else if (const auto* mesh = std::get_if<shade::MeshPtr>(&value); mesh && *mesh) {
            relative = prefix / (sink + (port_name == "mesh" ? "" : "-" + port_name) + ".stl");
            bytes = shade::encode_binary_stl(**mesh);
          }
          if (bytes.empty()) continue;
          if (archive_path) archive_entries.emplace_back(relative.generic_string(), std::move(bytes));
          else write_bytes(output_directory / relative, bytes);
          ++written;
          (void)port_name;
        }
      }
    }
  }
  if (archive_path) {
    auto destination = *archive_path;
    if (destination.is_relative()) destination = output_directory / destination;
    write_bytes(destination, shade::encode_zip(archive_entries));
    std::cout << "archived " << written << " artifact(s) to " << destination << '\n';
    return written > 0 ? 0 : 1;
  }
  std::cout << "wrote " << written << " artifact(s) to " << output_directory << '\n';
  return written > 0 ? 0 : 1;
} catch (const std::exception& exception) {
  std::cerr << "error: " << exception.what() << '\n';
  return 1;
}
