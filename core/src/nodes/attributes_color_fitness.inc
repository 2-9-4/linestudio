std::vector<ColorRGBA> legacy_palette_colors(std::size_t count) {
  static const std::array base_palette{
      ColorRGBA::parse("#4e79a7"), ColorRGBA::parse("#f28e2b"),
      ColorRGBA::parse("#e15759"), ColorRGBA::parse("#76b7b2"),
      ColorRGBA::parse("#59a14f"), ColorRGBA::parse("#edc948"),
      ColorRGBA::parse("#b07aa1"), ColorRGBA::parse("#ff9da7"),
      ColorRGBA::parse("#9c755f"), ColorRGBA::parse("#bab0ac"),
      ColorRGBA::parse("#1f77b4"), ColorRGBA::parse("#2ca02c")};
  if (count <= 1) return {ColorRGBA::parse("#000000")};

  std::vector<ColorRGBA> colors;
  colors.reserve(count);
  const auto base_count = std::min(count, base_palette.size());
  colors.insert(colors.end(), base_palette.begin(),
                base_palette.begin() + static_cast<std::ptrdiff_t>(base_count));
  for (std::size_t index = base_palette.size(); index < count; ++index) {
    const double hue = std::fmod(static_cast<double>(index) * 0.61803398875, 1.0) * 6.0;
    constexpr double saturation = 0.7;
    constexpr double value = 0.9;
    const double chroma = value * saturation;
    const double x = chroma * (1.0 - std::abs(std::fmod(hue, 2.0) - 1.0));
    double red = 0.0, green = 0.0, blue = 0.0;
    if (hue < 1.0) { red = chroma; green = x; }
    else if (hue < 2.0) { red = x; green = chroma; }
    else if (hue < 3.0) { green = chroma; blue = x; }
    else if (hue < 4.0) { green = x; blue = chroma; }
    else if (hue < 5.0) { red = x; blue = chroma; }
    else { red = chroma; blue = x; }
    const double minimum = value - chroma;
    colors.push_back({
        static_cast<std::uint8_t>(std::lround((red + minimum) * 255.0)),
        static_cast<std::uint8_t>(std::lround((green + minimum) * 255.0)),
        static_cast<std::uint8_t>(std::lround((blue + minimum) * 255.0)), 255});
  }
  return colors;
}

double legacy_mulberry32(std::uint32_t& state) {
  state += 0x6D2B79F5U;
  std::uint32_t value = (state ^ (state >> 15U)) * (1U | state);
  value = (value + ((value ^ (value >> 7U)) * (61U | value))) ^ value;
  return static_cast<double>(value ^ (value >> 14U)) / 4294967296.0;
}

