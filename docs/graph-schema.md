# Graph schema version 1

A saved graph contains authoring state only. Runtime values, generations, timings, and cache entries are never serialized.

```json
{
  "schemaVersion": 1,
  "graphId": "example",
  "nodes": [{
    "id": "line",
    "type": "generate/Line",
    "typeVersion": 1,
    "position": { "x": 80, "y": 120 },
    "parameters": { "x1": 0, "y1": 0, "x2": 100, "y2": 100 }
  }],
  "edges": [{
    "id": "edge-1",
    "from": { "node": "line", "port": "geometry" },
    "to": { "node": "output", "port": "geometry" }
  }],
  "ui": {
    "viewport": { "x": 0, "y": 0, "zoom": 1 },
    "selectedOutput": "output",
    "pinnedPreviews": []
  }
}
```

Node IDs, node type keys, and port keys are stable strings. `typeVersion` versions a node contract independently of the document. Connections are validated against the generated catalog; numeric `Int32`/`Float64` conversion is permitted, while all other concrete types must match. `Reroute`, `Split`, and `Switch` use generic ports whose concrete type is unified from existing connections.

Graphs must be DAGs. Duplicate IDs, missing endpoints, unknown ports, multiple connections to one input, incompatible types, and cycle-producing edges are rejected before execution. UI state does not invalidate runtime results. Parameter or incoming-edge changes dirty that node; removed nodes release their cache entries.

Canvas dimensions follow the incoming field or geometry by default, including through gradient transforms and geometry processing. Saved `width` and `height` parameters are fallback values; enable `override_size` to use them when an input provides dimensions. Connecting a numeric input to `width` or `height` also overrides that dimension. Nodes without an incoming canvas use their own dimensions. The PNG Gradient node preserves the image aspect ratio and uses a single proportional `scale` parameter. Local geometry controls, such as circle radius or clipping boundaries, remain independent of canvas dimensions.

PNG Gradient exposes grayscale (`field`), red (`r`), green (`g`), and blue (`b`) scalar fields with the same dimensions and scale. New uploads store RGBA samples in `png_data` as `widthxheightx4:base64`; the runtime applies alpha to each channel and computes grayscale luminance. Older `widthxheight:base64` data contains only grayscale samples and still loads, with identical grayscale values on the RGB outputs. Re-upload the original PNG to recover its color channels.

The editor may also store one `repeatGroups` entry with a set of `nodeIds` and an iteration `count` (1–64). Select nodes and choose **Repeat Selection**; the editor adds a `Repeat Index` node to the group. Wire its `index` or `normalized` output to numeric inputs, and use **Add to Repeat** to include more nodes. The runtime expands the group into indexed DAG copies and joins each geometry output in iteration order. Keep output sinks outside the group; outputs crossing the group boundary must be geometry.

The Spirograph node's **snap to full pattern** option rounds turns upward to a whole number, searches up to 100 turns for a closed radius ratio, then minimally adjusts one radius if needed. It uses evaluated input values, including values connected from other nodes, and makes the final sampled point exactly equal the first.

Schema version 1 is a clean break from LiteGraph JSON. Future schema changes require an explicit document migration and future node-contract changes increment `typeVersion`.
