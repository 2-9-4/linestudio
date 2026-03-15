// Count node — displays cell count, passes cells through

function registerCountNode() {
  function CountNode() {
    this.addInput("cells", 0);
    this.addOutput("cells", 0);
    this.size = [140, 60];
    this._count = 0;
  }

  CountNode.title = "Count";

  CountNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    out[0] = is_input ? this.pos[0] : this.pos[0] + this.size[0];
    out[1] = this.pos[1] + this.size[1] * 0.5;
    return out;
  };

  CountNode.prototype.onExecute = function () {
    var cells = this.getInputData(0);
    this._count = (cells && Array.isArray(cells)) ? cells.length : 0;
    this.setOutputData(0, cells || []);
  };

  CountNode.prototype.onDrawForeground = function (ctx) {
    ctx.save();
    ctx.font = "bold 22px monospace";
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(this._count), this.size[0] * 0.5, this.size[1] * 0.5);
    ctx.restore();
  };

  LiteGraph.registerNodeType("util/Count", CountNode);
}
