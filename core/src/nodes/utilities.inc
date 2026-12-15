NodeResult execute_utility(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  if (type == "util/Float") return {{{"value", numeric_input(context, "value", 1.0)}}, {}};
  if (type == "util/Multiply") {
    return {{{"result", numeric_input(context, "a", 0.0) * numeric_input(context, "b", 0.0)}}, {}};
  }
  if (type == "util/Math") {
    const double a = numeric_input(context, "a", 0.0), b = numeric_input(context, "b", 0.0);
    const auto operation = text_input(context, "operation", "add");
    double result = 0.0;
    if (operation == "add") result = a + b;
    else if (operation == "subtract") result = a - b;
    else if (operation == "multiply") result = a * b;
    else if (operation == "divide") result = std::abs(b) < kEpsilon ? 0.0 : a / b;
    else if (operation == "modulo") result = std::abs(b) < kEpsilon ? 0.0 : std::fmod(a, b);
    else if (operation == "min") result = std::min(a, b);
    else if (operation == "max") result = std::max(a, b);
    else if (operation == "power") result = std::pow(a, b);
    return {{{"result", result}}, {}};
  }
  if (type == "util/Time") {
    return {{{"seconds", context.render.time_seconds}, {"frame", context.render.frame},
             {"progress", context.render.progress}}, {}};
  }
  if (type == "util/SeedVariations") {
    const auto base = integer_input(context, "base", 42);
    const auto count = std::max(1, integer_input(context, "count", 1));
    const auto step = std::max(1, integer_input(context, "step", 1));
    const auto index = std::clamp(context.render.variation_index, 0, count - 1);
    return {{{"value", static_cast<std::int32_t>(base + index * step)}}, {}};
  }
  if (type == "util/RepeatIndex") {
    const auto index = std::max(0, integer_input(context, "index", 0));
    const auto count = std::max(1, integer_input(context, "count", 1));
    const double normalized = count > 1 ? static_cast<double>(index) / (count - 1) : 0.0;
    return {{{"index", static_cast<double>(index)}, {"normalized", normalized}}, {}};
  }
  if (type == "util/Random") {
    auto state = static_cast<std::uint64_t>(integer_input(context, "seed", 1));
    const auto index = static_cast<std::int64_t>(std::floor(numeric_input(context, "index", 0.0)));
    state ^= static_cast<std::uint64_t>(index) + 0x9e3779b97f4a7c15ULL;
    state = (state ^ (state >> 30U)) * 0xbf58476d1ce4e5b9ULL;
    state = (state ^ (state >> 27U)) * 0x94d049bb133111ebULL;
    state ^= state >> 31U;
    const double unit = static_cast<double>(state >> 11U) * (1.0 / 9007199254740992.0);
    const double minimum = numeric_input(context, "minimum", 0.0);
    const double maximum = numeric_input(context, "maximum", 1.0);
    const auto [low, high] = std::minmax(minimum, maximum);
    return {{{"value", low + (high - low) * unit}}, {}};
  }
  if (type == "util/Reroute") {
    const auto found = context.inputs.find("input");
    return found == context.inputs.end() ? NodeResult{} : NodeResult{{{"output", found->second}}, {}};
  }
  if (type == "util/Split") {
    const auto found = context.inputs.find("input");
    if (found == context.inputs.end()) return {};
    return {{{"out_1", found->second}, {"out_2", found->second}, {"out_3", found->second}, {"out_4", found->second}}, {}};
  }
  if (type == "util/Switch") {
    const auto key = integer_input(context, "which", 0) == 0 ? "a" : "b";
    const auto found = context.inputs.find(key);
    return found == context.inputs.end() ? NodeResult{} : NodeResult{{{"output", found->second}}, {}};
  }
  if (type == "util/Count") {
    const auto geometry = geometry_input(context);
    return {{{"geometry", geometry}, {"count", static_cast<std::int32_t>(geometry ? geometry->path_count() : 0)}}, {}};
  }
  if (type == "util/CombineSVGs") {
    auto result = std::make_shared<Geometry2D>();
    for (int i = 1; i <= 4; ++i) {
      if (const auto* geometry = input<GeometryPtr>(context, "geometry_" + std::to_string(i)); geometry && *geometry)
        result->append(**geometry);
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "util/RepeatCollect") {
    auto result = std::make_shared<Geometry2D>();
    for (int index = 0; index < 64; ++index) {
      const auto found = context.inputs.find("iteration_" + std::to_string(index));
      if (found == context.inputs.end()) continue;
      if (const auto* geometry = std::get_if<GeometryPtr>(&found->second); geometry && *geometry)
        result->append(**geometry);
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "util/Histogram") {
    const auto geometry = geometry_input(context);
    const auto attributes = input<AttributePtr>(context, "attribute");
    auto histogram = std::make_shared<Histogram>();
    histogram->geometry = geometry;
    histogram->bucket_count = std::max(2, integer_input(context, "buckets", 5));
    if (geometry && attributes && *attributes) {
      const auto count = std::min(geometry->path_count(), (*attributes)->values.size());
      if (count > 0) {
        const auto [minimum, maximum] = std::minmax_element((*attributes)->values.begin(), (*attributes)->values.begin() + static_cast<std::ptrdiff_t>(count));
        const double range = *maximum - *minimum;
        for (std::size_t i = 0; i < count; ++i) {
          const double normalized = range > kEpsilon ? ((*attributes)->values[i] - *minimum) / range : 0.5;
          histogram->buckets.push_back(std::min(histogram->bucket_count - 1,
              static_cast<std::int32_t>(normalized * histogram->bucket_count)));
        }
      }
    }
    return {{{"histogram", std::const_pointer_cast<const Histogram>(histogram)}}, {}};
  }
  if (type == "util/BucketFilter") {
    const auto histogram = input<HistogramPtr>(context, "histogram");
    auto result = std::make_shared<Geometry2D>();
    if (histogram && *histogram && (*histogram)->geometry) {
      const int minimum = integer_input(context, "minimum", 0), maximum = integer_input(context, "maximum", 4);
      for (std::size_t path = 0; path < (*histogram)->geometry->path_count() && path < (*histogram)->buckets.size(); ++path) {
        if ((*histogram)->buckets[path] < minimum || (*histogram)->buckets[path] > maximum) continue;
        result->add_polyline((*histogram)->geometry->path_points(path), (*histogram)->geometry->path_closed(path),
                             (*histogram)->geometry->path_style(path));
      }
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  if (type == "util/PunchHoles") {
    const auto shells = geometry_input(context, "shells");
    const auto holes = geometry_input(context, "holes");
    auto result = std::make_shared<Geometry2D>();
#ifdef SHADE_HAS_CLIPPER2
    if (shells) {
      auto paths = holes ? Clipper2Lib::Difference(
          to_clipper_paths(*shells), to_clipper_paths(*holes),
          Clipper2Lib::FillRule::NonZero, 4) : to_clipper_paths(*shells);
      const auto style = shells->path_count() ? shells->path_style(0) : PathStyle{};
      for (const auto& path : paths)
        result->add_polyline(from_clipper_path(path), true, style);
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
#else
    if (shells) result->append(*shells);
    if (holes) result->append(*holes);
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}},
             {node_error(context.node, "geometry.holes.flattened",
                         "Hole winding is preserved as paths; boolean nesting awaits Clipper2",
                         Diagnostic::Severity::Warning)}};
#endif
  }
  if (type == "util/FilterMergeSegments") {
    const auto geometry = geometry_input(context);
    if (!geometry) return {{{"geometry", GeometryPtr{}}}, {}};
    const double minimum = numeric_input(context, "minimum", 1.0);
    auto result = std::make_shared<Geometry2D>();
    for (std::size_t path = 0; path < geometry->path_count(); ++path) {
      auto points = geometry->path_points(path);
      std::vector<Point> filtered;
      for (const auto& point : points) {
        if (filtered.empty() || std::hypot(point[0] - filtered.back()[0], point[1] - filtered.back()[1]) >= minimum)
          filtered.push_back(point);
      }
      if (!geometry->path_closed(path) && !filtered.empty() &&
          filtered.back() != points.back())
        filtered.push_back(points.back());
      if (filtered.size() >= 2) result->add_polyline(filtered, geometry->path_closed(path), geometry->path_style(path));
    }
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(result)}}, {}};
  }
  return {};
}
