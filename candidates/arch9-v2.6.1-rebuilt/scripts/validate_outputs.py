#!/usr/bin/env python3
"""Check nine independent outputs, fixed 16:9, integrity and duplicates; never edit images.

Requires Pillow. Visual identity, viewpoint and aesthetic inspection remain manual.
Exit status: 0 = file checks pass; 2 = missing/invalid outputs or a runtime error.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
from pathlib import Path

try:
    from PIL import Image, ImageOps
except ImportError:
    print('Pillow is required: install it in your current Python environment.', file=sys.stderr)
    raise SystemExit(2)

EXPECTED = (
    '01_white_front', '02_white_left', '03_white_right',
    '04_outdoor_front', '05_outdoor_left', '06_outdoor_right',
    '07_night', '08_construction_grid', '09_detail_grid',
)
EXTENSIONS = {'.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff'}


def inspect_image(path: Path) -> tuple[int, int, str]:
    """Verify decoding, then hash normalized pixel content to detect exact copies."""
    with Image.open(path) as raw:
        if getattr(raw, 'n_frames', 1) != 1:
            raise ValueError('Animated/multipage files are not independent still-image deliverables.')
        raw.verify()
    with Image.open(path) as raw:
        image = ImageOps.exif_transpose(raw).convert('RGBA')
        image.load()
        width, height = image.size
        digest = hashlib.sha256()
        digest.update(f'{width}x{height}:RGBA:'.encode())
        digest.update(image.tobytes())
    if min(width, height) <= 0:
        raise ValueError('Image dimensions must be positive.')
    return width, height, digest.hexdigest()


def parse_aspect_ratio(value: str) -> tuple[int, int]:
    """Parse an explicit positive integer W:H ratio; default is 16:9, not source."""
    try:
        parts = value.split(':')
        if len(parts) != 2:
            raise ValueError
        numerator, denominator = (int(part) for part in parts)
        if numerator <= 0 or denominator <= 0:
            raise ValueError
        return numerator, denominator
    except (ValueError, TypeError):
        raise argparse.ArgumentTypeError('Aspect ratio must be positive integers W:H, e.g. 16:9.') from None


def validate(reference: Path, output_dir: Path, tolerance_px: float = 0.0,
             target_ratio: tuple[int, int] = (16, 9)) -> dict:
    if not math.isfinite(tolerance_px) or tolerance_px < 0:
        raise ValueError('Aspect tolerance must be finite and non-negative.')
    numerator, denominator = target_ratio
    if numerator <= 0 or denominator <= 0:
        raise ValueError('Target aspect ratio must be positive.')
    reference = reference.expanduser().resolve(strict=True)
    output_dir = output_dir.expanduser().resolve(strict=True)
    if not output_dir.is_dir():
        raise ValueError('Output path must be a directory.')
    rw, rh, reference_digest = inspect_image(reference)
    files = sorted(path for path in output_dir.iterdir()
                   if path.is_file() and path.suffix.lower() in EXTENSIONS)
    rows = []
    errors = []
    digests: dict[str, str] = {}
    used = set()
    for stem in EXPECTED:
        matches = [path for path in files if path.stem == stem]
        if not matches:
            rows.append({'id': stem, 'status': 'missing'})
            errors.append(f'Missing: {stem}')
            continue
        used.update(matches)
        if len(matches) != 1:
            rows.append({'id': stem, 'status': 'ambiguous',
                         'files': [path.name for path in matches]})
            errors.append(f'Multiple files for: {stem}')
            continue
        path = matches[0]
        try:
            width, height, digest = inspect_image(path)
            cross_difference = abs(width * denominator - height * numerator)
            delta_width = cross_difference / denominator
            delta_height = cross_difference / numerator
            deviation_px = min(delta_width, delta_height)
            ratio_ok = deviation_px <= tolerance_px + 1e-9
            row = {
                'id': stem, 'file': path.name, 'pixels': [width, height],
                'aspect_ratio': width / height,
                'aspect_deviation_px': round(deviation_px, 6),
                'aspect_ok': ratio_ok, 'pixel_sha256': digest,
                'status': 'pass' if ratio_ok else 'aspect_mismatch',
            }
            if not ratio_ok:
                errors.append(f'Aspect mismatch: {path.name}')
            if digest == reference_digest:
                row['status'] = 'unchanged_reference'
                errors.append(f'Unmodified source copied as output: {path.name}')
            if digest in digests:
                row['status'] = 'duplicate'
                row['duplicate_of'] = digests[digest]
                errors.append(f'Exact image duplicate: {path.name} / {digests[digest]}')
            else:
                digests[digest] = path.name
            rows.append(row)
        except Exception as exc:
            rows.append({'id': stem, 'file': path.name, 'status': 'invalid',
                         'error': str(exc)})
            errors.append(f'Cannot decode {path.name}: {exc}')
    extra = [path.name for path in output_dir.iterdir() if path not in used]
    if extra:
        errors.append('Unexpected files/directories in final output directory: ' + ', '.join(sorted(extra)))
    return {
        'schema_version': 2,
        'scope': 'file_integrity_aspect_ratio_exact_duplicates_only',
        'visual_review': 'required_not_performed_by_this_script',
        'reference_pixels': [rw, rh],
        'reference_pixel_sha256': reference_digest,
        'reference_file': str(reference),
        'output_directory': str(output_dir),
        'output_sizes': sorted({tuple(r['pixels']) for r in rows if 'pixels' in r}),
        'warnings': ([] if len({tuple(r['pixels']) for r in rows if 'pixels' in r}) <= 1
                     else ['Mixed output pixel sizes: review consistency; do not stretch or claim native upscaling.']),
        'target_aspect_ratio': numerator / denominator,
        'target_aspect_label': f'{numerator}:{denominator}',
        'reference_used_as_ratio_target': False,
        'tolerance_px': tolerance_px,
        'expected_count': len(EXPECTED),
        'actual_image_count': len(files),
        'file_checks_passed': not errors,
        'errors': errors,
        'items': rows,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reference', type=Path, required=True)
    parser.add_argument('--output-dir', type=Path, required=True)
    parser.add_argument('--report', type=Path,
                        help='Optional JSON report; existing files are not overwritten.')
    parser.add_argument('--aspect-tolerance-px', type=float, default=0.0,
                        help='Default 0 means exact final canvas ratio; never stretch subjects.')
    parser.add_argument('--aspect-ratio', type=parse_aspect_ratio, default=(16, 9),
                        help='Default 16:9. Change only for an explicit user override.')
    args = parser.parse_args()
    try:
        report = validate(args.reference, args.output_dir, args.aspect_tolerance_px, args.aspect_ratio)
        text = json.dumps(report, ensure_ascii=False, indent=2)
        if args.report:
            args.report.parent.mkdir(parents=True, exist_ok=True)
            with args.report.open('x', encoding='utf-8') as handle:
                handle.write(text + '\n')
        print(text)
        return 0 if report['file_checks_passed'] else 2
    except Exception as exc:
        print(f'Validation error: {exc}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
