#ifdef SHADE_HAS_MANIFOLD
manifold::MeshGL to_manifold_mesh(const Mesh3D& source) {
  manifold::MeshGL result;
  result.numProp = 3;
  result.vertProperties = source.positions;
  result.triVerts = source.indices;
  return result;
}

std::shared_ptr<const Mesh3D> from_manifold_mesh(
    const manifold::MeshGL& source, const Mesh3D& material_source) {
  auto result = std::make_shared<Mesh3D>();
  result->positions.reserve(source.NumVert() * 3);
  for (std::size_t vertex = 0; vertex < source.NumVert(); ++vertex) {
    const auto offset = vertex * source.numProp;
    result->positions.insert(result->positions.end(),
        {source.vertProperties[offset], source.vertProperties[offset + 1],
         source.vertProperties[offset + 2]});
  }
  result->indices = source.triVerts;
  result->materials = material_source.materials;
  if (!result->materials.empty())
    result->material_ids.assign(result->indices.size() / 3, 0);
  return std::const_pointer_cast<const Mesh3D>(result);
}
#endif

NodeResult execute_mesh(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  if (type == "3d/FrustumSurface" || type == "3d/CylinderSurface") {
    SurfaceDomain s;
    s.radius_start = numeric_input(context, "radius_start", 60.0);
    s.radius_end = type == "3d/CylinderSurface" ? s.radius_start :
        numeric_input(context, "radius_end", 53.0158461);
    s.axial_length = numeric_input(context, "axial_length", 200.0);
    s.width = numeric_input(context, "domain_width", 0.0);
    s.height = numeric_input(context, "domain_height", 0.0);
    s.phase_degrees = numeric_input(context, "phase_degrees", 0.0);
    if (s.width == 0.0) s.width = 2.0 * std::numbers::pi * s.radius_start;
    if (s.height == 0.0) s.height = std::hypot(s.axial_length, s.radius_end - s.radius_start);
    if (!(s.radius_start > 0.0 && s.radius_end > 0.0 && s.width > 0.0 &&
          s.height > 0.0 && s.axial_length > 0.0) ||
        !std::isfinite(s.width + s.height + s.radius_start + s.radius_end + s.axial_length + s.phase_degrees))
      return {{}, {node_error(context.node, "surface.dimensions", "Surface dimensions must be finite and positive")}};
    s.columns = std::clamp(integer_input(context, "columns", 120), 3, 500);
    s.rows = std::clamp(integer_input(context, "rows", 80), 1, 500);
    auto mesh = std::make_shared<Mesh3D>();
    mesh->surface = s;
    mesh->materials.push_back(color_input(context, "color", "#808080"));
    for (int j = 0; j <= s.rows && !context.cancelled(); ++j) {
      for (int i = 0; i < s.columns; ++i) {
        const auto p = s.position(s.width * i / s.columns, s.height * j / s.rows);
        for (double v : p) mesh->positions.push_back(static_cast<float>(v));
      }
    }
    for (int j = 0; j < s.rows && !context.cancelled(); ++j) {
      for (int i = 0; i < s.columns; ++i) {
        const auto a = static_cast<std::uint32_t>(j * s.columns + i);
        const auto b = static_cast<std::uint32_t>(j * s.columns + (i + 1) % s.columns);
        const auto c = a + s.columns, e = b + s.columns;
        mesh->indices.insert(mesh->indices.end(), {a, b, e, a, e, c});
        mesh->material_ids.insert(mesh->material_ids.end(), {0, 0});
      }
    }
    if (context.cancelled()) return {};
    return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)},
             {"domain_width", s.width}, {"domain_height", s.height}}, {}};
  }
  if (type == "3d/SurfaceGrid") {
    const auto mesh = input<MeshPtr>(context, "surface");
    if (!mesh || !*mesh || !(*mesh)->surface)
      return {{}, {node_error(context.node, "surface.input", "Connect a parametric surface mesh")}};
    const auto& s = *(*mesh)->surface;
    const int cols = std::clamp(integer_input(context, "columns", 0), 0, 500);
    const int rows = std::clamp(integer_input(context, "rows", 0), 0, 500);
    const int nx = cols == 0 ? s.columns : cols, ny = rows == 0 ? s.rows : rows;
    const auto mode = text_input(context, "pattern", "grid");
    auto geometry = std::make_shared<Geometry2D>();
    geometry->shape = CanvasShape{s.width, s.height};
    const auto style = basic_style(context);
    const double dx = s.width / nx, dy = s.height / ny;
    if (mode != "vertical")
      for (int j = 0; j <= ny && !context.cancelled(); ++j)
        geometry->add_polyline({{0.0, j * dy}, {s.width, j * dy}}, false, style);
    if (mode != "horizontal")
      for (int i = 0; i < nx && !context.cancelled(); ++i)
        geometry->add_polyline({{i * dx, 0.0}, {i * dx, s.height}}, false, style);
    if (mode == "triangles")
      for (int j = 0; j < ny && !context.cancelled(); ++j)
        for (int i = 0; i < nx; ++i)
          geometry->add_polyline({{i * dx, j * dy}, {(i + 1) * dx, (j + 1) * dy}}, false, style);
    if (context.cancelled()) return {};
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(geometry)}}, {}};
  }
  if (type == "3d/Extrude3D") {
    const auto geometry = geometry_input(context);
    auto mesh = std::make_shared<Mesh3D>();
    if (!geometry) return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)}}, {}};
    const auto field = field_input(context);
    const double minimum = numeric_input(context, "base_height", 2.0);
    const double maximum = numeric_input(context, "max_height", 60.0);
    mesh->materials.push_back(color_input(context, "color", "#808080"));
    for (std::size_t path = 0; path < geometry->path_count() && !context.cancelled(); ++path) {
      auto points = geometry->path_points(path);
      points.erase(std::unique(points.begin(), points.end(), [](const Point& a, const Point& b) {
        return std::hypot(a[0] - b[0], a[1] - b[1]) <= kEpsilon;
      }), points.end());
      if (points.size() > 1 &&
          std::hypot(points.front()[0] - points.back()[0],
                     points.front()[1] - points.back()[1]) <= kEpsilon)
        points.pop_back();
      if (points.size() < 3) continue;
      const double signed_area = polygon_area(points);
      if (std::abs(signed_area) <= kEpsilon) continue;
      if (signed_area < 0.0) std::reverse(points.begin(), points.end());
      const auto center = centroid(points);
      const float height = static_cast<float>(minimum + (maximum - minimum) *
          (field ? clamp01(field->sample(center[0], center[1])) : 0.5));
      const auto base = static_cast<std::uint32_t>(mesh->positions.size() / 3);
      for (const auto& point : points) {
        mesh->positions.insert(mesh->positions.end(), {static_cast<float>(point[0]), static_cast<float>(point[1]), 0.0F});
      }
      for (const auto& point : points) {
        mesh->positions.insert(mesh->positions.end(), {static_cast<float>(point[0]), static_cast<float>(point[1]), height});
      }
      const auto append_triangle = [&](std::uint32_t a, std::uint32_t b,
                                       std::uint32_t c) {
        mesh->indices.insert(mesh->indices.end(), {a, b, c});
        mesh->material_ids.push_back(0);
      };
#ifdef SHADE_HAS_EARCUT
      const auto cap_indices = mapbox::earcut<std::uint32_t>(
          std::vector<std::vector<Point>>{points});
      for (std::size_t i = 0; i + 2 < cap_indices.size(); i += 3) {
        const auto a = cap_indices[i], b = cap_indices[i + 1], c = cap_indices[i + 2];
        const auto top = static_cast<std::uint32_t>(points.size());
        append_triangle(base + a, base + c, base + b);
        append_triangle(base + top + a, base + top + b, base + top + c);
      }
#else
      for (std::uint32_t i = 1; i + 1 < points.size(); ++i) {
        append_triangle(base, base + i + 1, base + i);
        append_triangle(base + static_cast<std::uint32_t>(points.size()),
                        base + static_cast<std::uint32_t>(points.size()) + i,
                        base + static_cast<std::uint32_t>(points.size()) + i + 1);
      }
#endif
      for (std::uint32_t i = 0; i < points.size(); ++i) {
        const auto next = (i + 1) % static_cast<std::uint32_t>(points.size());
        append_triangle(base + i, base + next,
                        base + static_cast<std::uint32_t>(points.size()) + next);
        append_triangle(base + i,
                        base + static_cast<std::uint32_t>(points.size()) + next,
                        base + static_cast<std::uint32_t>(points.size()) + i);
      }
    }
    return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)}}, {}};
  }
  if (type == "3d/Translate3D") {
    const auto source = input<MeshPtr>(context, "mesh");
    if (!source || !*source) return {{{"mesh", MeshPtr{}}}, {}};
    auto mesh = std::make_shared<Mesh3D>(**source);
    const float x = static_cast<float>(numeric_input(context, "x", 0.0));
    const float y = static_cast<float>(numeric_input(context, "y", 0.0));
    const float z = static_cast<float>(numeric_input(context, "z", 0.0));
    if (mesh->surface) {
      mesh->surface->translation[0] += x;
      mesh->surface->translation[1] += y;
      mesh->surface->translation[2] += z;
    }
    for (std::size_t i = 0; i + 2 < mesh->positions.size(); i += 3) {
      mesh->positions[i] += x; mesh->positions[i + 1] += y; mesh->positions[i + 2] += z;
    }
    return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)}}, {}};
  }
  if (type == "3d/Boolean3D") {
    const auto a = input<MeshPtr>(context, "a");
    const auto b = input<MeshPtr>(context, "b");
    if (!a || !*a || !b || !*b)
      return {{}, {node_error(context.node, "mesh.input.missing",
                             "Boolean 3D needs two meshes")}};
#ifdef SHADE_HAS_MANIFOLD
    manifold::Manifold left(to_manifold_mesh(**a));
    manifold::Manifold right(to_manifold_mesh(**b));
    if (left.Status() != manifold::Manifold::Error::NoError ||
        right.Status() != manifold::Manifold::Error::NoError) {
      return {{}, {node_error(context.node, "mesh.not_manifold",
                             "Boolean input is not a closed manifold mesh")}};
    }
    const auto operation = text_input(context, "operation", "difference");
    auto output = (operation == "difference" || operation == "subtract") ? left - right
        : (operation == "intersection" || operation == "intersect") ? left ^ right
        : left + right;
    const auto status = output.Status();
    if (status != manifold::Manifold::Error::NoError) {
      return {{}, {node_error(context.node, "mesh.boolean.failed",
                             "Manifold CSG failed with status " +
                                 std::to_string(static_cast<int>(status)))}};
    }
    return {{{"mesh", from_manifold_mesh(output.GetMeshGL(), **a)}}, {}};
#else
    return {{}, {node_error(context.node, "mesh.boolean.backend",
                            "Boolean operation requires the Manifold backend")}};
#endif
  }
  if (type == "3d/Combine3D") {
    auto mesh = std::make_shared<Mesh3D>();
    const std::vector<std::string> keys{"mesh_1", "mesh_2", "mesh_3", "mesh_4"};
    for (const auto& key : keys) {
      const auto value = input<MeshPtr>(context, key);
      if (!value || !*value) continue;
      const auto vertex_base = static_cast<std::uint32_t>(mesh->positions.size() / 3);
      const auto material_base = static_cast<std::uint32_t>(mesh->materials.size());
      mesh->positions.insert(mesh->positions.end(), (*value)->positions.begin(), (*value)->positions.end());
      mesh->normals.insert(mesh->normals.end(), (*value)->normals.begin(), (*value)->normals.end());
      for (const auto index : (*value)->indices) mesh->indices.push_back(vertex_base + index);
      for (const auto material : (*value)->material_ids)
        mesh->material_ids.push_back(material_base + material);
      mesh->materials.insert(mesh->materials.end(), (*value)->materials.begin(), (*value)->materials.end());
    }
    return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)}}, {}};
  }
  return {};
}
