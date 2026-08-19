#pragma once

#include <array>
#include <cstddef>
#include <memory>
#include <vector>

namespace shade {

class DynamicDelaunay {
 public:
  explicit DynamicDelaunay(const std::vector<std::array<double, 2>>& sites);
  ~DynamicDelaunay();
  DynamicDelaunay(DynamicDelaunay&&) noexcept;
  DynamicDelaunay& operator=(DynamicDelaunay&&) noexcept;
  DynamicDelaunay(const DynamicDelaunay&) = delete;
  DynamicDelaunay& operator=(const DynamicDelaunay&) = delete;

  void remove(const std::vector<std::size_t>& current_indices);
  [[nodiscard]] std::vector<std::vector<std::size_t>> neighbors() const;

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

}  // namespace shade
