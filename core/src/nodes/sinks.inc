NodeResult execute_sink(const NodeExecutionContext& context) {
  if (context.node.type == "svg/SVGOutput") {
    const auto geometry = geometry_input(context);
    if (!geometry) return {{}, {node_error(context.node, "output.geometry.missing", "SVG Output needs geometry")}};
    const double width = numeric_input(context, "width", 900.0);
    const double height = numeric_input(context, "height", 700.0);
    const auto background = bool_input(context, "background", true) ?
        std::optional<ColorRGBA>(color_input(context, "background_color", "#ffffff")) : std::nullopt;
    const auto svg = wrap_svg(width, height, background, *geometry);
    auto artifact = std::make_shared<Artifact>();
    artifact->mime_type = "image/svg+xml";
    artifact->file_name = text_input(context, "file_name", "output") + ".svg";
    artifact->bytes.assign(svg.begin(), svg.end());
    // Surface context is preview metadata only. SVG bytes remain unmodified.
    const auto surface = input<MeshPtr>(context, "surface");
    if (surface && *surface && (*surface)->surface) {
      const auto& s = *(*surface)->surface;
      if (std::abs(width - s.width) <= 1e-6 * s.width &&
          std::abs(height - s.height) <= 1e-6 * s.height)
        artifact->preview_surface = s;
      else
        return {{}, {node_error(context.node, "output.surface.dimensions",
            "SVG output dimensions must match the connected surface domain; connect domain_width and domain_height")}};
    }
    const auto preview = std::const_pointer_cast<const Artifact>(artifact);
    // The geometry-only preview cannot show SVG-level settings such as the
    // background. Preview the actual serialized SVG so it matches exports.
    OutputMap outputs{{"preview", preview}};
    if (context.render.export_artifacts) outputs.emplace("artifact", preview);
    return {std::move(outputs), {}};
  }
  if (context.node.type == "output/GradientPNG" || context.node.type == "gradient/Preview") {
    const auto field = field_input(context, "field");
    if (!field) return {{}, {node_error(context.node, "output.field.missing", "Gradient output needs a field")}};
    const bool preview = context.node.type == "gradient/Preview";
    const auto width = static_cast<std::uint32_t>(
        std::max(1, integer_input(context, "width", preview ? 300 : 900)));
    const auto height = static_cast<std::uint32_t>(
        std::max(1, integer_input(context, "height", preview ? 200 : 700)));
    const double scale = preview
        ? 1.0
        : std::clamp(numeric_input(context, "scale", 1.0), 0.1, 4.0);
    const auto render_width = static_cast<std::uint32_t>(
        std::max(1LL, std::llround(static_cast<double>(width) * scale)));
    const auto render_height = static_cast<std::uint32_t>(
        std::max(1LL, std::llround(static_cast<double>(height) * scale)));
    auto image = std::make_shared<ImageRGBA8>();
    image->width = render_width;
    image->height = render_height;
    image->pixels.resize(static_cast<std::size_t>(render_width) * render_height * 4);
    for (std::uint32_t y = 0; y < render_height && !context.cancelled(); ++y) {
      for (std::uint32_t x = 0; x < render_width; ++x) {
        const double sample_x = static_cast<double>(x) / render_width * width;
        const double sample_y = static_cast<double>(y) / render_height * height;
        const auto value = static_cast<std::uint8_t>(std::lround(clamp01(
            field->sample(sample_x, sample_y, context.render.time_seconds)) * 255.0));
        const auto index = (static_cast<std::size_t>(y) * render_width + x) * 4;
        image->pixels[index] = value; image->pixels[index + 1] = value;
        image->pixels[index + 2] = value; image->pixels[index + 3] = 255;
      }
    }
    return {{{"image", std::const_pointer_cast<const ImageRGBA8>(image)}}, {}};
  }
  if (context.node.type == "3d/Viewer3D") {
    OutputMap outputs;
    for (const std::string key : {"mesh", "surface", "mesh_1", "mesh_2", "mesh_3", "mesh_4"}) {
      const auto source = input<MeshPtr>(context, key);
      if (!source || !*source) continue;
      if (key == "surface" && (*source)->surface) {
        const auto& s = *(*source)->surface;
        const double inset = numeric_input(context, "surface_inset", 0.0);
        if (!std::isfinite(inset) || inset < 0.0 ||
            inset >= std::min(s.radius_start, s.radius_end))
          return {{}, {node_error(context.node, "viewer.inset", "Surface inset must be nonnegative and smaller than both radii")}};
        if (inset > 0.0) {
          auto mesh = std::make_shared<Mesh3D>(**source);
          mesh->surface->radius_start -= inset;
          mesh->surface->radius_end -= inset;
          mesh->normals.clear();
          for (std::size_t i = 0; i + 2 < mesh->positions.size(); i += 3) {
            const double x = mesh->positions[i] - s.translation[0];
            const double y = mesh->positions[i+1] - s.translation[1];
            const double radius = std::hypot(x, y);
            if (radius > inset) {
              mesh->positions[i] = static_cast<float>(s.translation[0] + x * (1.0 - inset/radius));
              mesh->positions[i+1] = static_cast<float>(s.translation[1] + y * (1.0 - inset/radius));
            }
          }
          outputs.emplace(key, std::const_pointer_cast<const Mesh3D>(mesh));
        } else outputs.emplace(key, *source);
      } else outputs.emplace(key, *source);
      // Preview settings are separate scalars; exporters ignore them.
      outputs.emplace(key + "_spin", key == "surface" ? 0.0 :
          std::clamp(numeric_input(context, key + "_spin", 0.0), -360.0, 360.0));
      outputs.emplace(key + "_opacity", std::clamp(numeric_input(context, key + "_opacity", 1.0), 0.0, 1.0));
    }
    return {std::move(outputs), {}};
  }
  return {};
}
