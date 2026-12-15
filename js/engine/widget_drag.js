// Blender-style drag scrubbing for number widgets.
// Click+drag horizontally to scrub value proportional to range.
// Scroll wheel to increment/decrement by step.
// Quick click (< 200ms, no drag) opens text prompt as usual.

(function () {
  "use strict";

  var _origProcessNodeWidgets = LGraphCanvas.prototype.processNodeWidgets;

  // Track drag state per canvas instance via a WeakMap
  var dragState = new WeakMap();

  function getDrag(canvas) {
    var s = dragState.get(canvas);
    if (!s) {
      s = { active: false, startX: 0, startValue: 0, widget: null, node: null };
      dragState.set(canvas, s);
    }
    return s;
  }

  LGraphCanvas.prototype.processNodeWidgets = function (node, pos, event, active_widget) {
    if (!node || !node.widgets || !node.widgets.length) {
      return _origProcessNodeWidgets.call(this, node, pos, event, active_widget);
    }

    var drag = getDrag(this);
    var x = pos[0] - node.pos[0];
    var y = pos[1] - node.pos[1];
    var width = node.size[0];

    // Find which widget is hit
    var hitWidget = active_widget || null;
    if (!hitWidget) {
      for (var i = 0; i < node.widgets.length; i++) {
        var w = node.widgets[i];
        if (!w || w.disabled) continue;
        var wh = w.computeSize ? w.computeSize(width)[1] : LiteGraph.NODE_WIDGET_HEIGHT;
        var ww = w.width || width;
        if (x >= 6 && x <= ww - 12 && y >= w.last_y && y <= w.last_y + wh && w.last_y !== undefined) {
          hitWidget = w;
          break;
        }
      }
    }

    // Only intercept number widgets
    if (!hitWidget || hitWidget.type !== "number") {
      return _origProcessNodeWidgets.call(this, node, pos, event, active_widget);
    }

    var w = hitWidget;
    var ww = w.width || width;
    var evType = event.type;
    var isDown = evType === LiteGraph.pointerevents_method + "down";
    var isMove = evType === LiteGraph.pointerevents_method + "move";
    var isUp = evType === LiteGraph.pointerevents_method + "up";

    if (isDown) {
      // Start potential drag
      drag.active = true;
      drag.startX = event.clientX;
      drag.startValue = w.value;
      drag.widget = w;
      drag.node = node;
      drag.dragged = false;
      this.dirty_canvas = true;
      return w;
    }

    if (isMove && drag.active && drag.widget === w) {
      var dx = event.clientX - drag.startX;
      // Only start scrubbing after a small dead zone (3px)
      if (Math.abs(dx) > 3) {
        drag.dragged = true;
      }
      if (drag.dragged) {
        var range = (w.options.max != null && w.options.min != null)
          ? (w.options.max - w.options.min) : 100;
        // Full widget width in screen pixels maps to full range
        var screenWidth = ww * this.ds.scale;
        var sensitivity = range / Math.max(50, screenWidth);
        // Shift+drag for finer adjustment
        if (event.shiftKey) {
          sensitivity *= 0.1;  // 10x finer control
        }
        var old = w.value;
        w.value = drag.startValue + dx * sensitivity;
        // Snap to step
        var step = w.options.step || 1;
        w.value = Math.round(w.value / step) * step;
        // Dynamic range expansion: if value goes outside min/max, expand the range
        var hasMin = w.options.min != null;
        var hasMax = w.options.max != null;
        if (hasMin && w.value < w.options.min) {
          w.options.min = w.value;
        }
        if (hasMax && w.value > w.options.max) {
          w.options.max = w.value;
        }
        // Round to avoid float noise
        w.value = parseFloat(w.value.toFixed(6));
        if (old !== w.value) {
          if (node.onWidgetChanged) node.onWidgetChanged(w.name, w.value, old, w);
          if (w.callback) w.callback(w.value, this, node, pos, event);
          node.graph._version++;
        }
      }
      this.dirty_canvas = true;
      return w;
    }

    if (isUp && drag.active && drag.widget === w) {
      var wasDragged = drag.dragged;
      drag.active = false;
      drag.widget = null;
      drag.node = null;

      if (!wasDragged) {
        // Quick click — check for arrow buttons or open prompt
        var delta = x < 40 ? -1 : x > ww - 40 ? 1 : 0;
        if (delta !== 0) {
          var old = w.value;
          w.value += delta * (w.options.step || 1);
          if (w.options.min != null && w.value < w.options.min) w.value = w.options.min;
          if (w.options.max != null && w.value > w.options.max) w.value = w.options.max;
          w.value = parseFloat(w.value.toFixed(6));
          if (old !== w.value) {
            if (node.onWidgetChanged) node.onWidgetChanged(w.name, w.value, old, w);
            if (w.callback) w.callback(w.value, this, node, pos, event);
            node.graph._version++;
          }
        } else {
          // Open text prompt for precise input
          this.prompt("Value", w.value, function (v) {
            if (/^[0-9+\-*/()\s]+|\d+\.\d+$/.test(v)) {
              try { v = eval(v); } catch (e) { }
            }
            var old = this.value;
            this.value = Number(v);
            if (w.options.min != null && this.value < w.options.min) this.value = w.options.min;
            if (w.options.max != null && this.value > w.options.max) this.value = w.options.max;
            if (old !== this.value) {
              if (node.onWidgetChanged) node.onWidgetChanged(this.name, this.value, old, this);
              if (this.callback) this.callback(this.value, null, node, pos, event);
              node.graph._version++;
            }
          }.bind(w), event);
        }
      }
      this.dirty_canvas = true;
      return w;
    }

    // Fall through for unhandled events
    return _origProcessNodeWidgets.call(this, node, pos, event, active_widget);
  };

  // --- Mouse wheel on number widgets ---
  // LiteGraph's processMouseWheel doesn't handle widgets, so we hook in.
  var _origWheel = LGraphCanvas.prototype.processMouseWheel;

  LGraphCanvas.prototype.processMouseWheel = function (e) {
    if (!this.graph) return _origWheel.call(this, e);

    // Check if mouse is over a node widget
    var node = this.graph.getNodeOnPos(
      this.graph_mouse[0], this.graph_mouse[1], this.visible_nodes
    );
    if (node && node.widgets && node.widgets.length) {
      var x = this.graph_mouse[0] - node.pos[0];
      var y = this.graph_mouse[1] - node.pos[1];
      var width = node.size[0];
      for (var i = 0; i < node.widgets.length; i++) {
        var w = node.widgets[i];
        if (!w || w.disabled || w.type !== "number") continue;
        var wh = w.computeSize ? w.computeSize(width)[1] : LiteGraph.NODE_WIDGET_HEIGHT;
        var ww = w.width || width;
        if (x >= 6 && x <= ww - 12 && y >= w.last_y && y <= w.last_y + wh && w.last_y !== undefined) {
          // Scroll on this widget
          e.preventDefault();
          e.stopPropagation();
          var delta = e.wheelDeltaY != null ? e.wheelDeltaY : -e.detail * 60;
          var dir = delta > 0 ? 1 : -1;
          var old = w.value;
          w.value += dir * (w.options.step || 1);
          if (w.options.min != null && w.value < w.options.min) w.value = w.options.min;
          if (w.options.max != null && w.value > w.options.max) w.value = w.options.max;
          w.value = parseFloat(w.value.toFixed(6));
          if (old !== w.value) {
            if (node.onWidgetChanged) node.onWidgetChanged(w.name, w.value, old, w);
            if (w.callback) w.callback(w.value, this, node, null, e);
            node.graph._version++;
          }
          this.dirty_canvas = true;
          return;
        }
      }
    }
    return _origWheel.call(this, e);
  };
})();
