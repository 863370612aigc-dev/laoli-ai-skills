#!/usr/bin/env python3
"""Validate Arch9 review records and their binding to the actual image files.

This script does NOT inspect image content, perspective, scale, people or aesthetics.
A passing result only means the asserted visual-review record is complete and current.
Requires Pillow and the adjacent validate_outputs.py.
Exit codes: 0 = record validation passed; 2 = invalid/missing/stale records or files.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from validate_outputs import EXPECTED, inspect_image
from audit_evidence import check_pair_binding, check_panel_bindings, check_night_framing

VIEWS = dict(zip(EXPECTED, ('front','left','right','front','left','right','front','grid_2x2','grid_3x3')))
BASE_CHECKS = ('identity_and_geometry','coherent_projection','layout_and_view','brand_text','repetitive_pattern_integrity')
WHITE_CHECKS = ('white_margins','lights_off_bright_inside','clean_new_materials')
OUTDOOR_CHECKS = ('paired_structure','site_foreground_logic','dry_matte_ground','natural_materials_vegetation','people_scale_realism_motion','clean_service_wear')
REQUIRED_PAIRS = {('01_white_front','04_outdoor_front'),('02_white_left','05_outdoor_left'),('03_white_right','06_outdoor_right'),('01_white_front','07_night'),('04_outdoor_front','07_night')}


def required_checks(image_id: str) -> tuple[str, ...]:
    keys = BASE_CHECKS
    if image_id.startswith(('01_','02_','03_')):
        keys += WHITE_CHECKS
    elif image_id.startswith(('04_','05_','06_','07_')):
        keys += OUTDOOR_CHECKS
        if image_id == '07_night': keys += ('true_night_no_moon','farther_than_day_front','expanded_night_context')
    elif image_id == '08_construction_grid':
        keys += ('four_distinct_stages','multiple_camera_directions','worker_truck_building_scale','no_operating_equipment','synthetic_not_real_record')
    else:
        keys += ('nine_distinct_relevant_details','details_match_parent_geometry')
    return keys


def _text(value) -> bool:
    return isinstance(value, str) and bool(value.strip())


def validate_review(file_report: dict, manifest: dict) -> dict:
    errors: list[str] = []
    if not isinstance(file_report, dict) or not isinstance(manifest, dict):
        raise ValueError('Both inputs must be JSON objects.')
    if file_report.get('file_checks_passed') is not True:
        errors.append('File checks have not passed.')
    if manifest.get('schema_version') != 2:
        errors.append('Unsupported review schema_version.')
    if manifest.get('mode') != 'generate_set':
        errors.append('Only generate_set runs can pass this delivery record check.')
    if manifest.get('skill_id') != 'artifact-template-arch9':
        errors.append('Wrong skill identity.')
    if not _text(manifest.get('geometry_revision')):
        errors.append('A geometry revision is required.')
    source_digest=file_report.get('reference_pixel_sha256')
    if not _text(source_digest) or manifest.get('reference_pixel_sha256') != source_digest:
        errors.append('Source image digest is missing or mismatched.')
    try:
        source_path=Path(file_report['reference_file']).resolve(strict=True)
        if inspect_image(source_path)[2] != source_digest:
            errors.append('Source image changed after file report.')
        output_dir=Path(file_report['output_directory']).resolve(strict=True)
    except (KeyError, TypeError, OSError, ValueError) as exc:
        errors.append(f'Cannot resolve actual files: {exc}')
        output_dir=None
    reported=file_report.get('items', [])
    if not isinstance(reported, list): reported=[]
    report_rows={row.get('id'): row for row in reported if isinstance(row, dict)}
    if len(reported)!=9 or set(report_rows)!=set(EXPECTED):
        errors.append('File report must contain the nine expected unique outputs.')
    rows=manifest.get('images', [])
    if not isinstance(rows, list): rows=[]
    reviews={row.get('id'): row for row in rows if isinstance(row, dict)}
    if len(rows)!=9 or set(reviews)!=set(EXPECTED):
        errors.append('Review must contain the nine expected unique outputs.')
    for image_id in EXPECTED:
        report=report_rows.get(image_id, {})
        row=reviews.get(image_id, {})
        if report.get('status')!='pass': errors.append(f'{image_id}: file result not pass.')
        digest=report.get('pixel_sha256')
        if not _text(digest) or row.get('pixel_sha256')!=digest:
            errors.append(f'{image_id}: review is not bound to current file-report pixels.')
        if output_dir is not None:
            try:
                filename=report['file']
                if not isinstance(filename,str) or Path(filename).name!=filename or '\\' in filename:
                    raise ValueError('Unsafe output filename.')
                image_path=(output_dir/filename).resolve(strict=True)
                if not image_path.is_relative_to(output_dir): raise ValueError('Image outside output directory.')
                if inspect_image(image_path)[2]!=digest:
                    errors.append(f'{image_id}: image changed after file report; recheck required.')
            except Exception as exc:
                errors.append(f'{image_id}: cannot verify actual file: {exc}')
        if row.get('geometry_revision')!=manifest.get('geometry_revision'):
            errors.append(f'{image_id}: geometry revision mismatch.')
        if row.get('observed_view')!=VIEWS[image_id]:
            errors.append(f'{image_id}: expected observed view {VIEWS[image_id]}.')
        if row.get('status')!='pass': errors.append(f'{image_id}: not visually reviewed as pass.')
        if not _text(row.get('observations')):
            errors.append(f'{image_id}: missing specific visual observations.')
        checks=row.get('checks', {})
        if not isinstance(checks,dict): checks={}
        for check in required_checks(image_id):
            if checks.get(check)!='pass': errors.append(f'{image_id}: unchecked or failed {check}.')
    pairs=manifest.get('pair_reviews', [])
    if not isinstance(pairs,list): pairs=[]
    seen=set()
    for pair in pairs:
        if not isinstance(pair,dict): errors.append('Invalid pair record.');continue
        ids=pair.get('ids')
        key=tuple(ids) if isinstance(ids,list) and len(ids)==2 and all(isinstance(x,str) for x in ids) else ()
        if key not in REQUIRED_PAIRS or key in seen: errors.append('Invalid or duplicate pair record.')
        seen.add(key)
        if key in REQUIRED_PAIRS:
            errors += check_pair_binding(pair, reviews, manifest.get('geometry_revision'))
            if key == ('04_outdoor_front','07_night'):
                errors += check_night_framing(pair, report_rows)
        if pair.get('status')!='pass' or not _text(pair.get('observations')):
            errors.append(f'Pair {key}: not actually reviewed with observations.')
        if key in {('01_white_front','04_outdoor_front'),('02_white_left','05_outdoor_left'),('03_white_right','06_outdoor_right')}:
            comp=pair.get('paired_composition',{})
            if not isinstance(comp,dict):comp={}
            if comp.get('status')!='pass' or comp.get('same_physical_side') is not True:
                errors.append(f'Pair {key}: same-side composition difference unreviewed.')
            for field in ('camera_or_framing_difference_observed','foreground_and_depth_observed','material_state_difference_observed'):
                if not _text(comp.get(field)):errors.append(f'Pair {key}: missing {field}.')
    if seen!=REQUIRED_PAIRS: errors.append('Missing required front/left/right/night pair reviews.')
    panels=manifest.get('construction_panels', [])
    if not isinstance(panels,list): panels=[]
    prows={row.get('id'):row for row in panels if isinstance(row,dict)}
    if len(panels)!=4 or set(prows)!={'08a','08b','08c','08d'}:
        errors.append('Four unique construction-panel reviews are required.')
    for panel_id in ('08a','08b','08c','08d'):
        row=prows.get(panel_id,{})
        if row.get('status')!='pass' or not _text(row.get('observations')):
            errors.append(f'{panel_id}: missing completed review.')
        if row.get('scale_check')!='pass' or row.get('projection_check')!='pass':
            errors.append(f'{panel_id}: scale or projection not reviewed.')
        if row.get('operating_equipment_present') is not False:
            errors.append(f'{panel_id}: equipment absence has not been confirmed.')
    first=prows.get('08a',{})
    if first.get('frame_erected') is not False:
        errors.append('08a: first stage must not have an erected main frame.')
    if first.get('materials_ready') is not True or first.get('workers_preparing') is not True or first.get('delivery_truck_present') is not True:
        errors.append('08a: materials, workers and delivery truck must all be confirmed.')
    allowed={'front','left','right','rear_left','rear_right','interior'}
    directions=[prows.get(i,{}).get('observed_view') for i in ('08b','08c','08d')]
    if any(d not in allowed for d in directions) or len(set(directions))<3:
        errors.append('08b–08d: need three genuinely different camera directions.')
    errors += check_panel_bindings(manifest, report_rows, output_dir)
    return {
        'schema_version':2,
        'scope':'review_record_completeness_and_current_pixel_binding_only',
        'image_semantics_checked_by_script':False,
        'geometry_truth_verified_by_script':False,
        'review_record_passed':not errors,
        'errors':errors,
        'limitation':'Passing validates recorded assertions, not their visual truth. An actual image reviewer must inspect every result and pair.',
    }


def main() -> int:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--file-report',type=Path,required=True)
    parser.add_argument('--run-manifest',type=Path,required=True)
    parser.add_argument('--report',type=Path,help='Optional new JSON report; never overwrite.')
    args=parser.parse_args()
    try:
        result=validate_review(json.loads(args.file_report.read_text(encoding='utf-8')),
                               json.loads(args.run_manifest.read_text(encoding='utf-8')))
        text=json.dumps(result,ensure_ascii=False,indent=2)
        if args.report:
            args.report.parent.mkdir(parents=True,exist_ok=True)
            with args.report.open('x',encoding='utf-8') as f:f.write(text+'\n')
        print(text)
        return 0 if result['review_record_passed'] else 2
    except Exception as exc:
        print(f'Record validation error: {exc}',file=sys.stderr)
        return 2

if __name__=='__main__':
    raise SystemExit(main())
