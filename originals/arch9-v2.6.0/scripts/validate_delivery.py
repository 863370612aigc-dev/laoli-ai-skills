#!/usr/bin/env python3
"""Fail-closed DELIVERY RECORD gate. This is not an automatic vision judge.

Checks existing file/review validators, source-analysis record, supported
F/L/R camera plan, explicit view evidence and deterministic white-layout receipts.
It cannot make a chat host execute the workflow, or verify a reviewer's claims.
"""
from __future__ import annotations
import argparse
import json
import sys
from pathlib import Path
from validate_outputs import validate
from validate_run import validate_review, VIEWS
from prepare_white_canvas import verify_receipt
from plan_white_layout import validate_plan
from audit_evidence import valid_text, check_view_landmarks


def preflight_errors(analysis: dict, reference_digest: str) -> list[str]:
    errors=[]
    if not isinstance(analysis,dict): return ['Source analysis must be an object.']
    if analysis.get('schema_version')!=2: errors.append('Unsupported source-analysis schema.')
    if analysis.get('reference_pixel_sha256')!=reference_digest: errors.append('Source analysis is stale or missing.')
    if analysis.get('status')!='reviewed': errors.append('Source analysis was not reviewed.')
    if not analysis.get('geometry_revision'): errors.append('No fixed geometry revision.')
    faces=analysis.get('faces',{})
    if not isinstance(faces,dict): faces={}
    for face in ('F','L','R'):
        row=faces.get(face,{})
        if not isinstance(row,dict): row={}
        if row.get('visibility') not in ('visible','partial','hidden'):
            errors.append(f'{face}: visibility must be recorded, not guessed.')
        if not valid_text(row.get('evidence')): errors.append(f'{face}: missing source-image evidence.')
        if row.get('visibility') in ('partial','hidden') and not valid_text(row.get('unknown_handling')):
            errors.append(f'{face}: unresolved hidden-face policy.')
    landmarks=analysis.get('landmarks',[])
    if not isinstance(landmarks,list): landmarks=[]
    ids=[]
    for mark in landmarks:
        if not isinstance(mark,dict): errors.append('Invalid landmark.');continue
        ids.append(mark.get('id'))
        if mark.get('face') not in ('F','L','R','roof','base','attachment','uncertain'):
            errors.append('Landmark has no physical-face assignment.')
        if mark.get('source') not in ('observed','user_supplied','inferred','unknown'):
            errors.append('Landmark provenance missing.')
        if not valid_text(mark.get('description')): errors.append('Empty landmark evidence.')
    if len(ids)<3 or any(not valid_text(i) for i in ids) or len([i for i in ids if isinstance(i,str)])!=len(set(i for i in ids if isinstance(i,str))):
        errors.append('Need at least three distinct, specifically observed/qualified landmarks.')
    for mark in landmarks:
        if not isinstance(mark, dict): continue
        face_row=faces.get(mark.get('face'),{})
        if isinstance(face_row,dict) and face_row.get('visibility')=='hidden' and mark.get('source')=='observed':
            errors.append('Hidden-face landmark cannot be claimed as directly observed: '+str(mark.get('id')))
    cams=analysis.get('camera_plan',{})
    if not isinstance(cams,dict): cams={}
    for key,expected in (('01_white_front',['F']),('02_white_left',['F','L']),('03_white_right',['F','R'])):
        cam=cams.get(key,{})
        if not isinstance(cam,dict) or cam.get('visible_planes')!=expected:
            errors.append(f'{key}: incorrect or missing camera-plane plan.')
    patterns=analysis.get('repetitive_patterns',{})
    if not isinstance(patterns,dict):patterns={}
    if patterns.get('status')!='reviewed' or type(patterns.get('present')) is not bool or not valid_text(patterns.get('observations')):
        errors.append('Repeated surface patterns have not been inspected in the source.')
    if patterns.get('present') is True:
        regions=patterns.get('regions',[])
        if not isinstance(regions,list) or not regions:errors.append('Detected repeated patterns need located regions.')
        else:
            for region in regions:
                if not isinstance(region,dict) or not all(valid_text(region.get(k)) for k in ('component','face','arrangement','observations')):
                    errors.append('Incomplete located repeated-pattern record.')
    camera_pairs=analysis.get('paired_camera_plan',{})
    for pair in ('01_04','02_05','03_06'):
        row=camera_pairs.get(pair,{}) if isinstance(camera_pairs,dict) else {}
        if not isinstance(row,dict):row={}
        if row.get('same_side') is not True or not valid_text(row.get('capture_distance_or_framing_change')) or not valid_text(row.get('site_foreground_plan')):
            errors.append(f'{pair}: missing same-side camera/framing and foreground plan.')
    anchor=analysis.get('anchor_selection',{})
    if not isinstance(anchor,dict):anchor={}
    if anchor.get('first_output_id') not in ('01_white_front','02_white_left','03_white_right') or not valid_text(anchor.get('reason')):
        errors.append('No source-supported anchor selection/order justification.')
    anchor_id=anchor.get('first_output_id')
    required={'01_white_front':['F'],'02_white_left':['F','L'],'03_white_right':['F','R']}.get(anchor_id,[])
    for face in required:
        face_record=faces.get(face,{})
        if not isinstance(face_record,dict) or face_record.get('visibility')=='hidden':
            errors.append('Anchor selection cannot start from a hidden/unsupported face: '+str(face))
    return errors


