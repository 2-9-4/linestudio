function registerRerouteNode() {
  function RerouteNode() {
    this.addInput("in", 0);
    this.addOutput("out", 0);
    this.size = [80, 26];
  }

  RerouteNode.title = "Reroute";

  RerouteNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    out[0] = is_input ? this.pos[0] : this.pos[0] + this.size[0];
    out[1] = this.pos[1] + this.size[1] * 0.5;
    return out;
  };

  RerouteNode.prototype.onExecute = function () {
    this.setOutputData(0, this.getInputData(0));
  };

  LiteGraph.registerNodeType("util/Reroute", RerouteNode);
}
