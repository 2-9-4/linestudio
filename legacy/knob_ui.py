#!/usr/bin/env python3
"""Interactive UI for scripts with argparse-style CLI knobs."""

from __future__ import annotations

import argparse
import ast
from dataclasses import dataclass
import json
import os
import math
from pathlib import Path
import subprocess
import sys
import tempfile
from typing import Any

try:
    import gradio as gr
except ImportError:
    sys.exit(
        "This script requires gradio. Install with: pip install gradio\n"
        "Then rerun: python3 knob_ui.py --script path/to/script.py"
    )


@dataclass
class ArgSpec:
    flags: list[str]
    dest: str
    action: str | None
    arg_type: str
    default: Any
    choices: list[Any] | None
    help: str | None


def literal_eval(node: ast.AST) -> Any:
    try:
        return ast.literal_eval(node)
    except Exception:
        return None


def parse_arg_specs(script_path: Path) -> list[ArgSpec]:
    source = script_path.read_text(encoding="utf-8")
    tree = ast.parse(source, filename=str(script_path))
    specs: list[ArgSpec] = []

    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        if not isinstance(node.func, ast.Attribute):
            continue
        if node.func.attr != "add_argument":
            continue

        flags: list[str] = []
        for arg in node.args:
            if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                flags.append(arg.value)

        if not any(flag.startswith("-") for flag in flags):
            continue

        kwargs = {kw.arg: kw.value for kw in node.keywords if kw.arg}
        default = literal_eval(kwargs["default"]) if "default" in kwargs else None
        help_text = literal_eval(kwargs["help"]) if "help" in kwargs else None
        choices = literal_eval(kwargs["choices"]) if "choices" in kwargs else None
        action = literal_eval(kwargs["action"]) if "action" in kwargs else None

        arg_type = "str"
        if action in ("store_true", "store_false"):
            arg_type = "bool"
        elif "type" in kwargs:
            type_node = kwargs["type"]
            if isinstance(type_node, ast.Name):
                if type_node.id in ("int", "float", "str"):
                    arg_type = type_node.id

        dest = None
        if "dest" in kwargs:
            dest = literal_eval(kwargs["dest"])
        if not dest:
            for flag in flags:
                if flag.startswith("--"):
                    dest = flag.lstrip("-").replace("-", "_")
                    break
        if not dest:
            continue

        specs.append(
            ArgSpec(
                flags=flags,
                dest=dest,
                action=action,
                arg_type=arg_type,
                default=default,
                choices=list(choices) if isinstance(choices, (list, tuple)) else None,
                help=str(help_text) if help_text is not None else None,
            )
        )

    # Keep stable order
    return specs


def pick_flag(flags: list[str]) -> str:
    for flag in flags:
        if flag.startswith("--"):
            return flag
    return flags[0]


def numeric_bounds(spec: ArgSpec, is_int: bool) -> tuple[float, float]:
    if "angle" in spec.dest or (spec.help and "degree" in spec.help.lower()):
        return (0.0, 360.0)

    try:
        v = float(spec.default)
    except Exception:
        v = 0.0
    if v >= 0:
        min_v = 0.0
        max_v = max(1.0, v * 4.0 if v > 1 else 4.0)
    else:
        min_v = v * 2.0
        max_v = abs(v) * 2.0
    if is_int:
        min_v = math_floor(min_v)
        max_v = max(10.0, math_floor(max_v))
    return (min_v, max_v)


def math_floor(value: float) -> float:
    return float(int(math.floor(value)))


def group_key(dest: str, prefixes: set[str]) -> str:
    if dest in prefixes:
        return dest
    if "_" in dest:
        prefix = dest.split("_", 1)[0]
        if prefix in prefixes:
            return prefix
    return "general"


