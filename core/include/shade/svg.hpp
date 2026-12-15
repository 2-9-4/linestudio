#pragma once

#include "shade/value.hpp"

#include <string>

namespace shade {

[[nodiscard]] std::string geometry_to_svg_paths(const Geometry2D& geometry);
[[nodiscard]] std::string wrap_svg(double width, double height,
                                   const std::optional<ColorRGBA>& background,
                                   const Geometry2D& geometry);

}  // namespace shade
