#include "shade/svg.hpp"

#include <iomanip>
#include <optional>
#include <sstream>

namespace shade {
namespace {

std::size_t coordinate_count(PathCommand command) {
  switch (command) {
    case PathCommand::MoveTo:
    case PathCommand::LineTo: return 2;
    case PathCommand::QuadraticTo: return 4;
    case PathCommand::CubicTo: return 6;
    case PathCommand::ArcTo: return 7;
    case PathCommand::Close: return 0;
  }
  return 0;
}

std::string escape_xml(const std::string& input) {
  std::string result;
  result.reserve(input.size());
  for (const char value : input) {
    switch (value) {
      case '&': result += "&amp;"; break;
      case '<': result += "&lt;"; break;
      case '>': result += "&gt;"; break;
      case '\"': result += "&quot;"; break;
      default: result.push_back(value); break;
    }
  }
  return result;
}

}  // namespace

std::string geometry_to_svg_paths(const Geometry2D& geometry) {
  std::ostringstream out;
  out << std::fixed << std::setprecision(2);
  for (std::size_t path = 0; path < geometry.path_count(); ++path) {
    const auto& style = geometry.path_style(path);
    out << "<path d=\"";
    std::size_t coordinate = geometry.path_coordinate_offsets[path];
    for (std::size_t command = geometry.path_command_offsets[path];
         command < geometry.path_command_offsets[path + 1]; ++command) {
      switch (geometry.commands[command]) {
        case PathCommand::MoveTo:
          out << "M " << geometry.coordinates[coordinate] << ' '
              << geometry.coordinates[coordinate + 1] << ' ';
          break;
        case PathCommand::LineTo:
          out << "L " << geometry.coordinates[coordinate] << ' '
              << geometry.coordinates[coordinate + 1] << ' ';
          break;
        case PathCommand::QuadraticTo:
          out << "Q " << geometry.coordinates[coordinate] << ' '
              << geometry.coordinates[coordinate + 1] << ' '
              << geometry.coordinates[coordinate + 2] << ' '
              << geometry.coordinates[coordinate + 3] << ' ';
          break;
        case PathCommand::CubicTo:
          out << "C " << geometry.coordinates[coordinate] << ' '
              << geometry.coordinates[coordinate + 1] << ' '
              << geometry.coordinates[coordinate + 2] << ' '
              << geometry.coordinates[coordinate + 3] << ' '
              << geometry.coordinates[coordinate + 4] << ' '
              << geometry.coordinates[coordinate + 5] << ' ';
          break;
        case PathCommand::ArcTo:
          out << "A " << geometry.coordinates[coordinate] << ' '
              << geometry.coordinates[coordinate + 1] << ' '
              << geometry.coordinates[coordinate + 2] << ' '
              << static_cast<int>(geometry.coordinates[coordinate + 3]) << ' '
              << static_cast<int>(geometry.coordinates[coordinate + 4]) << ' '
              << geometry.coordinates[coordinate + 5] << ' '
              << geometry.coordinates[coordinate + 6] << ' ';
          break;
        case PathCommand::Close: out << "Z"; break;
      }
      coordinate += coordinate_count(geometry.commands[command]);
    }
    out << "\" stroke=\""
        << (style.has_stroke ? escape_xml(style.stroke.to_hex()) : "none")
        << "\" stroke-width=\"" << style.stroke_width << "\" fill=\""
        << (style.has_fill ? escape_xml(style.fill.to_hex()) : "none") << '"';
    if (style.has_fill && style.fill_opacity < 1.0)
      out << " fill-opacity=\"" << style.fill_opacity << '"';
    out << "/>";
  }
  return out.str();
}

std::string wrap_svg(double width, double height,
                     const std::optional<ColorRGBA>& background,
                     const Geometry2D& geometry) {
  std::ostringstream out;
  out << "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" << width
      << "\" height=\"" << height << "\" viewBox=\"0 0 " << width << ' '
      << height << "\">";
  if (background && background->a != 0) {
    out << "<rect width=\"100%\" height=\"100%\" fill=\""
        << background->to_hex() << "\"/>";
  }
  out << geometry_to_svg_paths(geometry) << "</svg>";
  return out.str();
}

}  // namespace shade
