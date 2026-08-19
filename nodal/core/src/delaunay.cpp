#include "shade/delaunay.hpp"

#include <CGAL/Delaunay_triangulation_2.h>
#include <CGAL/Exact_predicates_inexact_constructions_kernel.h>
#include <CGAL/Triangulation_data_structure_2.h>
#include <CGAL/Triangulation_face_base_2.h>
#include <CGAL/Triangulation_vertex_base_with_info_2.h>

#include <algorithm>
#include <numeric>
#include <utility>

namespace shade {
namespace {

using Kernel = CGAL::Exact_predicates_inexact_constructions_kernel;
using VertexBase =
    CGAL::Triangulation_vertex_base_with_info_2<std::size_t, Kernel>;
using FaceBase = CGAL::Triangulation_face_base_2<Kernel>;
using Structure = CGAL::Triangulation_data_structure_2<VertexBase, FaceBase>;
using Triangulation = CGAL::Delaunay_triangulation_2<Kernel, Structure>;

}  // namespace

struct DynamicDelaunay::Impl {
  explicit Impl(const std::vector<std::array<double, 2>>& sites)
      : active_sites(sites.size()), handles(sites.size()),
        positions(sites.size()) {
    std::iota(active_sites.begin(), active_sites.end(), 0);
    std::iota(positions.begin(), positions.end(), 0);
    std::vector<std::pair<Kernel::Point_2, std::size_t>> indexed_sites;
    indexed_sites.reserve(sites.size());
    for (std::size_t index = 0; index < sites.size(); ++index)
      indexed_sites.emplace_back(
          Kernel::Point_2{sites[index][0], sites[index][1]}, index);
    triangulation.insert(indexed_sites.begin(), indexed_sites.end());
    for (auto vertex = triangulation.finite_vertices_begin();
         vertex != triangulation.finite_vertices_end(); ++vertex)
      handles[vertex->info()] = vertex;
  }

  Triangulation triangulation;
  std::vector<std::size_t> active_sites;
  std::vector<Triangulation::Vertex_handle> handles;
  std::vector<std::size_t> positions;
};

DynamicDelaunay::DynamicDelaunay(
    const std::vector<std::array<double, 2>>& sites)
    : impl_(std::make_unique<Impl>(sites)) {}
DynamicDelaunay::~DynamicDelaunay() = default;
DynamicDelaunay::DynamicDelaunay(DynamicDelaunay&&) noexcept = default;
DynamicDelaunay& DynamicDelaunay::operator=(
    DynamicDelaunay&&) noexcept = default;

void DynamicDelaunay::remove(const std::vector<std::size_t>& current_indices) {
  std::vector<bool> removed(impl_->active_sites.size(), false);
  for (const auto index : current_indices) removed[index] = true;
  for (const auto index : current_indices)
    impl_->triangulation.remove(impl_->handles[impl_->active_sites[index]]);
  std::vector<std::size_t> retained;
  retained.reserve(impl_->active_sites.size() - current_indices.size());
  std::fill(impl_->positions.begin(), impl_->positions.end(),
            impl_->positions.size());
  for (std::size_t index = 0; index < impl_->active_sites.size(); ++index) {
    if (removed[index]) continue;
    impl_->positions[impl_->active_sites[index]] = retained.size();
    retained.push_back(impl_->active_sites[index]);
  }
  impl_->active_sites = std::move(retained);
}

std::vector<std::vector<std::size_t>> DynamicDelaunay::neighbors() const {
  std::vector<std::vector<std::size_t>> result(impl_->active_sites.size());
  if (result.size() == 2) {
    result[0].push_back(1);
    result[1].push_back(0);
    return result;
  }
  for (auto edge = impl_->triangulation.finite_edges_begin();
       edge != impl_->triangulation.finite_edges_end(); ++edge) {
    const auto face = edge->first;
    const auto opposite = edge->second;
    const auto stable_a = face->vertex(Triangulation::cw(opposite))->info();
    const auto stable_b = face->vertex(Triangulation::ccw(opposite))->info();
    const auto a = impl_->positions[stable_a];
    const auto b = impl_->positions[stable_b];
    result[a].push_back(b);
    result[b].push_back(a);
  }
  for (auto& adjacent : result) {
    std::sort(adjacent.begin(), adjacent.end());
    adjacent.erase(std::unique(adjacent.begin(), adjacent.end()), adjacent.end());
  }
  return result;
}

}  // namespace shade
