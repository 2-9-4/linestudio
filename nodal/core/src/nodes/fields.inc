NodeResult execute_field_node(const NodeExecutionContext& context) {
  const auto& type = context.node.type;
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
    auto a = field_input(context, "a");
    auto b = field_input(context, "b");
    if (!a) return {{}, {node_error(context.node, "field.input.missing", "Gradient Math needs field A")}};
    const auto operation = text_input(context, "operation", "add");
    if (operation == "add" || operation == "subtract") {
      if (!b) return {{}, {node_error(context.node, "field.input.missing",
                                     "Gradient Math add/subtract needs field B")}};
      auto combined = binary_field(*a, *b, math_opcode(operation));
      std::array<double, 8> clamp_args{};
      clamp_args[0] = 1.0;
      return {{{"field", unary_field(*combined, FieldOpcode::Gamma, clamp_args)}}, {}};
    }
    auto constant = std::make_shared<ScalarField2D>();
    constant->instructions.push_back(
        {FieldOpcode::Constant, {numeric_input(context, "value", 1.0)}, -1, -1});
    constant->root = 0;
    auto combined = binary_field(*a, *constant,
        operation == "scale" ? FieldOpcode::Multiply : FieldOpcode::Add);
    std::array<double, 8> clamp_args{};
    clamp_args[0] = 1.0;
    return {{{"field", unary_field(*combined, FieldOpcode::Gamma, clamp_args)}}, {}};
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