def validate_delivery(reference: Path, output_dir: Path, manifest: dict,
                      analysis: dict, layout_dir: Path) -> dict:
    files=validate(reference,output_dir)
    record=validate_review(files,manifest)
    errors=list(files['errors'])+list(record['errors'])
    errors+=preflight_errors(analysis,files['reference_pixel_sha256'])
    if analysis.get('geometry_revision')!=manifest.get('geometry_revision'):
        errors.append('Preflight and output geometry revisions differ.')
    plan={}
    try:
        plan=json.loads((Path(layout_dir).parent/'white-layout-plan.json').read_text(encoding='utf-8'))
        errors+=validate_plan(plan)
        if analysis.get('white_layout_plan_sha256')!=plan.get('plan_sha256'):
            errors.append('Source analysis not bound to the locked white-layout plan.')
    except (OSError,ValueError,TypeError) as exc:errors.append(f'Missing/invalid pre-generation layout plan: {exc}')
    errors += check_view_landmarks(manifest,analysis)
    landmarks=analysis.get('landmarks',[])
    registry={m['id'] for m in landmarks if isinstance(m,dict) and valid_text(m.get('id'))} if isinstance(landmarks,list) else set()
    details=manifest.get('detail_panels',[])
    if isinstance(details,list):
        for row in details:
            if not isinstance(row,dict): continue
            ids=row.get('landmark_ids',[])
            if not isinstance(ids,list) or any(not isinstance(k,str) or k not in registry for k in ids):
                errors.append(str(row.get('id'))+': detail cites nonexistent source component.')
    for image_id in ('01_white_front','02_white_left','03_white_right'):
        fp=Path(layout_dir)/(image_id+'.layout.json')
        try:
            receipt=json.loads(fp.read_text(encoding='utf-8'))
            image=Path(output_dir)/(image_id+'.png')
            errors += [f'{image_id}: '+x for x in verify_receipt(receipt,image)]
            if receipt.get('explicit_layout_plan_supplied') is not True or receipt.get('layout_plan_sha256')!=plan.get('plan_sha256'):
                errors.append(f'{image_id}: layout receipt does not match supplied pre-generation plan.')
        except (OSError,ValueError,TypeError) as exc: errors.append(f'{image_id}: no valid layout receipt: {exc}')
    return {'schema_version':1,'scope':'file_numeric_layout_and_evidence_record_checks_only',
        'delivery_record_passed':not errors,'errors':errors,
        'image_semantics_verified':False,'geometry_verified_by_code':False,
        'limitation':'A human/vision review is still required. This gate cannot verify that recorded observations are truthful or enforce its own invocation by the chat host.'}


def main() -> int:
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--reference',required=True,type=Path);p.add_argument('--output-dir',required=True,type=Path)
    p.add_argument('--run-manifest',required=True,type=Path);p.add_argument('--analysis',required=True,type=Path)
    p.add_argument('--layout-dir',required=True,type=Path);p.add_argument('--report',type=Path)
    a=p.parse_args()
    try:
        result=validate_delivery(a.reference,a.output_dir,json.loads(a.run_manifest.read_text()),json.loads(a.analysis.read_text()),a.layout_dir)
        text=json.dumps(result,ensure_ascii=False,indent=2)
        if a.report:
            a.report.parent.mkdir(parents=True,exist_ok=True)
            with a.report.open('x',encoding='utf-8') as f:f.write(text+'\n')
        print(text);return 0 if result['delivery_record_passed'] else 2
    except Exception as exc:
        print(f'Delivery gate error: {exc}',file=sys.stderr);return 2
if __name__=='__main__': raise SystemExit(main())