NodeResult execute_color_attribute(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  if (type.starts_with("attribute/")) {
    const auto geometry = geometry_input(context);
    auto result = std::make_shared<AttributeArray>();
    if (geometry) {
      result->values.reserve(geometry->path_count());
      for (std::size_t path = 0; path < geometry->path_count(); ++path) {
        const auto points = geometry->path_points(path);
        if (type == "attribute/Area") result->values.push_back(std::abs(polygon_area(points)));
        else if (type == "attribute/Perimeter") result->values.push_back(polygon_perimeter(points, geometry->path_closed(path)));
        else result->values.push_back(static_cast<double>(points.size()));
      }
    }
    return {{{"attribute", std::const_pointer_cast<const AttributeArray>(result)}}, {}};
  }
  if (type == "color/BucketColors") {
    const auto histogram = input<HistogramPtr>(context, "histogram");
    if (!histogram || !*histogram || !(*histogram)->geometry)
      return {{{"geometry", GeometryPtr{}}}, {}};
    const auto color_count = static_cast<std::size_t>(std::clamp(integer_input(context, "colors", 5), 1, 30));
    const auto palette = legacy_palette_colors(color_count);
    auto result = std::make_shared<Geometry2D>();
    const auto path_count = std::min((*histogram)->geometry->path_count(),
                                     (*histogram)->buckets.size());
    const auto bucket_count = static_cast<std::size_t>(
        std::max(1, (*histogram)->bucket_count));
    for (std::size_t path = 0; path < path_count; ++path) {
      auto style = (*histogram)->geometry->path_style(path);
      const auto bucket = static_cast<std::size_t>(
          std::max(0, (*histogram)->buckets[path]));
      const auto color_index = std::min(color_count - 1,
                                        bucket * color_count / bucket_count);
      style.has_stroke = true;
      style.stroke = palette[color_index];
      result->add_polyline((*histogram)->geometry->path_points(path),
                           (*histogram)->geometry->path_closed(path), style);
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  const auto geometry = geometry_input(context);
  if (!geometry) return {{{"geometry", GeometryPtr{}}}, {}};
  if (type == "color/ColorAssign") {
    const auto color = color_input(context, "color", "#000000");
    return {{{"geometry", restyle_geometry(*geometry, [&](PathStyle style, std::size_t, const std::vector<Point>&) {
      style.has_stroke = true; style.stroke = color; return style;
    })}}, {}};
  }
  if (type == "color/CellColors") {
    const auto count = static_cast<std::size_t>(std::clamp(integer_input(context, "colors", 5), 1, 30));
    auto random_state = static_cast<std::uint32_t>(integer_input(context, "seed", 44));
    const auto palette = legacy_palette_colors(count);
    const auto field = field_input(context);
    const bool gradient_mode = text_input(context, "mode", "random") == "gradient";
    return {{{"geometry", restyle_geometry(*geometry, [&](PathStyle style, std::size_t, const std::vector<Point>& points) {
      std::size_t index = std::min(count - 1, static_cast<std::size_t>(legacy_mulberry32(random_state) * count));
      if (gradient_mode) {
        double tone = 0.5;
        if (field && !points.empty()) {
          const auto center = centroid(points);
          tone = field->sample(center[0], center[1]);
        }
        index = std::min(count - 1,
                         static_cast<std::size_t>(clamp01(tone) * count));
      }
      style.has_stroke = true; style.stroke = palette[index]; return style;
    })}}, {}};
  }
  if (type == "color/FillColor") {
    const auto a = color_input(context, "color_a", "#000000");
    const auto b = color_input(context, "color_b", "#ffffff");
    const auto field = field_input(context);
    const double opacity = clamp01(numeric_input(context, "opacity", 1.0));
    return {{{"geometry", restyle_geometry(*geometry, [&](PathStyle style, std::size_t, const std::vector<Point>& points) {
      const auto center = centroid(points);
      style.has_fill = true; style.fill = mix_color(a, b, field ? field->sample(center[0], center[1]) : 0.0);
      style.fill_opacity = opacity; return style;
    })}}, {}};
  }
  return {{{"geometry", geometry}}, {}};
}

NodeResult execute_fitness(const NodeExecutionContext& context) {
  auto predicate = std::make_shared<FitnessPredicate>();
  if (context.node.type == "fitness/MinArea") {
    predicate->kind = FitnessKind::MinArea;
    predicate->args[0] = numeric_input(context, "minimum", 100.0);
  } else if (context.node.type == "fitness/MinAspect") {
    predicate->kind = FitnessKind::MinAspect;
    predicate->args[0] = numeric_input(context, "minimum", 0.2);
  } else if (context.node.type == "fitness/FitsSquare") {
    predicate->kind = FitnessKind::FitsSquare;
    predicate->args[0] = numeric_input(context, "size", 20.0);
  } else {
    predicate->kind = FitnessKind::All;
    const int count = std::clamp(integer_input(context, "count", 2), 2, 4);
    for (int i = 1; i <= count; ++i) {
      if (const auto* child = input<FitnessPtr>(context, "fitness_" + std::to_string(i)); child && *child)
        predicate->children.push_back(*child);
    }
  }
  return {{{"fitness", std::const_pointer_cast<const FitnessPredicate>(predicate)}}, {}};
}
