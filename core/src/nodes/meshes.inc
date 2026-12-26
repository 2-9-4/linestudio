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
    s.axial_length = numeric_input(context, "axial_length", 200.0);
    if (type == "3d/CylinderSurface") {
      s.radius_start = s.radius_end = numeric_input(context, "radius_start", 60.0);
    } else {
      s.radius_start = numeric_input(context, "base_radius",
          numeric_input(context, "radius_start", 60.0));
      // Direct callers may still supply the legacy radius pair.
      if (!context.node.parameters.contains("taper_degrees") &&
          !context.node.parameters.contains("base_radius") &&
          (context.node.parameters.contains("radius_start") ||
           context.node.parameters.contains("radius_end"))) {
        s.radius_end = numeric_input(context, "radius_end", 53.0158461);
      } else {
        const double taper = numeric_input(context, "taper_degrees", 2.0);
        if (!std::isfinite(taper) || std::abs(taper) >= 90.0)
          return {{}, {node_error(context.node, "surface.taper", "Taper must be between -90 and 90 degrees")}};
        s.radius_end = s.radius_start - s.axial_length *
            std::tan(taper * std::numbers::pi / 180.0);
      }
    }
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
    s.grid_pattern = text_input(context, "grid_pattern", "grid");
    if (s.grid_pattern != "grid" && s.grid_pattern != "triangles" &&
        s.grid_pattern != "staggered_triangles")
      return {{}, {node_error(context.node, "surface.pattern", "Unknown surface grid pattern")}};
    const bool staggered = s.grid_pattern == "staggered_triangles";
    auto mesh = std::make_shared<Mesh3D>();
    mesh->surface = s;
    mesh->materials.push_back(color_input(context, "color", "#808080"));
    for (int j = 0; j <= s.rows && !context.cancelled(); ++j) {
      for (int i = 0; i < s.columns; ++i) {
        const double shift = staggered && j % 2 ? 0.5 : 0.0;
        const auto p = s.position(s.width * (i + shift) / s.columns, s.height * j / s.rows);
        for (double v : p) mesh->positions.push_back(static_cast<float>(v));
      }
    }
    for (int j = 0; j < s.rows && !context.cancelled(); ++j) {
      for (int i = 0; i < s.columns; ++i) {
        const auto a = static_cast<std::uint32_t>(j * s.columns + i);
        const auto b = static_cast<std::uint32_t>(j * s.columns + (i + 1) % s.columns);
        const auto c = a + s.columns, e = b + s.columns;
        if (staggered && j % 2 == 0)
          mesh->indices.insert(mesh->indices.end(), {a, b, c, b, e, c});
        else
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
    auto mode = text_input(context, "pattern", "surface");
    if (mode == "surface") mode = s.grid_pattern;
    auto geometry = std::make_shared<Geometry2D>();
    geometry->shape = CanvasShape{s.width, s.height};
    const auto style = basic_style(context);
    const double dx = s.width / nx, dy = s.height / ny;
    if (mode != "vertical") {
      const auto theta_path = text_input(context, "theta_path", "rings");
      if (theta_path == "spiral") {
        // One unwrapped turn per axial row interval. Surface Wrap can split
        // the chart at its seam, and Rotary Toolpath can join those pieces.
        geometry->add_polyline({{0.0, 0.0}, {ny * s.width, s.height}}, false, style);
      } else if (theta_path == "rings") {
        for (int j = 0; j <= ny && !context.cancelled(); ++j)
          geometry->add_polyline({{0.0, j * dy}, {s.width, j * dy}}, false, style);
      } else {
        return {{}, {node_error(context.node, "surface.theta_path", "Unknown theta path")}};
      }
    }
    if (mode != "horizontal" && mode != "staggered_triangles")
      for (int i = 0; i < nx && !context.cancelled(); ++i)
        geometry->add_polyline({{i * dx, 0.0}, {i * dx, s.height}}, false, style);
    if (mode == "staggered_triangles") {
      // Adjacent rings are shifted by half a cell; every lower vertex
      // connects to both nearest upper vertices. Leave seam-crossing
      // edges unwrapped for deformation, then Surface Wrap X splits them.
      for (int j = 0; j < ny && !context.cancelled(); ++j) {
        const double shift = j % 2 ? 0.5 : 0.0;
        for (int i = 0; i < nx; ++i) {
          const double x = (i + shift) * dx;
          const double y = j * dy;
          geometry->add_polyline({{x, y}, {x - 0.5 * dx, y + dy}}, false, style);
          geometry->add_polyline({{x, y}, {x + 0.5 * dx, y + dy}}, false, style);
        }
      }
    }
    if (mode == "triangles")
      for (int j = 0; j < ny && !context.cancelled(); ++j)
        for (int i = 0; i < nx; ++i)
          geometry->add_polyline({{i * dx, j * dy}, {(i + 1) * dx, (j + 1) * dy}}, false, style);
    if (context.cancelled()) return {};
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(geometry)}}, {}};
  }
  if (type == "3d/SurfaceStrokeMesh") {
    const auto surface = input<MeshPtr>(context, "surface");
    const auto source = geometry_input(context);
    if (!surface || !*surface || !(*surface)->surface || !source)
      return {{}, {node_error(context.node, "surface.input", "Connect a parametric surface and stroke geometry")}};
    auto s = *(*surface)->surface;
    const double radial = numeric_input(context, "radial_offset", 0.5);
    const double axial = numeric_input(context, "axial_offset", 0.0);
    const double surface_axial = numeric_input(context, "surface_axial_offset", 0.0);
    // Translate the chart along the extended cone, preserving its taper.
    const double radial_shift = radial + (s.radius_end - s.radius_start) * surface_axial / s.axial_length;
    const double rotation = numeric_input(context, "rotation_degrees", 0.0);
    const double width_scale = numeric_input(context, "width_scale", 1.0);
    const double max_step = numeric_input(context, "max_segment_length", 2.0);
    const bool override_color = bool_input(context, "override_color", false);
    const auto color = color_input(context, "color", "#202020");
    const bool physical = text_input(context, "width_mode", "chart") == "physical";
    if (!(s.radius_start + radial_shift > 0.0 && s.radius_end + radial_shift > 0.0 &&
          max_step >= 0.05 && width_scale >= 0.0) ||
        !std::isfinite(radial_shift + axial + surface_axial + rotation + width_scale + max_step))
      return {{}, {node_error(context.node, "surface.mesh.parameters", "Invalid surface stroke mesh parameters")}};
    s.radius_start += radial_shift;
    s.radius_end += radial_shift;
    s.translation[2] += axial + surface_axial;
    s.phase_degrees += rotation;
    const double sy = std::hypot(s.axial_length, s.radius_end - s.radius_start) / s.height;
    const double max_sx = 2.0 * std::numbers::pi * std::max(s.radius_start, s.radius_end) / s.width;
    auto mesh = std::make_shared<Mesh3D>();
    mesh->spin_origin = s.translation;
    constexpr std::size_t vertex_limit = 1000000;
    const auto error_limit = [&]() {
      return NodeResult{{}, {node_error(context.node, "surface.mesh.limit",
          "Stroke preview exceeds one million vertices; increase max segment length or reduce grid density")}};
    };
    const auto normalize = [](Point p) -> Point {
      const double l = std::hypot(p[0], p[1]);
      return l > kEpsilon ? Point{p[0] / l, p[1] / l} : Point{0.0, 0.0};
    };
    const auto tangent = [&](const Point& a, const Point& b) -> Point {
      return normalize({b[0] - a[0], b[1] - a[1]});
    };
    for (std::size_t path = 0; path < source->path_count() && !context.cancelled(); ++path) {
      const auto& style = source->path_style(path);
      if (style.has_fill)
        return {{}, {node_error(context.node, "surface.mesh.fill", "Surface Stroke Mesh accepts stroke paths, not fills")}};
      if (!style.has_stroke || style.stroke_width <= 0.0 || width_scale == 0.0 || style.stroke.a == 0) continue;
      if (!std::isfinite(style.stroke_width * width_scale))
        return {{}, {node_error(context.node, "surface.mesh.width", "Nonfinite stroke width")}};
      auto points = source->path_points(path, 16);
      for (const auto& p : points)
        if (!std::isfinite(p[0]) || !std::isfinite(p[1]))
          return {{}, {node_error(context.node, "surface.mesh.coordinate", "Nonfinite stroke coordinate")}};
      points.erase(std::unique(points.begin(), points.end(), [](const Point& a, const Point& b) {
        return std::hypot(a[0] - b[0], a[1] - b[1]) <= kEpsilon;
      }), points.end());
      if (points.size() < 2) continue;
      const bool closed = source->path_closed(path);
      if (closed && std::hypot(points.front()[0] - points.back()[0],
                               points.front()[1] - points.back()[1]) > kEpsilon)
        points.push_back(points.front());
      std::vector<Point> samples{points.front()};
      for (std::size_t i = 1; i < points.size() && !context.cancelled(); ++i) {
        const auto& a = points[i-1];
        const auto& b = points[i];
        const double dx = b[0] - a[0], dy = b[1] - a[1];
        // Subdivide in physical space and angle, including full circumference rings.
        const double count = std::ceil(std::max(
            std::hypot(dx * max_sx, dy * sy) / max_step,
            std::abs(dx) / s.width * 72.0));
        if (!std::isfinite(count) || count > vertex_limit ||
            mesh->positions.size() / 3 + 2 * (samples.size() + count) > vertex_limit)
          return error_limit();
        const int steps = std::max(1, static_cast<int>(count));
        for (int k = 1; k <= steps; ++k) {
          if (context.cancelled()) return {};
          const double t = static_cast<double>(k) / steps;
          samples.push_back(k == steps ? b : Point{a[0] + dx * t, a[1] + dy * t});
        }
      }
      if (context.cancelled()) return {};
      if (mesh->positions.size() / 3 + 2 * samples.size() > vertex_limit) return error_limit();
      const auto ink = override_color ? color : style.stroke;
      auto it = std::find(mesh->materials.begin(), mesh->materials.end(), ink);
      const auto material = static_cast<std::uint32_t>(std::distance(mesh->materials.begin(), it));
      if (it == mesh->materials.end()) mesh->materials.push_back(ink);
      const auto first = static_cast<std::uint32_t>(mesh->positions.size() / 3);
      for (std::size_t i = 0; i < samples.size() && !context.cancelled(); ++i) {
        const auto& p = samples[i];
        const auto incoming = i > 0 ? tangent(samples[i-1], p) :
            (closed ? tangent(samples[samples.size()-2], p) : tangent(p, samples[1]));
        const auto outgoing = i+1 < samples.size() ? tangent(p, samples[i+1]) :
            (closed ? tangent(p, samples[1]) : incoming);
        const Point n0{-incoming[1], incoming[0]}, n1{-outgoing[1], outgoing[0]};
        auto normal = normalize({n0[0] + n1[0], n0[1] + n1[1]});
        if (std::hypot(normal[0], normal[1]) <= kEpsilon) normal = n1;
        const double miter = 1.0 / std::max(0.25, std::abs(normal[0] * n1[0] + normal[1] * n1[1]));
        double half = style.stroke_width * width_scale * 0.5;
        if (physical) {
          const double sx = 2.0 * std::numbers::pi * s.radius(p[1]) / s.width;
          const auto direction = normalize({normal[1], -normal[0]});
          half *= std::hypot(sx * direction[0], sy * direction[1]) / (sx * sy);
        }
        for (double sign : {-1.0, 1.0}) {
          const auto vertex = s.position(p[0] + sign * half * miter * normal[0],
                                         p[1] + sign * half * miter * normal[1]);
          for (double v : vertex) mesh->positions.push_back(static_cast<float>(v));
        }
        if (i > 0) {
          const auto a = first + static_cast<std::uint32_t>(2 * (i-1));
          const auto b = a + 1, c = a + 2, d = a + 3;
          mesh->indices.insert(mesh->indices.end(), {a, c, d, a, d, b});
          mesh->material_ids.insert(mesh->material_ids.end(), {material, material});
        }
      }
    }
    if (context.cancelled()) return {};
    return {{{"mesh", std::const_pointer_cast<const Mesh3D>(mesh)}}, {}};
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
    if (mesh->spin_origin) {
      (*mesh->spin_origin)[0] += x;
      (*mesh->spin_origin)[1] += y;
      (*mesh->spin_origin)[2] += z;
    }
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
