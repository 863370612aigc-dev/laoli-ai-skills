#!/usr/bin/env python3
"""Create a white-layout plan before generation; optionally estimate source detail.

Numeric specification only. This does not generate images, infer architecture,
segment a subject, or prove that a future image will honor the plan. Requires
Pillow only for optional actual source measurements.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from pathlib import Path


def signature(plan: dict) -> str:
    data = {k: v for k, v in plan.items() if k != 'plan_sha256'}
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True,
                                    separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def build_plan(size: tuple[int, int] = (1920, 1080)) -> dict:
    w, h = size
    if any(type(v) is not int or v <= 0 for v in size) or w * 9 != h * 16:
        raise ValueError('Output must be positive integer dimensions at exactly 16:9.')
    if w * h > 100_000_000:
        raise ValueError('Output canvas exceeds the working pixel safety limit.')
    p = {'schema_version': 1, 'kind': 'white_layout_plan', 'output_size': [w, h],
         'target_top_px': h / 4, 'target_subject_height_px': h / 2,
         'target_bottom_px': h / 4, 'target_subject_y_band': [h / 4, h * 3 / 4],
         'max_subject_width_px': w * .9, 'rounding_tolerance_px': 1,
         'resize_policy': 'uniform_scale_translate_antialiased_no_default_upscale',
         'status': 'planned_not_image_verified',
         'limitation': 'Targets only. Actual complete subject bounds must be reviewed after generation.'}
    p['plan_sha256'] = signature(p)
    return p


def validate_plan(p: dict) -> list[str]:
    errors = []
    try:
        if not isinstance(p, dict): return ['Plan must be an object.']
        if p.get('plan_sha256') != signature(p): errors.append('Layout plan checksum mismatch.')
        expected = build_plan(tuple(p['output_size']))
        for key in ('schema_version', 'kind', 'target_top_px', 'target_subject_height_px',
                    'target_bottom_px', 'target_subject_y_band', 'max_subject_width_px',
                    'rounding_tolerance_px', 'resize_policy', 'status'):
            if p.get(key) != expected[key]: errors.append('Invalid plan field: ' + key)
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        errors.append('Invalid layout plan: ' + str(exc))
    return errors


def estimate_sampling(source_size: tuple[int, int], box: tuple[float, float, float, float],
                      plan: dict, feature_diameter_px: float | None = None) -> dict:
    errors = validate_plan(plan)
    if errors: raise ValueError('; '.join(errors))
    sw, sh = source_size
    if len(box) != 4 or not all(not isinstance(v, bool) and isinstance(v, (int, float)) and math.isfinite(v) for v in box):
        raise ValueError('Supply four finite subject-box coordinates.')
    x0, y0, x1, y1 = box
    if not (0 <= x0 < x1 <= sw and 0 <= y0 < y1 <= sh):
        raise ValueError('Complete source-subject box must be within the oriented source.')
    scale = min(plan['target_subject_height_px'] / (y1-y0),
                plan['max_subject_width_px'] / (x1-x0))
    projected = None
    risk = 'not_measured'
    if feature_diameter_px is not None:
        if isinstance(feature_diameter_px,bool) or not isinstance(feature_diameter_px,(int,float)): raise ValueError('Feature diameter must be numeric, not boolean.')
        if not math.isfinite(feature_diameter_px) or feature_diameter_px <= 0:
            raise ValueError('Feature diameter must be positive and finite.')
        projected = scale * feature_diameter_px
        risk = 'undersampling_risk' if projected < 2 else ('inspect_carefully' if projected < 4 else 'inspect_normally')
    return {'source_size': [sw, sh], 'subject_box': list(box), 'uniform_scale_estimate': scale,
            'feature_diameter_source_px': feature_diameter_px,
            'feature_diameter_final_px_estimate': projected, 'risk': risk,
            'basis': 'Planning estimate from a supplied box/measurement, not actual output analysis.',
            'limitation': '2px/4px are conservative workflow heuristics, not a sharpness or aliasing guarantee; pitch, tilt, contrast and filtering also matter.'}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--width', type=int, default=1920)
    parser.add_argument('--height', type=int, default=1080)
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--source', type=Path)
    parser.add_argument('--subject-box', type=float, nargs=4)
    parser.add_argument('--feature-diameter-px', type=float)
    a = parser.parse_args()
    try:
        if a.report.exists(): raise ValueError('Plan already exists; use a new revision, never overwrite.')
        p = build_plan((a.width, a.height))
        if a.source is not None:
            from validate_outputs import inspect_image
            if a.subject_box is None: raise ValueError('A reviewed/estimated subject box is required with --source.')
            w, h, digest = inspect_image(a.source)
            p['sampling_estimate'] = estimate_sampling((w,h), tuple(a.subject_box), p, a.feature_diameter_px)
            p['sampling_source_file'] = str(a.source.resolve(strict=True))
            p['sampling_source_pixel_sha256'] = digest
            p['plan_sha256'] = signature(p)
        elif a.subject_box is not None or a.feature_diameter_px is not None:
            raise ValueError('Source measurements require --source and --subject-box.')
        a.report.parent.mkdir(parents=True, exist_ok=True)
        text = json.dumps(p, ensure_ascii=False, indent=2, allow_nan=False)
        with a.report.open('x', encoding='utf-8') as f: f.write(text+'\n')
        print(text)
        return 0
    except (OSError, ValueError, TypeError) as exc:
        parser.exit(2, f'Plan error: {exc}\n')

if __name__ == '__main__': raise SystemExit(main())
