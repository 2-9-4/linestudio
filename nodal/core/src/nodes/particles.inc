// Network topology is shared by the seeder and walker. Curves are flattened;
// shared vertices weld within 1e-5 canvas units. Interior crossings are not joins.
struct ParticleNetwork {
  struct Cell {
    std::int64_t x, y;
    bool operator==(const Cell&) const = default;
  };
  struct CellHash {
    std::size_t operator()(const Cell& cell) const {
      return std::hash<std::int64_t>{}(cell.x) ^
          (std::hash<std::int64_t>{}(cell.y) << 1);
    }
  };
  static constexpr double tolerance = 1e-5;
  std::vector<Point> points;
  std::vector<std::vector<std::pair<std::size_t, double>>> edges;
  std::vector<double> weights;
  std::unordered_map<Cell, std::vector<std::size_t>, CellHash> cells;

  std::size_t vertex(const Point& point) {
    Cell cell{static_cast<std::int64_t>(std::floor(point[0] / tolerance)),
              static_cast<std::int64_t>(std::floor(point[1] / tolerance))};
    for (int dy = -1; dy <= 1; ++dy) {
      for (int dx = -1; dx <= 1; ++dx) {
        const auto found = cells.find({cell.x + dx, cell.y + dy});
        if (found == cells.end()) continue;
        for (const auto index : found->second)
          if (std::hypot(points[index][0] - point[0], points[index][1] - point[1]) <= tolerance)
            return index;
      }
    }
    const auto index = points.size();
    points.push_back(point);
    edges.emplace_back();
    weights.push_back(0.0);
    cells[cell].push_back(index);
    return index;
  }

  ParticleNetwork(const Geometry2D& geometry, const NodeExecutionContext& context) {
    for (std::size_t path = 0; path < geometry.path_count(); ++path) {
      if (context.cancelled()) return;
      const auto path_points = geometry.path_points(path);
      std::optional<std::size_t> first, previous;
      const auto connect = [&](std::size_t a, std::size_t b) {
        if (a == b) return;
        const double length = std::hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]);
        edges[a].push_back({b, length});
        edges[b].push_back({a, length});
      };
      for (const auto& point : path_points) {
        // Guard spatial hash integer conversion on malformed input geometry.
        if (!std::isfinite(point[0]) || !std::isfinite(point[1]) ||
            std::abs(point[0]) > 1e12 || std::abs(point[1]) > 1e12) {
          previous.reset();
          continue;
        }
        const auto index = vertex(point);
        if (!first) first = index;
        if (previous) connect(*previous, index);
        previous = index;
      }
      if (geometry.path_closed(path) && first && previous) connect(*previous, *first);
    }
    // Voronoi cells share edges; retaining both copies would bias sampling.
    for (std::size_t i = 0; i < edges.size(); ++i) {
      auto& adjacent = edges[i];
      std::sort(adjacent.begin(), adjacent.end());
      adjacent.erase(std::unique(adjacent.begin(), adjacent.end(),
          [](const auto& a, const auto& b) { return a.first == b.first; }), adjacent.end());
      for (const auto& [_, length] : adjacent) weights[i] += length * 0.5;
      if (adjacent.empty()) weights[i] = 1.0;
    }
  }

  std::size_t nearest(const Point& point) const {
    std::size_t best = 0;
    double distance = std::numeric_limits<double>::infinity();
    for (std::size_t i = 0; i < points.size(); ++i) {
      const double candidate = std::hypot(point[0] - points[i][0], point[1] - points[i][1]);
      if (candidate < distance) { distance = candidate; best = i; }
    }
    return best;
  }
};