def build_ui(script_path: Path, settings: dict[str, Any] | None) -> None:
    specs = parse_arg_specs(script_path)
    if not specs:
        raise RuntimeError("No argparse-style options found in script.")

    output_flag = None
    controls: list[Any] = []
    arg_order: list[ArgSpec] = []
    numeric_links: list[tuple[gr.Slider, gr.Number]] = []
    saved_args = settings.get("args", {}) if settings else {}

    css = """
    html, body, .gradio-container { height: 100%; }
    #knob-root { height: 100%; display: flex; flex-direction: column; gap: 10px; }
    #knob-header { flex: 0 0 auto; display: flex; flex-direction: column; gap: 8px; }
    #knob-header .gradio-row { flex-wrap: wrap; gap: 8px 12px; }
    #knob-main { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: 1fr 1fr; column-gap: 16px; width: 100%; align-items: start; }
    #knob-main > .gradio-column { min-height: 0; }
    #knob-controls { overflow-y: auto; overflow-x: hidden; padding-right: 10px; min-width: 0; height: 100%; }
    #knob-preview { overflow-y: auto; overflow-x: hidden; min-width: 0; height: 100%; }
    #knob-preview svg, #knob-preview img { width: 100%; height: auto; max-width: 100%; }
    .knob-row { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: flex-start; }
    .knob-col { flex: 1 1 320px; min-width: 260px; max-width: 520px; width: 0; }
    #knob-controls label { white-space: normal; }
    """
    with gr.Blocks(title="Knob UI", css=css) as demo:
        with gr.Column(elem_id="knob-root"):
            with gr.Group(elem_id="knob-header"):
                gr.Markdown(f"**Script:** `{script_path}`")

                with gr.Row():
                    run_btn = gr.Button("Run")
                    auto_run = gr.Checkbox(label="Auto-run on change", value=False)
                    settings_path = gr.Textbox(
                        label="Settings file",
                        value=settings.get("settings_path", "knob_ui_settings.json")
                        if settings
                        else "knob_ui_settings.json",
                    )
                    save_btn = gr.Button("Save settings")
                    svg_path = gr.Textbox(
                        label="SVG file",
                        value="knob_ui_output.svg",
                    )
                    save_svg_btn = gr.Button("Save SVG")

            with gr.Row(elem_id="knob-main"):
                with gr.Column(scale=1, min_width=320, elem_id="knob-controls"):
                    visible_specs: list[ArgSpec] = []
                    for spec in specs:
                        if spec.dest == "output":
                            output_flag = pick_flag(spec.flags)
                            continue
                        visible_specs.append(spec)

                    prefix_counts: dict[str, int] = {}
                    for spec in visible_specs:
                        if "_" in spec.dest:
                            prefix = spec.dest.split("_", 1)[0]
                            prefix_counts[prefix] = prefix_counts.get(prefix, 0) + 1
                    prefixes = {prefix for prefix, count in prefix_counts.items() if count > 1}
                    grouped: dict[str, list[ArgSpec]] = {}
                    group_order: list[str] = []
                    for spec in visible_specs:
                        key = group_key(spec.dest, prefixes)
                        if key not in grouped:
                            grouped[key] = []
                            group_order.append(key)
                        grouped[key].append(spec)

                    def make_control(spec: ArgSpec) -> gr.Component:
                        init_value = saved_args.get(spec.dest, spec.default)
                        label = f"{spec.dest}"
                        if spec.default is not None:
                            label += f" (default={spec.default})"
                        if spec.help:
                            label += f" — {spec.help}"

                        if spec.choices is not None:
                            if len(spec.choices) == 0:
                                return gr.Textbox(value=init_value or "", label=label)
                            return gr.Radio(
                                choices=spec.choices,
                                value=init_value
                                if init_value in spec.choices
                                else spec.choices[0],
                                label=label,
                            )
                        if spec.arg_type == "bool":
                            return gr.Checkbox(value=bool(init_value), label=label)
                        if spec.arg_type in ("int", "float"):
                            with gr.Row():
                                number = gr.Number(
                                    value=init_value,
                                    label=label,
                                    precision=0 if spec.arg_type == "int" else None,
                                )
                                if init_value is not None:
                                    min_v, max_v = numeric_bounds(
                                        spec, spec.arg_type == "int"
                                    )
                                    slider = gr.Slider(
                                        minimum=min_v,
                                        maximum=max_v,
                                        value=init_value,
                                        step=1 if spec.arg_type == "int" else 0.01,
                                        label=f"{spec.dest} range",
                                    )
                                    numeric_links.append((slider, number))
                            return number
                        return gr.Textbox(value=init_value or "", label=label)

                    for idx, group in enumerate(group_order):
                        specs_in_group = grouped[group]
                        label = f"{group} settings" if group != "general" else "general"
                        with gr.Accordion(label, open=(idx == 0)):
                            columns: list[list[ArgSpec]] = [[], [], []]
                            for i, spec in enumerate(specs_in_group):
                                columns[i % len(columns)].append(spec)
                            with gr.Row(elem_classes="knob-row"):
                                for col_specs in columns:
                                    if not col_specs:
                                        continue
                                    with gr.Column(elem_classes="knob-col"):
                                        for spec in col_specs:
                                            comp = make_control(spec)
                                            if comp is None:
                                                continue
                                            controls.append(comp)
                                            arg_order.append(spec)

                    log_out = gr.Textbox(label="Logs", interactive=False, lines=6)

                with gr.Column(scale=1, min_width=320, elem_id="knob-preview"):
                    svg_out = gr.HTML()

        def run(*values: Any) -> tuple[str, str]:
            tmp_svg = Path(tempfile.gettempdir()) / "knob_ui_output.svg"
            cmd = [sys.executable, str(script_path)]

            for spec, value in zip(arg_order, values):
                flag = pick_flag(spec.flags)

                if spec.arg_type == "bool":
                    if value:
                        cmd.append(flag)
                    continue

                if value is None or value == "":
                    continue

                cmd.append(flag)
                cmd.append(str(value))

            if output_flag:
                cmd.extend([output_flag, str(tmp_svg)])

            proc = subprocess.run(cmd, capture_output=True, text=True)
            log = proc.stdout + ("\n" + proc.stderr if proc.stderr else "")
            if proc.returncode != 0:
                return ("", log.strip())

            if not tmp_svg.exists():
                return ("", (log + "\nMissing SVG output.").strip())

            svg_text = tmp_svg.read_text(encoding="utf-8")
            return (svg_text, log.strip())

        def save_svg(path: str) -> str:
            if not path:
                return "Missing SVG file path."
            tmp_svg = Path(tempfile.gettempdir()) / "knob_ui_output.svg"
            if not tmp_svg.exists():
                return "No SVG output found. Run the script first."
            target = Path(path)
            target.write_text(tmp_svg.read_text(encoding="utf-8"), encoding="utf-8")
            return f"Saved SVG to {target}"

        def run_if_auto(*values: Any) -> tuple[Any, Any]:
            *vals, auto = values
            if not auto:
                return gr.update(), gr.update()
            return run(*vals)

        def save_settings(*values: Any) -> str:
            *vals, path = values
            if not path:
                return "Missing settings file path."
            data = {
                "script": str(script_path),
                "args": {spec.dest: value for spec, value in zip(arg_order, vals)},
            }
            Path(path).write_text(json.dumps(data, indent=2), encoding="utf-8")
            return f"Saved settings to {path}"

        run_btn.click(run, inputs=controls, outputs=[svg_out, log_out])
        for control in controls:
            if isinstance(control, gr.Slider):
                control.release(
                    run_if_auto,
                    inputs=controls + [auto_run],
                    outputs=[svg_out, log_out],
                )
            else:
                control.change(
                    run_if_auto,
                    inputs=controls + [auto_run],
                    outputs=[svg_out, log_out],
                )
        def sync_number_from_slider(slider_val: Any, number_val: Any) -> Any:
            try:
                if number_val is not None and abs(float(slider_val) - float(number_val)) < 1e-9:
                    return gr.update()
            except Exception:
                pass
            return slider_val

        def sync_slider_from_number(number_val: Any, slider_val: Any) -> Any:
            try:
                if slider_val is not None and abs(float(number_val) - float(slider_val)) < 1e-9:
                    return gr.update()
            except Exception:
                pass
            return number_val

        for slider, number in numeric_links:
            slider.release(
                sync_number_from_slider, inputs=[slider, number], outputs=number
            )
            number.change(sync_slider_from_number, inputs=[number, slider], outputs=slider)
        save_btn.click(
            save_settings, inputs=controls + [settings_path], outputs=log_out
        )
        save_svg_btn.click(save_svg, inputs=svg_path, outputs=log_out)

    demo.launch()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="UI for argparse-driven SVG scripts.")
    parser.add_argument("--script", type=Path, required=True)
    parser.add_argument(
        "--settings",
        type=Path,
        default=None,
        help="JSON settings file saved by this UI.",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    script_path = args.script.resolve()
    if not script_path.exists():
        raise FileNotFoundError(script_path)
    settings_data = None
    if args.settings:
        if args.settings.exists():
            raw = args.settings.read_text(encoding="utf-8")
            settings_data = json.loads(raw)
            settings_data["settings_path"] = str(args.settings)
            if (
                isinstance(settings_data, dict)
                and "script" in settings_data
                and Path(settings_data["script"]).resolve() != script_path
            ):
                print("Warning: settings file was saved for a different script.")
        else:
            raise FileNotFoundError(args.settings)
    build_ui(script_path, settings_data)


if __name__ == "__main__":
    main()
