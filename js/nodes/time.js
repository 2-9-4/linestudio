function registerAnimationTimeNode() {
  function AnimationTimeNode() {
    addWidgetInputs(this, [
      { name: "fps", type: 0, widgetType: "number", default: 30, options: { min: 1, max: 240, step: 1 } },
      { name: "duration", type: 0, widgetType: "number", default: 1, options: { min: 0.01, max: 3600, step: 0.1 } },
      { name: "preview_frame", type: 0, widgetType: "number", default: 0, options: { min: 0, max: 999999, step: 1 } },
    ]);
    this.addOutput("seconds", 0);
    this.addOutput("frame", 0);
    this.addOutput("progress", 0);
    this.size = [190, 100];
  }

  AnimationTimeNode.title = "Time";

  AnimationTimeNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  AnimationTimeNode.prototype.onExecute = function () {
    var fps = Math.max(1, getWidgetInputValue(this, 0));
    var duration = Math.max(0.01, getWidgetInputValue(this, 1));
    var previewFrame = Math.max(0, Math.round(getWidgetInputValue(this, 2)));
    var totalFrames = Math.max(1, Math.round(duration * fps));
    var renderContext = window.__shadeRenderContext || null;

    var frame = previewFrame;
    var seconds = previewFrame / fps;
    var progress = totalFrames > 1 ? previewFrame / (totalFrames - 1) : 0;

    if (renderContext && renderContext.active) {
      if (renderContext.fps != null) fps = Math.max(1, renderContext.fps);
      if (renderContext.durationSeconds != null) duration = Math.max(0.01, renderContext.durationSeconds);
      totalFrames = Math.max(1, renderContext.frameCount != null ? renderContext.frameCount : Math.round(duration * fps));
      frame = renderContext.frame != null ? renderContext.frame : frame;
      seconds = renderContext.timeSeconds != null ? renderContext.timeSeconds : (frame / fps);
      progress = renderContext.progress != null
        ? renderContext.progress
        : (totalFrames > 1 ? frame / (totalFrames - 1) : 0);
    }

    this.setOutputData(0, seconds);
    this.setOutputData(1, frame);
    this.setOutputData(2, progress);
  };

  LiteGraph.registerNodeType("util/Time", AnimationTimeNode);
}
