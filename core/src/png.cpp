#include "shade/export.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <string_view>

namespace shade {
namespace {

void append_u32(std::vector<std::uint8_t>& output, std::uint32_t value) {
  output.push_back(static_cast<std::uint8_t>((value >> 24U) & 0xffU));
  output.push_back(static_cast<std::uint8_t>((value >> 16U) & 0xffU));
  output.push_back(static_cast<std::uint8_t>((value >> 8U) & 0xffU));
  output.push_back(static_cast<std::uint8_t>(value & 0xffU));
}

void append_u32_le(std::vector<std::uint8_t>& output, std::uint32_t value) {
  output.push_back(static_cast<std::uint8_t>(value & 0xffU));
  output.push_back(static_cast<std::uint8_t>((value >> 8U) & 0xffU));
  output.push_back(static_cast<std::uint8_t>((value >> 16U) & 0xffU));
  output.push_back(static_cast<std::uint8_t>((value >> 24U) & 0xffU));
}

void append_u16_le(std::vector<std::uint8_t>& output, std::uint16_t value) {
  output.push_back(static_cast<std::uint8_t>(value & 0xffU));
  output.push_back(static_cast<std::uint8_t>((value >> 8U) & 0xffU));
}

std::uint32_t crc32(const std::uint8_t* data, std::size_t size) {
  std::uint32_t crc = 0xffffffffU;
  for (std::size_t i = 0; i < size; ++i) {
    crc ^= data[i];
    for (int bit = 0; bit < 8; ++bit)
      crc = (crc >> 1U) ^ (0xedb88320U & (0U - (crc & 1U)));
  }
  return ~crc;
}

std::uint32_t adler32(const std::vector<std::uint8_t>& data) {
  std::uint32_t a = 1, b = 0;
  for (const auto value : data) {
    a = (a + value) % 65521U;
    b = (b + a) % 65521U;
  }
  return (b << 16U) | a;
}

void append_chunk(std::vector<std::uint8_t>& png, std::string_view type,
                  const std::vector<std::uint8_t>& data) {
  append_u32(png, static_cast<std::uint32_t>(data.size()));
  const auto crc_begin = png.size();
  png.insert(png.end(), type.begin(), type.end());
  png.insert(png.end(), data.begin(), data.end());
  append_u32(png, crc32(png.data() + crc_begin, 4 + data.size()));
}

void append_float(std::vector<std::uint8_t>& output, float value) {
  std::array<std::uint8_t, sizeof(float)> bytes{};
  std::memcpy(bytes.data(), &value, sizeof(float));
  output.insert(output.end(), bytes.begin(), bytes.end());
}

}  // namespace

std::vector<std::uint8_t> encode_png(const ImageRGBA8& image) {
  std::vector<std::uint8_t> scanlines;
  const auto row_bytes = static_cast<std::size_t>(image.width) * 4;
  scanlines.reserve((row_bytes + 1) * image.height);
  for (std::uint32_t row = 0; row < image.height; ++row) {
    scanlines.push_back(0);
    const auto begin = image.pixels.begin() + static_cast<std::ptrdiff_t>(row * row_bytes);
    scanlines.insert(scanlines.end(), begin, begin + static_cast<std::ptrdiff_t>(row_bytes));
  }

  std::vector<std::uint8_t> zlib{0x78, 0x01};
  std::size_t offset = 0;
  while (offset < scanlines.size()) {
    const auto count = std::min<std::size_t>(65535, scanlines.size() - offset);
    const bool final = offset + count == scanlines.size();
    zlib.push_back(final ? 0x01 : 0x00);
    const auto length = static_cast<std::uint16_t>(count);
    zlib.push_back(static_cast<std::uint8_t>(length & 0xffU));
    zlib.push_back(static_cast<std::uint8_t>(length >> 8U));
    const auto inverse = static_cast<std::uint16_t>(~length);
    zlib.push_back(static_cast<std::uint8_t>(inverse & 0xffU));
    zlib.push_back(static_cast<std::uint8_t>(inverse >> 8U));
    zlib.insert(zlib.end(), scanlines.begin() + static_cast<std::ptrdiff_t>(offset),
                scanlines.begin() + static_cast<std::ptrdiff_t>(offset + count));
    offset += count;
  }
  append_u32(zlib, adler32(scanlines));

  std::vector<std::uint8_t> png{137, 80, 78, 71, 13, 10, 26, 10};
  std::vector<std::uint8_t> header;
  append_u32(header, image.width);
  append_u32(header, image.height);
  header.insert(header.end(), {8, 6, 0, 0, 0});
  append_chunk(png, "IHDR", header);
  append_chunk(png, "IDAT", zlib);
  append_chunk(png, "IEND", {});
  return png;
}

std::vector<std::uint8_t> encode_binary_stl(const Mesh3D& mesh) {
  const auto triangle_count = mesh.indices.size() / 3;
  std::vector<std::uint8_t> output(80, 0);
  const std::string title = "Shade/Nodal mesh";
  std::copy(title.begin(), title.end(), output.begin());
  append_u32_le(output, static_cast<std::uint32_t>(triangle_count));
  for (std::size_t triangle = 0; triangle < triangle_count; ++triangle) {
    const auto ia = mesh.indices[triangle * 3] * 3;
    const auto ib = mesh.indices[triangle * 3 + 1] * 3;
    const auto ic = mesh.indices[triangle * 3 + 2] * 3;
    if (ic + 2 >= mesh.positions.size()) break;
    const float ax = mesh.positions[ia], ay = mesh.positions[ia + 1], az = mesh.positions[ia + 2];
    const float bx = mesh.positions[ib], by = mesh.positions[ib + 1], bz = mesh.positions[ib + 2];
    const float cx = mesh.positions[ic], cy = mesh.positions[ic + 1], cz = mesh.positions[ic + 2];
    const float ux = bx - ax, uy = by - ay, uz = bz - az;
    const float vx = cx - ax, vy = cy - ay, vz = cz - az;
    float nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const float length = std::sqrt(nx * nx + ny * ny + nz * nz);
    if (length > 1e-12F) { nx /= length; ny /= length; nz /= length; }
    append_float(output, nx); append_float(output, ny); append_float(output, nz);
    append_float(output, ax); append_float(output, ay); append_float(output, az);
    append_float(output, bx); append_float(output, by); append_float(output, bz);
    append_float(output, cx); append_float(output, cy); append_float(output, cz);
    output.push_back(0); output.push_back(0);
  }
  return output;
}

std::vector<std::uint8_t> encode_zip(const std::vector<ArchiveEntry>& entries) {
  struct CentralRecord {
    const ArchiveEntry* entry;
    std::uint32_t crc;
    std::uint32_t offset;
  };
  std::vector<std::uint8_t> output;
  std::vector<CentralRecord> records;
  records.reserve(entries.size());
  for (const auto& entry : entries) {
    if (entry.first.size() > 65535 || entry.second.size() > 0xffffffffULL)
      continue;
    const auto checksum = crc32(entry.second.data(), entry.second.size());
    records.push_back({&entry, checksum, static_cast<std::uint32_t>(output.size())});
    append_u32_le(output, 0x04034b50U);
    append_u16_le(output, 20); append_u16_le(output, 0); append_u16_le(output, 0);
    append_u16_le(output, 0); append_u16_le(output, 0);
    append_u32_le(output, checksum);
    append_u32_le(output, static_cast<std::uint32_t>(entry.second.size()));
    append_u32_le(output, static_cast<std::uint32_t>(entry.second.size()));
    append_u16_le(output, static_cast<std::uint16_t>(entry.first.size()));
    append_u16_le(output, 0);
    output.insert(output.end(), entry.first.begin(), entry.first.end());
    output.insert(output.end(), entry.second.begin(), entry.second.end());
  }
  const auto central_offset = static_cast<std::uint32_t>(output.size());
  for (const auto& record : records) {
    const auto& [name, bytes] = *record.entry;
    append_u32_le(output, 0x02014b50U);
    append_u16_le(output, 20); append_u16_le(output, 20);
    append_u16_le(output, 0); append_u16_le(output, 0);
    append_u16_le(output, 0); append_u16_le(output, 0);
    append_u32_le(output, record.crc);
    append_u32_le(output, static_cast<std::uint32_t>(bytes.size()));
    append_u32_le(output, static_cast<std::uint32_t>(bytes.size()));
    append_u16_le(output, static_cast<std::uint16_t>(name.size()));
    append_u16_le(output, 0); append_u16_le(output, 0); append_u16_le(output, 0);
    append_u16_le(output, 0); append_u32_le(output, 0);
    append_u32_le(output, record.offset);
    output.insert(output.end(), name.begin(), name.end());
  }
  const auto central_size = static_cast<std::uint32_t>(output.size()) - central_offset;
  append_u32_le(output, 0x06054b50U);
  append_u16_le(output, 0); append_u16_le(output, 0);
  append_u16_le(output, static_cast<std::uint16_t>(records.size()));
  append_u16_le(output, static_cast<std::uint16_t>(records.size()));
  append_u32_le(output, central_size); append_u32_le(output, central_offset);
  append_u16_le(output, 0);
  return output;
}

}  // namespace shade
