NodeResult execute_field_node(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
  if (type == "gradient/Contours") {
    const auto source = field_input(context, "input");
    if (!source)
      return {{}, {node_error(context.node, "field.input.missing",
                              "Find Contours needs an input field")}};

    CanvasShape shape = source->shape.value_or(
        context.inferred_shape.value_or(CanvasShape{}));
    std::uint32_t width = 0, height = 0;
    if (!source->rasters.empty()) {
      width = source->rasters.front().width;
      height = source->rasters.front().height;
    }
    if (width < 2 || height < 2) {
      width = static_cast<std::uint32_t>(std::clamp(
          integer_input(context, "resolution", 256), 16, 1024));
      height = static_cast<std::uint32_t>(std::clamp(
          std::lround(width * shape.height / std::max(1.0, shape.width)), 16L, 1024L));
    }
    shape.width = std::max(1.0, shape.width);
    shape.height = std::max(1.0, shape.height);
    const double threshold = numeric_input(context, "threshold", 0.5);
    std::vector<double> samples(static_cast<std::size_t>(width) * height);
    for (std::uint32_t y = 0; y < height; ++y) {
      if (context.cancelled()) return {};
      const double sample_y = shape.height * y / (height - 1.0);
      for (std::uint32_t x = 0; x < width; ++x) {
        const double sample_x = shape.width * x / (width - 1.0);
        samples[static_cast<std::size_t>(y) * width + x] =
            source->sample(sample_x, sample_y);
      }
    }

    struct ContourSegment { std::uint32_t first, second; };
    struct ContourPoint { double x, y; };
    const std::size_t horizontal_count =
        static_cast<std::size_t>(width - 1) * height;
    std::vector<ContourPoint> crossings(horizontal_count +
        static_cast<std::size_t>(width) * (height - 1));
    std::vector<bool> has_crossing(crossings.size(), false);
    const auto horizontal_id = [width](std::uint32_t x, std::uint32_t y) {
      return static_cast<std::uint32_t>(static_cast<std::size_t>(y) * (width - 1) + x);
    };
    const auto vertical_id = [horizontal_count, width](std::uint32_t x, std::uint32_t y) {
      return static_cast<std::uint32_t>(horizontal_count +
          static_cast<std::size_t>(y) * width + x);
    };
    const auto set_crossing = [&](std::uint32_t id, double x0, double y0,
                                  double v0, double x1, double y1, double v1) {
      const double t = std::clamp((threshold - v0) / (v1 - v0), 0.0, 1.0);
      crossings[id] = {x0 + (x1 - x0) * t, y0 + (y1 - y0) * t};
      has_crossing[id] = true;
    };
    std::vector<ContourSegment> segments;
    segments.reserve(static_cast<std::size_t>(width - 1) * (height - 1));
    for (std::uint32_t y = 0; y + 1 < height; ++y) {
      if (context.cancelled()) return {};
      for (std::uint32_t x = 0; x + 1 < width; ++x) {
        const auto tl_index = static_cast<std::size_t>(y) * width + x;
        const double tl = samples[tl_index], tr = samples[tl_index + 1];
        const double bl = samples[tl_index + width], br = samples[tl_index + width + 1];
        const bool inside_tl = tl >= threshold, inside_tr = tr >= threshold;
        const bool inside_br = br >= threshold, inside_bl = bl >= threshold;
        std::array<std::uint32_t, 4> edge_ids{};
        std::array<bool, 4> crosses{};
        crosses[0] = inside_tl != inside_tr;
        crosses[1] = inside_tr != inside_br;
        crosses[2] = inside_bl != inside_br;
        crosses[3] = inside_tl != inside_bl;
        if (crosses[0]) {
          edge_ids[0] = horizontal_id(x, y);
          set_crossing(edge_ids[0], x, y, tl, x + 1.0, y, tr);
        }
        if (crosses[1]) {
          edge_ids[1] = vertical_id(x + 1, y);
          set_crossing(edge_ids[1], x + 1.0, y, tr, x + 1.0, y + 1.0, br);
        }
        if (crosses[2]) {
          edge_ids[2] = horizontal_id(x, y + 1);
          set_crossing(edge_ids[2], x, y + 1.0, bl, x + 1.0, y + 1.0, br);
        }
        if (crosses[3]) {
          edge_ids[3] = vertical_id(x, y);
          set_crossing(edge_ids[3], x, y, tl, x, y + 1.0, bl);
        }
        std::array<std::uint32_t, 4> active{};
        std::size_t active_count = 0;
        for (std::size_t edge = 0; edge < crosses.size(); ++edge)
          if (crosses[edge]) active[active_count++] = static_cast<std::uint32_t>(edge);
        if (active_count == 2) {
          segments.push_back({edge_ids[active[0]], edge_ids[active[1]]});
        } else if (active_count == 4) {
          const bool center_inside = (tl + tr + br + bl) * 0.25 >= threshold;
          if (center_inside == inside_tl) {
            segments.push_back({edge_ids[0], edge_ids[1]});
            segments.push_back({edge_ids[2], edge_ids[3]});
          } else {
            segments.push_back({edge_ids[0], edge_ids[3]});
            segments.push_back({edge_ids[1], edge_ids[2]});
          }
        }
      }
    }

    // Join shared edge crossings into continuous paths. Coordinate merging
    // also handles contours that pass exactly through a sampled grid corner.
    std::unordered_map<std::uint64_t, std::uint32_t> vertex_by_position;
    std::vector<ContourPoint> vertices;
    std::vector<ContourSegment> joined_segments;
    joined_segments.reserve(segments.size());
    auto vertex_for = [&](std::uint32_t crossing_id) {
      const auto point = crossings[crossing_id];
      const auto gx = static_cast<std::uint32_t>(std::llround(point.x * 1000000.0));
      const auto gy = static_cast<std::uint32_t>(std::llround(point.y * 1000000.0));
      const std::uint64_t key = (static_cast<std::uint64_t>(gy) << 32U) | gx;
      const auto [it, inserted] = vertex_by_position.emplace(
          key, static_cast<std::uint32_t>(vertices.size()));
      if (inserted) vertices.push_back(point);
      return it->second;
    };
    for (const auto& segment : segments) {
      if (!has_crossing[segment.first] || !has_crossing[segment.second]) continue;
      const auto first = vertex_for(segment.first), second = vertex_for(segment.second);
      if (first != second) joined_segments.push_back({first, second});
    }
    std::vector<std::vector<std::uint32_t>> adjacency(vertices.size());
    for (std::uint32_t i = 0; i < joined_segments.size(); ++i) {
      adjacency[joined_segments[i].first].push_back(i);
      adjacency[joined_segments[i].second].push_back(i);
    }
    auto geometry = std::make_shared<Geometry2D>();
    geometry->shape = shape;
    PathStyle style;
    style.stroke = color_input(context, "stroke", "#000000");
    style.stroke_width = numeric_input(context, "stroke_width", 1.0);
    style.has_fill = false;
    const auto trace = [&](std::uint32_t start_vertex,
                           std::uint32_t first_segment) {
      std::vector<std::array<double, 2>> path;
      std::uint32_t vertex = start_vertex, segment_id = first_segment;
      path.push_back({vertices[vertex].x * shape.width / (width - 1.0),
                      vertices[vertex].y * shape.height / (height - 1.0)});
      bool closed = false;
      while (segment_id < joined_segments.size()) {
        auto& segment = joined_segments[segment_id];
        if (segment.first == std::numeric_limits<std::uint32_t>::max()) break;
        const auto next = segment.first == vertex ? segment.second : segment.first;
        segment.first = std::numeric_limits<std::uint32_t>::max();
        vertex = next;
        path.push_back({vertices[vertex].x * shape.width / (width - 1.0),
                        vertices[vertex].y * shape.height / (height - 1.0)});
        if (vertex == start_vertex) { closed = true; break; }
        if (adjacency[vertex].size() != 2) break;
        auto next_segment = std::numeric_limits<std::uint32_t>::max();
        for (const auto candidate : adjacency[vertex])
          if (joined_segments[candidate].first != std::numeric_limits<std::uint32_t>::max()) {
            next_segment = candidate;
            break;
          }
        if (next_segment == std::numeric_limits<std::uint32_t>::max()) break;
        segment_id = next_segment;
      }
      if (closed) path.pop_back();
      if (path.size() >= 2) geometry->add_polyline(path, closed, style);
    };
    for (std::uint32_t vertex = 0; vertex < adjacency.size(); ++vertex) {
      if (adjacency[vertex].size() == 2) continue;
      for (const auto segment : adjacency[vertex])
        if (joined_segments[segment].first != std::numeric_limits<std::uint32_t>::max())
          trace(vertex, segment);
    }
    for (std::uint32_t segment = 0; segment < joined_segments.size(); ++segment)
      if (joined_segments[segment].first != std::numeric_limits<std::uint32_t>::max())
        trace(joined_segments[segment].first, segment);
    return {{{"geometry", std::const_pointer_cast<const Geometry2D>(geometry)}}, {}};
  }
  if (type == "gradient/Blur" || type == "gradient/Sharpen" ||
      type == "gradient/EdgeDetect" || type == "gradient/Laplacian" ||
      type == "gradient/LocalNormalize") {
    const auto source = field_input(context, "input");
    if (!source)
      return {{}, {node_error(context.node, "field.input.missing",
                              "Gradient filter needs an input field")}};
    std::array<double, 8> args{};
    args[1] = std::max(0.001, numeric_input(context, "radius", 2.0));
    if (type == "gradient/Blur") {
      args[0] = 0.0;
    } else if (type == "gradient/Sharpen") {
      args[0] = 1.0;
      args[2] = numeric_input(context, "amount", 1.0);
    } else if (type == "gradient/EdgeDetect") {
      args[0] = 2.0;
      args[2] = numeric_input(context, "gain", 1.0);
    } else if (type == "gradient/Laplacian") {
      args[0] = 3.0;
      args[2] = numeric_input(context, "gain", 1.0);
    } else {
      args[0] = 4.0;
      args[2] = numeric_input(context, "contrast", 1.0);
    }
    return {{{"output", unary_field(*source, FieldOpcode::Neighborhood, args)}}, {}};
  }
  if (type == "gradient/PNG") {
    const auto encoded = text_input(context, "png_data", "");
    const auto separator = encoded.find(':');
    const auto dimension_separator = encoded.find('x');
    if (separator == std::string::npos || dimension_separator == std::string::npos ||
        dimension_separator > separator)
      return {{}, {node_error(context.node, "gradient.png.missing",
          "Choose a PNG image to create this gradient")}};
    std::uint32_t width = 0, height = 0, channels = 1;
    try {
      const auto channel_separator = encoded.find('x', dimension_separator + 1);
      const bool has_channels = channel_separator != std::string::npos && channel_separator < separator;
      width = static_cast<std::uint32_t>(std::stoul(encoded.substr(0, dimension_separator)));
      height = static_cast<std::uint32_t>(std::stoul(encoded.substr(dimension_separator + 1,
          (has_channels ? channel_separator : separator) - dimension_separator - 1)));
      if (has_channels)
        channels = static_cast<std::uint32_t>(std::stoul(encoded.substr(channel_separator + 1,
            separator - channel_separator - 1)));
    } catch (...) {
      return {{}, {node_error(context.node, "gradient.png.invalid",
          "The embedded PNG samples are invalid")}};
    }
    const auto& base64 = encoded.substr(separator + 1);
    auto decode_base64 = [](const std::string& input) {
      static constexpr std::string_view alphabet =
          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      std::vector<std::uint8_t> output;
      output.reserve(input.size() * 3 / 4);
      std::uint32_t accumulator = 0;
      int bits = 0;
      for (const char character : input) {
        const auto value = alphabet.find(character);
        if (value == std::string_view::npos) continue;
        accumulator = (accumulator << 6U) | static_cast<std::uint32_t>(value);
        bits += 6;
        if (bits >= 8) {
          bits -= 8;
          output.push_back(static_cast<std::uint8_t>((accumulator >> bits) & 0xffU));
        }
      }
      return output;
    };
    auto samples = decode_base64(base64);
    const auto pixel_count = static_cast<std::size_t>(width) * height;
    if (width == 0 || height == 0 || width > 512 || height > 512 ||
        (channels != 1 && channels != 4) || samples.size() != pixel_count * channels)
      return {{}, {node_error(context.node, "gradient.png.invalid",
          "The embedded PNG samples are invalid")}};
    const double scale = numeric_input(context, "scale", 1.0);
    OutputMap outputs;
    static constexpr std::array<const char*, 4> ports{"field", "r", "g", "b"};
    for (std::size_t channel = 0; channel < ports.size(); ++channel) {
      std::vector<std::uint8_t> values(pixel_count);
      for (std::size_t pixel = 0; pixel < pixel_count; ++pixel) {
        if (channels == 1) {
          // Older graphs contain only luminance; retain them as grayscale RGB.
          values[pixel] = samples[pixel];
        } else {
          const auto index = pixel * 4;
          const double value = channel == 0
              ? 0.2126 * samples[index] + 0.7152 * samples[index + 1] + 0.0722 * samples[index + 2]
              : samples[index + channel - 1];
          values[pixel] = static_cast<std::uint8_t>(std::lround(value * samples[index + 3] / 255.0));
        }
      }
      auto field = std::make_shared<ScalarField2D>();
      field->rasters.push_back({width, height, std::move(values)});
      field->shape = CanvasShape{width * scale, height * scale};
      field->instructions.push_back({FieldOpcode::RasterSample,
          {field->shape->width, field->shape->height}, -1, -1, 0});
      field->root = 0;
      outputs.emplace(ports[channel], std::const_pointer_cast<const ScalarField2D>(field));
    }
    return {std::move(outputs), {}};
  }
  if (type == "gradient/Linear") {
    auto field = std::make_shared<ScalarField2D>();
    field->instructions.push_back({FieldOpcode::LinearY,
                                   {numeric_input(context, "top", 0.0),
                                    numeric_input(context, "bottom", 700.0)}, -1, -1});
    field->root = 0;
    return {{{"field", std::const_pointer_cast<const ScalarField2D>(field)}}, {}};
  }
  if (type == "gradient/Radial") {
    auto field = std::make_shared<ScalarField2D>();
    field->instructions.push_back({FieldOpcode::Radial,
                                   {numeric_input(context, "cx", 450.0),
                                    numeric_input(context, "cy", 350.0),
                                    numeric_input(context, "radius", 300.0)}, -1, -1});
    field->root = 0;
    return {{{"field", std::const_pointer_cast<const ScalarField2D>(field)}}, {}};
  }
  if (type == "gradient/SurfacePerlin" || type == "gradient/SurfaceRadius") {
    const auto mesh = input<MeshPtr>(context, "surface");
    if (!mesh || !*mesh || !(*mesh)->surface)
      return {{}, {node_error(context.node, "surface.input", "Connect a parametric surface mesh")}};
    const auto& s = *(*mesh)->surface;
    auto field = std::make_shared<ScalarField2D>();
    field->shape = CanvasShape{s.width, s.height};
    FieldInstruction instruction;
    instruction.surface = s;
    instruction.opcode = type == "gradient/SurfaceRadius" ? FieldOpcode::SurfaceRadius
                                                          : FieldOpcode::SurfacePerlin;
    instruction.args = {
        static_cast<double>(integer_input(context, "seed", 42)),
        std::max(0.001, numeric_input(context, "noise_scale", 30.0)),
        static_cast<double>(std::clamp(integer_input(context, "octaves", 3), 1, 12)),
        std::clamp(numeric_input(context, "persistence", 0.5), 0.0, 1.0),
        std::clamp(numeric_input(context, "lacunarity", 2.0), 1.0, 4.0),
        numeric_input(context, "offset_3d_x", 0.0),
        numeric_input(context, "phase_x", 0.0),
        numeric_input(context, "offset_3d_z", 0.0)};
    field->instructions.push_back(instruction);
    field->root = 0;
    return {{{"field", std::const_pointer_cast<const ScalarField2D>(field)}}, {}};
  }
  if (type == "gradient/PerlinNoise" || type == "gradient/PerlinNoise3D") {
    auto field = std::make_shared<ScalarField2D>();
    const bool is3d = type == "gradient/PerlinNoise3D";
    const double z = is3d ? numeric_input(context, "time", context.render.time_seconds) : 0.0;
    field->instructions.push_back({is3d ? FieldOpcode::Perlin3D : FieldOpcode::Perlin2D,
      {static_cast<double>(integer_input(context, "seed", 42)),
       numeric_input(context, "noise_scale", 120.0) + 0.001,
       static_cast<double>(integer_input(context, "octaves", 3)),
       numeric_input(context, "persistence", 0.5), numeric_input(context, "lacunarity", 2.0),
       is3d ? numeric_input(context, "time_scale", 1.0) * z : 0.0}, -1, -1});
    field->root = 0;
    return {{{"field", std::const_pointer_cast<const ScalarField2D>(field)}}, {}};
  }
  if (type == "gradient/FlameNoise") {
    auto field = std::make_shared<ScalarField2D>();
    const double time = numeric_input(context, "time", context.render.time_seconds);
    field->instructions.push_back({FieldOpcode::Flame,
      {static_cast<double>(integer_input(context, "seed", 42)),
       numeric_input(context, "scale", 100.0),
       static_cast<double>(integer_input(context, "octaves", 5)),
       numeric_input(context, "persistence", 0.45),
       numeric_input(context, "lacunarity", 2.2),
       numeric_input(context, "stretch", 3.0),
       numeric_input(context, "rise_speed", 80.0) * time,
       time * 0.8}, -1, -1});
    field->root = 0;
    return {{{"field", std::const_pointer_cast<const ScalarField2D>(field)}}, {}};
  }
  if (type == "gradient/Math") {
    const auto operation = text_input(context, "operation", "add");
    const auto* spec = find_field_math_operation(operation);
    if (!spec) return {{}, {node_error(context.node, "field.math.operation", "Unknown Gradient Math operation: " + operation)}};
    const std::array<FieldPtr, 3> fields{field_input(context, "a"),
        spec->scalar_b ? FieldPtr{} : field_input(context, "b"), field_input(context, "c")};
    const std::array<double, 3> constants{numeric_input(context, "value_a", 0.0),
        numeric_input(context, "value", 1.0), numeric_input(context, "value_c", 0.0)};
    auto result = std::make_shared<ScalarField2D>();
    std::array<std::int32_t, 3> roots{-1, -1, -1};
    for (int i = 0; i < spec->arity; ++i) {
      if (fields[i]) {
        // A field may be wired into several operands. Reuse its instructions
        // rather than duplicating a potentially large upstream expression.
        bool reused = false;
        for (int j = 0; j < i; ++j) {
          if (fields[i] == fields[j]) { roots[i] = roots[j]; reused = true; break; }
        }
        if (!reused) roots[i] = append_field(*result, *fields[i]);
      } else {
        roots[i] = static_cast<std::int32_t>(result->instructions.size());
        result->instructions.push_back({FieldOpcode::Constant, {constants[i]}, -1, -1});
      }
    }
    FieldInstruction instruction;
    instruction.opcode = FieldOpcode::Math;
    instruction.args[0] = static_cast<double>(spec->operation);
    instruction.args[1] = bool_input(context, "clamp_output", context.node.type_version < 2) ? 1.0 : 0.0;
    instruction.lhs = roots[0];
    instruction.rhs = roots[1];
    instruction.third = roots[2];
    result->root = static_cast<std::int32_t>(result->instructions.size());
    result->instructions.push_back(instruction);
    return {{{"field", FieldPtr(result)}}, {}};
  }
  if (type == "gradient/Invert") {
    auto source = field_input(context, "input");
    if (!source) return {{}, {node_error(context.node, "field.input.missing", "Invert needs a field")}};
    std::array<double, 8> clamp_args{};
    clamp_args[0] = 1.0;
    auto clamped = unary_field(*source, FieldOpcode::Gamma, clamp_args);
    return {{{"field", unary_field(*clamped, FieldOpcode::Invert)}}, {}};
  }

  const auto found = context.inputs.find("input");
  if (found == context.inputs.end())
    return {{}, {node_error(context.node, "field.input.missing", "Node needs an input")}};
  FieldOpcode opcode = FieldOpcode::Gamma;
  std::array<double, 8> args{};
  if (type == "gradient/Gamma") { opcode = FieldOpcode::Gamma; args[0] = numeric_input(context, "gamma", 1.2); }
  else if (type == "gradient/Log") { opcode = FieldOpcode::Log; args[0] = numeric_input(context, "base", 2.0); args[1] = numeric_input(context, "amplitude", 1.0); }
  else if (type == "gradient/Sine") { opcode = FieldOpcode::Sine; args[0] = numeric_input(context, "frequency", 3.0) * 2.0 * std::numbers::pi; args[1] = numeric_input(context, "phase", 0.0); }
  else if (type == "gradient/Offset") {
    opcode = FieldOpcode::Offset;
    args[0] = numeric_input(context, "offset_x", 0.0);
    args[1] = numeric_input(context, "offset_y", 0.0);
  }
  else if (type == "gradient/Quantize") { opcode = FieldOpcode::Quantize; args[0] = integer_input(context, "levels", 5); }
  else if (type == "gradient/Remap") {
    opcode = FieldOpcode::Remap;
    args = {numeric_input(context, "input_min", 0.0),
            numeric_input(context, "input_max", 0.0),
            numeric_input(context, "output_min", 0.0),
            numeric_input(context, "output_max", 1.0)};
  }

  if (const auto* source = std::get_if<FieldPtr>(&found->second); source && *source) {
    if (type == "gradient/Remap" && std::abs(args[0]) < kEpsilon &&
        std::abs(args[1]) < kEpsilon) {
      const double start_x = numeric_input(context, "sample_x", 0.0);
      const double start_y = numeric_input(context, "sample_y", 0.0);
      const double width = numeric_input(context, "sample_width", 1000.0);
      const double height = numeric_input(context, "sample_height", 1000.0);
      args[0] = std::numeric_limits<double>::max();
      args[1] = -args[0];
      constexpr int samples = 20;
      for (int y = 0; y < samples && !context.cancelled(); ++y) {
        for (int x = 0; x < samples && !context.cancelled(); ++x) {
          const double value = (*source)->sample(
              start_x + static_cast<double>(x) / samples * width,
              start_y + static_cast<double>(y) / samples * height);
          args[0] = std::min(args[0], value);
          args[1] = std::max(args[1], value);
        }
      }
    }
    if (type == "gradient/Sine") {
      std::array<double, 8> clamp_args{};
      clamp_args[0] = 1.0;
      auto clamped = unary_field(**source, FieldOpcode::Gamma, clamp_args);
      return {{{"output", unary_field(*clamped, opcode, args)}}, {}};
    }
    return {{{"output", unary_field(**source, opcode, args)}}, {}};
  }
  if (const auto* source = std::get_if<AttributePtr>(&found->second); source && *source) {
    auto output = std::make_shared<AttributeArray>();
    if (type == "gradient/Remap" && std::abs(args[0]) < kEpsilon &&
        std::abs(args[1]) < kEpsilon && !(*source)->values.empty()) {
      const auto [minimum, maximum] = std::minmax_element(
          (*source)->values.begin(), (*source)->values.end());
      args[0] = *minimum;
      args[1] = *maximum;
    }
    output->values.reserve((*source)->values.size());
    for (const auto value : (*source)->values) {
      if (context.cancelled()) break;
      if (type == "gradient/Gamma") {
        output->values.push_back(std::pow(value, args[0]));
      } else if (type == "gradient/Log") {
        output->values.push_back(args[1] * std::log(1.0 + value) /
                                 std::log(std::max(1.000001, args[0])));
      } else if (type == "gradient/Sine") {
        output->values.push_back(clamp01(
            0.5 + 0.5 * std::sin(clamp01(value) * args[0] + args[1])));
      } else {
        auto field = ScalarField2D{
            {{FieldOpcode::Constant, {value}, -1, -1}, {opcode, args, 0, -1}}, 1, {}, {}};
        output->values.push_back(field.sample(0, 0));
      }
    }
    return {{{"output", std::const_pointer_cast<const AttributeArray>(output)}}, {}};
  }
  return {{}, {node_error(context.node, "field.input.type", "Expected field or attribute array")}};
}
