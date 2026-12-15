#pragma once

#include "shade/value.hpp"

#include <cstdint>
#include <string>
#include <utility>
#include <vector>

namespace shade {

[[nodiscard]] std::vector<std::uint8_t> encode_png(const ImageRGBA8& image);
[[nodiscard]] std::vector<std::uint8_t> encode_binary_stl(const Mesh3D& mesh);
using ArchiveEntry = std::pair<std::string, std::vector<std::uint8_t>>;
[[nodiscard]] std::vector<std::uint8_t> encode_zip(
    const std::vector<ArchiveEntry>& entries);

}  // namespace shade