NodeResult execute_particle_node(const NodeExecutionContext& context) {
  auto particles = std::make_shared<Geometry2D>();
  const auto geometry = geometry_input(context);
  const auto point_style = basic_style(context);
  if (context.node.type == "particle/Distribute") {
    const auto region = field_input(context, "region");
    const auto density = field_input(context, "density");
    const double minimum = numeric_input(context, "minimum", 0.0);
    const double maximum = numeric_input(context, "maximum", 1.0);
    const auto weight = [&](const Point& p) {
      const double value = region ? region->sample(p[0], p[1]) : 0.5;
      if (!std::isfinite(value) || value < minimum || value > maximum) return 0.0;
      const double d = density ? density->sample(p[0], p[1]) : 1.0;
      return std::isfinite(d) ? std::clamp(d, 0.0, 1.0) : 0.0;
    };
    const int count = std::clamp(integer_input(context, "count", 100), 0, 10000);
    auto random = static_cast<std::uint32_t>(integer_input(context, "seed", 42));
    const auto add = [&](const Point& p) { particles->add_polyline({p}, false, point_style); };
    if (geometry) {
      particles->shape = geometry->shape;
      const ParticleNetwork network(*geometry, context);
      std::vector<double> cumulative;
      double total = 0.0;
      for (std::size_t i = 0; i < network.points.size(); ++i) {
        if (context.cancelled()) return {};
        total += weight(network.points[i]) * network.weights[i];
        cumulative.push_back(total);
      }
      if (total > 0.0) {
        for (int i = 0; i < count; ++i) {
          if (context.cancelled()) return {};
          const double draw = legacy_mulberry32(random) * total;
          const auto found = std::upper_bound(cumulative.begin(), cumulative.end(), draw);
          add(network.points[std::min(network.points.size() - 1,
              static_cast<std::size_t>(found - cumulative.begin()))]);
        }
      }
    } else {
      const double width = std::max(1.0, numeric_input(context, "width", 900));
      const double height = std::max(1.0, numeric_input(context, "height", 700));
      for (int attempt = 0; particles->path_count() < static_cast<std::size_t>(count) &&
           attempt < count * 1000; ++attempt) {
        if (context.cancelled()) return {};
        Point p{legacy_mulberry32(random) * width, legacy_mulberry32(random) * height};
        if (legacy_mulberry32(random) < weight(p)) add(p);
      }
    }
    NodeResult result{{{"particles", GeometryPtr(particles)}}, {}};
    if (particles->path_count() < static_cast<std::size_t>(count))
      result.diagnostics.push_back(node_error(context.node, "particle.distribution.sparse",
          "Could not place all particles: the region or density has too little eligible support.",
          Diagnostic::Severity::Warning));
    return result;
  }

  const auto seeds = geometry_input(context, "particles");
  const auto field = field_input(context, "gradient");
  if (!seeds || !field)
    return {{}, {node_error(context.node, "particle.inputs.missing",
        "Gradient Walk needs particles and a gradient field")}};
  const auto network_geometry = geometry_input(context, "network");
  auto trails = std::make_shared<Geometry2D>();
  trails->shape = network_geometry ? network_geometry->shape : seeds->shape;
  particles->shape = trails->shape;
  const double target = numeric_input(context, "target", 0.05);
  const double penalty = std::max(0.0, numeric_input(context, "uphill_penalty", 20));
  const double budget = std::max(0.0, numeric_input(context, "max_length", 1000)) *
      std::clamp(numeric_input(context, "progress", 1), 0.0, 1.0);
  const int max_steps = std::clamp(integer_input(context, "max_steps", 10000), 1, 100000);
  const double step_size = std::max(0.001, numeric_input(context, "step_size", 2));
  const bool route = text_input(context, "mode", "route") == "route";
  const bool stochastic = bool_input(context, "stochastic", false);
  const auto walk_seed = static_cast<std::uint32_t>(integer_input(context, "seed", 42));
  std::optional<ParticleNetwork> network;
  std::vector<double> tones, costs;
  std::vector<std::size_t> next;
  if (network_geometry) {
    network.emplace(*network_geometry, context);
    const auto size = network->points.size();
    tones.reserve(size);
    for (const auto& p : network->points) {
      if (context.cancelled()) return {};
      tones.push_back(field->sample(p[0], p[1]));
    }
    costs.assign(size, std::numeric_limits<double>::infinity());
    next.assign(size, size);
    if (route) {
      // Reverse multi-source Dijkstra: every vertex at/below target is a sink.
      // A small uphill detour can escape a local minimum on a cell boundary.
      using Entry = std::pair<double, std::size_t>;
      std::priority_queue<Entry, std::vector<Entry>, std::greater<Entry>> queue;
      for (std::size_t i = 0; i < size; ++i) {
        if (std::isfinite(tones[i]) && tones[i] <= target) {
          costs[i] = 0.0;
          queue.push({0.0, i});
        }
      }
      while (!queue.empty()) {
        if (context.cancelled()) return {};
        const auto [cost, current] = queue.top(); queue.pop();
        if (cost > costs[current]) continue;
        for (const auto& [neighbor, length] : network->edges[current]) {
          if (!std::isfinite(tones[neighbor]) || !std::isfinite(tones[current])) continue;
          const double candidate = cost + length *
              (1.0 + penalty * std::max(0.0, tones[current] - tones[neighbor]));
          if (candidate < costs[neighbor]) {
            costs[neighbor] = candidate;
            next[neighbor] = current;
            queue.push({candidate, neighbor});
          }
        }
      }
    }
  }
  std::size_t unreachable = 0;
  for (std::size_t seed = 0; seed < seeds->path_count(); ++seed) {
    if (context.cancelled()) return {};
    const auto seed_points = seeds->path_points(seed);
    if (seed_points.empty()) continue;
    Point p = seed_points.front();
    if (!std::isfinite(p[0]) || !std::isfinite(p[1])) continue;
    std::size_t current = 0;
    if (network) {
      if (network->points.empty()) { ++unreachable; particles->add_polyline({p}, false, point_style); continue; }
      current = network->nearest(p);
      p = network->points[current];
      if (route && !std::isfinite(costs[current])) ++unreachable;
    }
    // Independent random streams keep earlier walks and animation prefixes
    // stable when another particle takes more steps or the length limit changes.
    auto random = seeded_hash(walk_seed ^ seeded_hash(static_cast<std::uint32_t>(seed)));
    std::vector<Point> path{p};
    double remaining = budget;
    for (int step = 0; step < max_steps && remaining > kEpsilon; ++step) {
      if (context.cancelled()) return {};
      const double value = network ? tones[current] : field->sample(p[0], p[1]);
      if (!std::isfinite(value) || value <= target) break;
      Point destination;
      std::size_t chosen = 0;
      if (network) {
        chosen = network->points.size();
        if (route) chosen = next[current];
        else {
          double best_slope = 0.0;
          for (const auto& [neighbor, length] : network->edges[current]) {
            const double slope = (tones[neighbor] - value) / length;
            if (std::isfinite(slope) && slope < best_slope - kEpsilon) {
              chosen = neighbor; best_slope = slope;
            }
          }
          if (stochastic && chosen != network->points.size()) {
            // Each downhill edge gets probability proportional to its descent
            // per unit length. Normalize by the steepest slope for stability.
            const auto weight = [&](std::size_t neighbor, double length) {
              const double slope = (tones[neighbor] - value) / length;
              return std::isfinite(slope) && slope < -kEpsilon ? slope / best_slope : 0.0;
            };
            double total = 0.0;
            for (const auto& [neighbor, length] : network->edges[current])
              total += weight(neighbor, length);
            double draw = legacy_mulberry32(random) * total;
            for (const auto& [neighbor, length] : network->edges[current]) {
              const double chance = weight(neighbor, length);
              if (chance <= 0.0) continue;
              if (draw < chance) { chosen = neighbor; break; }
              draw -= chance;
            }
          }
        }
        if (chosen == network->points.size()) break;
        destination = network->points[chosen];
      } else {
        const double h = step_size * 0.25;
        const double dx = field->sample(p[0] + h, p[1]) - field->sample(p[0] - h, p[1]);
        const double dy = field->sample(p[0], p[1] + h) - field->sample(p[0], p[1] - h);
        const double magnitude = std::hypot(dx, dy);
        if (!std::isfinite(magnitude) || magnitude <= kEpsilon) break;
        double distance = std::min(step_size, remaining);
        // Backtracking prevents stepping across a minimum and oscillating.
        bool accepted = false;
        for (int backtrack = 0; backtrack < 20; ++backtrack) {
          destination = {p[0] - dx / magnitude * distance, p[1] - dy / magnitude * distance};
          const double candidate = field->sample(destination[0], destination[1]);
          if (std::isfinite(candidate) && candidate < value - kEpsilon) { accepted = true; break; }
          distance *= 0.5;
        }
        if (!accepted) break;
      }
      const double length = std::hypot(destination[0] - p[0], destination[1] - p[1]);
      if (length <= kEpsilon) break;
      const double fraction = std::min(1.0, remaining / length);
      p = {p[0] + (destination[0] - p[0]) * fraction,
           p[1] + (destination[1] - p[1]) * fraction};
      path.push_back(p);
      remaining -= length * fraction;
      if (fraction < 1.0) break;
      current = chosen;
    }
    if (path.size() > 1) trails->add_polyline(path, false, point_style);
    particles->add_polyline({p}, false, point_style);
  }
  NodeResult result{{{"geometry", GeometryPtr(trails)}, {"particles", GeometryPtr(particles)}}, {}};
  if (unreachable)
    result.diagnostics.push_back(node_error(context.node, "particle.route.unreachable",
        std::to_string(unreachable) + " particles have no connected route to the target region.",
        Diagnostic::Severity::Warning));
  return result;
}
