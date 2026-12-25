// Restricted centerline manufacturing export. Keep paths unwrapped; do not
// convert chart stroke widths into bead widths or derive paths from a mesh.
NodeResult execute_rotary_output(const NodeExecutionContext& context) {
  const auto geometry = geometry_input(context);
  const auto surface = input<MeshPtr>(context, "surface");
  const auto fail = [&](const std::string& message) {
    return NodeResult{{}, {node_error(context.node, "rotary.toolpath", message)}};
  };
  if (!geometry || !surface || !*surface || !(*surface)->surface)
    return fail("Connect unwrapped stroke geometry and a cylinder/frustum surface");
  const auto& s = *(*surface)->surface;
  const double start = numeric_input(context, "s_start", 15);
  const int layers = integer_input(context, "layers", 2);
  const double height = numeric_input(context, "layer_height", .2);
  const double width = numeric_input(context, "bead_width", .44);
  const double speed = numeric_input(context, "print_speed", 20);
  const bool legacy_pattern = context.node.parameters.contains("layer_pattern") &&
      !context.node.parameters.contains("first_layer") &&
      !context.node.parameters.contains("other_layers");
  const auto layer_pattern = text_input(context, "layer_pattern", "all");
  const auto first_layer = text_input(context, "first_layer", "both");
  const auto other_layers = text_input(context, "other_layers", "both");
  const double anchor_ring_width = numeric_input(context, "anchor_ring_width", legacy_pattern ? 0 : 5);
  if (!std::isfinite(start + height + width + speed + anchor_ring_width +
                     s.width + s.height +
                     s.axial_length + s.radius_start + s.radius_end + s.phase_degrees) ||
      start < 0 || start + s.axial_length > 230.000001 || s.axial_length <= 0 ||
      s.width <= 0 || s.height <= 0 || s.radius_start <= 0 || s.radius_end <= 0 ||
      layers < 1 || layers > 32 || height < .05 || height > 1 ||
      anchor_ring_width < 0 || anchor_ring_width > 30 ||
      anchor_ring_width * 2 > s.axial_length ||
      (legacy_pattern && layer_pattern != "all" && layer_pattern != "alternate_theta_axial" &&
       layer_pattern != "alternate_theta_full") ||
      (first_layer != "both" && first_layer != "theta_rings" && first_layer != "axial_lines") ||
      (other_layers != "alternate" && other_layers != "both") ||
      width < height || width > 3 || speed < .1 || speed > 100)
    return fail("Invalid surface extent, layer count, physical width, height or speed");
  if (geometry->shape && (std::abs(geometry->shape->width - s.width) > 1e-6 * s.width ||
                          std::abs(geometry->shape->height - s.height) > 1e-6 * s.height))
    return fail("Stroke chart dimensions do not match surface");
  Json paths = Json::array();
  const bool join_connected = bool_input(context, "join_connected_paths", false);
  std::optional<Point> previous_raw_end;
  std::size_t point_count = 0;
  const auto same = [](const Point& a, const Point& b) {
    return std::hypot(a[0]-b[0], a[1]-b[1]) <= 1e-8;
  };
  for (std::size_t i = 0; i < geometry->path_count() && !context.cancelled(); ++i) {
    const auto& style = geometry->path_style(i);
    if (style.has_fill) return fail("Rotary export accepts stroke-only paths");
    if (!style.has_stroke || style.stroke.a == 0 || style.stroke_width <= 0) continue;
    // The initial toolpath contract is polylines only. Reject ambiguous
    // subpaths/curves rather than silently adding false extrusion segments.
    const auto begin = geometry->path_command_offsets[i], end = geometry->path_command_offsets[i+1];
    for (auto j = begin; j < end; ++j) {
      const auto cmd = geometry->commands[j];
      if ((j == begin && cmd != PathCommand::MoveTo) ||
          (j != begin && cmd != PathCommand::LineTo && !(j+1 == end && cmd == PathCommand::Close)))
        return fail("Use single-subpath polylines (e.g. the output of Line Crackle)");
    }
    auto pts = geometry->path_points(i);
    if (geometry->path_closed(i) && pts.size() > 1 && !same(pts.front(), pts.back()))
      pts.push_back(pts.front());
    for (const auto& p : pts)
      if (!std::isfinite(p[0]) || !std::isfinite(p[1]) ||
          std::abs(p[0]/s.width) > 1000 || std::abs(p[1]/s.height) > 1000)
        return fail("Nonfinite or excessively large chart coordinate");
    std::vector<Point> run;
    const auto flush = [&] {
      if (run.size() >= 2) {
        Json path = Json::array();
        for (const auto& p : run)
          path.push_back({start + std::clamp(p[1]/s.height, 0.0, 1.0)*s.axial_length,
                          360.0*p[0]/s.width + s.phase_degrees});
        point_count += run.size();
        // Surface Wrap splits at chart boundaries. Rejoin consecutive pieces
        // only when they meet at opposite seam edges at the same axial station.
        // Keep the angle unwrapped so a spiral remains one extrusion path.
        const auto on_edge = [&](double x, double edge) {
          return std::abs(x - edge) <= 1e-8 * std::max(1.0, s.width);
        };
        const bool connected = join_connected && previous_raw_end && !paths.empty() &&
            std::abs((*previous_raw_end)[1] - run.front()[1]) <= 1e-8 &&
            (same(*previous_raw_end, run.front()) ||
             (on_edge((*previous_raw_end)[0], s.width) && on_edge(run.front()[0], 0.0)) ||
             (on_edge((*previous_raw_end)[0], 0.0) && on_edge(run.front()[0], s.width)));
        if (connected) {
          auto& tail = paths.back();
          const double shift = tail.back()[1].get<double>() - path.front()[1].get<double>();
          for (std::size_t k = 1; k < path.size(); ++k) {
            path[k][1] = path[k][1].get<double>() + shift;
            tail.push_back(std::move(path[k]));
          }
        } else {
          paths.push_back(std::move(path));
        }
        previous_raw_end = run.back();
      }
      run.clear();
    };
    // Clip only axial extent. In particular a full revolution 0 -> 360
    // and a seam crossing 359 -> 361 retain their exact winding.
    for (std::size_t j = 1; j < pts.size() && !context.cancelled(); ++j) {
      const auto a = pts[j-1], b = pts[j];
      const double dx = b[0]-a[0], dy = b[1]-a[1];
      double lo = 0, hi = 1;
      if (std::abs(dy) <= 1e-12) {
        if (a[1] < 0 || a[1] > s.height) { flush(); continue; }
      } else {
        const double t0 = -a[1]/dy, t1 = (s.height-a[1])/dy;
        lo = std::max(lo, std::min(t0,t1)); hi = std::min(hi, std::max(t0,t1));
      }
      if (hi <= lo) { flush(); continue; }
      const Point p{a[0]+lo*dx, a[1]+lo*dy}, q{a[0]+hi*dx, a[1]+hi*dy};
      if (same(p,q)) continue;
      if (lo > 0 || (!run.empty() && !same(run.back(),p))) flush();
      if (run.empty()) run.push_back(p);
      run.push_back(q);
      if (hi < 1) flush();
      if (point_count + run.size() > 500000) return fail("Toolpath exceeds 500000 points");
    }
    flush();
  }
  if (context.cancelled()) return {};
  if (paths.empty()) return fail("No printable stroke paths inside the axial chart");
  for (const auto& path : paths)
    for (const auto& point : path)
      if (std::abs(point[1].get<double>()) > 360360.0)
        return fail("Unwrapped rotary path exceeds the supported 1001-turn angle range");
  Json job{{"schema", "cylpath-v1"},
           {"surface", {{"s_start_mm", start}, {"s_end_mm", start+s.axial_length},
                        {"radius_start_mm", s.radius_start}, {"radius_end_mm", s.radius_end}}},
           {"print", {{"layers", layers}, {"layer_height_mm", height},
                      {"bead_width_mm", width}, {"print_speed_mm_s", speed},
                      {"anchor_ring_width_mm", anchor_ring_width}}},
           {"paths", std::move(paths)}};
  if (legacy_pattern) {
    job["print"]["layer_pattern"] = layer_pattern;
  } else {
    job["print"]["first_layer"] = first_layer;
    job["print"]["other_layers"] = other_layers;
  }
  auto artifact = std::make_shared<Artifact>();
  artifact->mime_type = "application/vnd.cylpath+json";
  artifact->file_name = text_input(context, "file_name", "grid") + ".cylpath.json";
  const auto serialized = job.dump();
  artifact->bytes.assign(serialized.begin(), serialized.end());
  return {{{"artifact", std::const_pointer_cast<const Artifact>(artifact)}}, {}};
}
