#!/usr/bin/env python3
"""Final production gate for Arch9: reuse existing checks + publication + series review.

This is a record/file checker, NOT an aesthetic or perspective evaluator.
No functions in this module create images or mark visual observations as passed.
The default 1280x720 floor is a workflow policy, not a platform specification.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import sys
from pathlib import Path
from PIL import Image, ImageOps
from validate_outputs import EXPECTED, inspect_image, validate
from validate_delivery import validate_delivery
from audit_evidence import valid_text, finite_box

def file_signature(path: Path) -> str:
    digest=hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''): digest.update(block)
    return digest.hexdigest()

SERIES_CHECKS = (
    'design_identity_not_redesigned', 'front_left_right_readability',
    'clean_white_vs_clean_used_scene', 'scene_depth_and_site_continuity',
    'material_specific_reflections', 'brand_text_and_mascot_continuity',
    'restraint_no_ai_surface_artifacts', 'nine_frame_visual_rhythm',
    'small_screen_readability', 'grid_typography_and_spacing',
)

def analysis_signature(analysis: dict) -> str:
    if not isinstance(analysis, dict):
        raise ValueError('Source analysis must be an object.')
    data=json.dumps(analysis, ensure_ascii=False, sort_keys=True,
                    separators=(',', ':'), allow_nan=False).encode('utf-8')
    return hashlib.sha256(data).hexdigest()

def inspect_publication(output_dir: Path) -> dict:
    """Check actual still-image formats, dimensions and opacity; never infer sharpness."""
    errors=[]; rows=[]; sizes=set()
    root=Path(output_dir).resolve(strict=True)
    for stem in EXPECTED:
        paths=[p for p in root.iterdir() if p.is_file() and p.stem==stem]
        if len(paths)!=1:
            errors.append(stem+': need exactly one file.');continue
        path=paths[0]
        try:
            if path.is_symlink() or not path.resolve().is_relative_to(root):
                raise ValueError('Final files must be local regular files, not symlinks.')
            w,h,digest=inspect_image(path); sizes.add((w,h))
            if w<1280 or h<720:
                errors.append(stem+': below the production floor 1280x720; do not upscale to fake detail.')
            with Image.open(path) as raw:
                image=ImageOps.exif_transpose(raw)
                mode=image.mode
                if mode not in ('RGB','RGBA'):
                    errors.append(stem+': export in RGB/RGBA with checked color management, not '+mode+'.')
                if image.convert('RGBA').getchannel('A').getextrema()!=(255,255):
                    errors.append(stem+': final presentation must be opaque, including the white background.')
                orientation=raw.getexif().get(274,1)
                if orientation not in (None,1):
                    errors.append(stem+': bake EXIF orientation into pixels before final review.')
            rows.append({'id':stem,'pixels':[w,h],'pixel_sha256':digest,'encoded_sha256':file_signature(path)})
        except (OSError,ValueError,TypeError) as exc:
            errors.append(stem+': '+str(exc))
    if len(sizes)>1:
        errors.append('All nine final files need one planned pixel size; downsample or re-render, never stretch.')
    return {'passed':not errors,'errors':errors,'items':rows,
            'minimum_size_policy':[1280,720],
            'native_resolution_or_sharpness_verified':False}

def quality_record_errors(manifest: dict, analysis: dict, file_report: dict) -> list[str]:
    """Verify the new quality record's freshness, lineage and reported observations."""
    errors=[]
    if not isinstance(manifest,dict) or not isinstance(analysis,dict) or not isinstance(file_report,dict):
        return ['Quality review inputs must be objects.']
    if manifest.get('release_profile_version')!=1:
        errors.append('Missing current production-release profile.')
    try:
        if manifest.get('source_analysis_sha256')!=analysis_signature(analysis):
            errors.append('Source-analysis content changed or is unbound: re-review affected geometry and outputs.')
    except (ValueError,TypeError) as exc: errors.append('Invalid source-analysis content: '+str(exc))
    rows={r.get('id'):r for r in file_report.get('items',[]) if isinstance(r,dict) and isinstance(r.get('id'),str)}
    series=manifest.get('series_review',{})
    if not isinstance(series,dict):series={}
    if series.get('status')!='pass':errors.append('Final nine-image series has not been reviewed.')
    bindings=series.get('pixel_sha256_by_id',{})
    if not isinstance(bindings,dict) or set(bindings)!=set(EXPECTED):
        errors.append('Series review needs all nine current image bindings.')
    else:
        for k in EXPECTED:
            if not valid_text(rows.get(k,{}).get('pixel_sha256')) or bindings[k]!=rows[k]['pixel_sha256']:
                errors.append(k+': series review is stale.')
    if series.get('geometry_revision')!=manifest.get('geometry_revision'):
        errors.append('Series geometry revision is stale.')
    checks=series.get('checks',{})
    if not isinstance(checks,dict):checks={}
    for k in SERIES_CHECKS:
        if checks.get(k)!='pass':errors.append('Series: not checked '+k+'.')
    for k in ('full_set_observations','small_screen_observations','final_size_detail_observations','color_management_observations'):
        if not valid_text(series.get(k)):errors.append('Series: missing '+k+'.')
    # Sources must belong to this run: input, one of the accepted views, or an
    # explicitly reviewed high-resolution working source. Digest alone is not identity proof.
    allowed={}
    try:
        reference=Path(file_report['reference_file']).resolve(strict=True)
        allowed[reference]=file_report['reference_pixel_sha256']
        output=Path(file_report['output_directory']).resolve(strict=True)
        for k,r in rows.items():
            name=r['file']
            if not isinstance(name,str) or Path(name).name!=name or '\\' in name:
                raise ValueError('Unsafe output filename.')
            allowed[(output/name).resolve(strict=True)]=r['pixel_sha256']
    except (OSError,KeyError,TypeError,ValueError) as exc:
        errors.append('Source registry cannot resolve current project: '+str(exc))
    encoded=series.get('encoded_sha256_by_id',{})
    if not isinstance(encoded,dict) or set(encoded)!=set(EXPECTED):
        errors.append('Series review must bind the final encoded files, including color metadata.')
    else:
        for k,r in rows.items():
            try:
                if encoded.get(k)!=file_signature(Path(file_report['output_directory'])/r['file']):
                    errors.append(k+': final encoded export changed; re-review export/color metadata.')
            except (OSError,KeyError,TypeError,ValueError) as exc:
                errors.append(k+': final encoded file is inaccessible: '+str(exc))
    working=manifest.get('approved_working_sources',[])
    if not isinstance(working,list):errors.append('Working-source registry must be a list.');working=[]
    seen_sources=set()
    for item in working:
        try:
            if not isinstance(item,dict):raise ValueError('Working-source record must be an object.')
            p=Path(item['file']).resolve(strict=True)
            if p in seen_sources:raise ValueError('Duplicate working source.')
            seen_sources.add(p)
            if item.get('status')!='pass' or not valid_text(item.get('observations')):
                raise ValueError('Working source has no actual review.')
            if item.get('geometry_revision')!=manifest.get('geometry_revision'):
                raise ValueError('Working-source geometry revision is stale.')
            dig=inspect_image(p)[2]
            if dig!=item.get('pixel_sha256'):raise ValueError('Working-source pixels changed.')
            if p in allowed and allowed[p]!=dig:raise ValueError('Working-source mapping conflicts with final/source image.')
            allowed[p]=dig
        except (OSError,KeyError,TypeError,ValueError) as exc:
            errors.append('Invalid approved working source: '+str(exc))
    details=manifest.get('detail_panels',[])
    if not isinstance(details,list):details=[]
    seen_crops=set(); seen_region_hashes=set(); patterned=False
    for panel in details:
        if not isinstance(panel,dict):errors.append('Invalid detail record.');continue
        key=str(panel.get('id'))
        try:
            src=Path(panel['source_file']).resolve(strict=True)
            if src not in allowed or allowed[src]!=panel.get('source_pixel_sha256'):
                errors.append(key+': detail source is not an approved source from this project.')
            sw,sh,sdig=inspect_image(src)
            if sdig!=panel.get('source_pixel_sha256'):errors.append(key+': actual detail-source pixels changed.')
            use=panel.get('source_usage',{})
            if not isinstance(use,dict) or use.get('kind') not in ('crop','generated_closeup'):
                raise ValueError('Declare source usage as crop or generated_closeup.')
            crop=finite_box(use.get('source_region_xyxy'),(sw,sh),integral=True)
            target=finite_box(panel.get('region_xyxy'),rows['09_detail_grid']['pixels'],integral=True)
            scale=max((target[2]-target[0])/(crop[2]-crop[0]),(target[3]-target[1])/(crop[3]-crop[1]))
            if scale>1.000001:
                errors.append(key+': selected detail region lacks pixels for final tile; use a real close-up or a smaller whole-set size.')
            signature=(str(src),sdig,tuple(crop))
            if signature in seen_crops:errors.append(key+': identical source crop reused in another detail tile.')
            seen_crops.add(signature)
            region_hash=panel.get('region_pixel_sha256')
            if valid_text(region_hash):
                if region_hash in seen_region_hashes:errors.append(key+': exact duplicate detail tile pixels.')
                seen_region_hashes.add(region_hash)
            if not valid_text(panel.get('detail_role')):errors.append(key+': missing the actual detail subject/role.')
            if use.get('kind')=='generated_closeup' and not valid_text(use.get('parent_constraint_observation')):
                errors.append(key+': close-up needs an observation connecting it to the approved building.')
            if panel.get('detail_role')=='repeated_surface':patterned=True
        except (OSError,KeyError,TypeError,ValueError,ZeroDivisionError) as exc:
            errors.append(key+': incomplete crop/close-up provenance: '+str(exc))
    patterns=analysis.get('repetitive_patterns',{})
    if isinstance(patterns,dict) and patterns.get('present') is True and not patterned:
        errors.append('Source has repeated surface detail, but no detail tile is assigned to show it clearly.')
    issues=manifest.get('open_issues',[])
    if not isinstance(issues,list):errors.append('Issue log must be a list.');issues=[]
    for issue in issues:
        if not isinstance(issue,dict) or issue.get('severity') not in ('critical','major','minor') or issue.get('status') not in ('open','fixed','accepted_minor'):
            errors.append('Invalid issue record.');continue
        if issue['status']=='open':errors.append('Unresolved issue prevents final-release claim: '+str(issue.get('description','')))
        if issue['status']=='accepted_minor' and (issue['severity']!='minor' or not valid_text(issue.get('reason'))):
            errors.append('Only documented minor style choices can be accepted; structural failures cannot be waived.')
    return errors

def validate_release(reference, output_dir, manifest, analysis, layout_dir) -> dict:
    errors=[]; base={}; publication={}
    try:
        if not isinstance(manifest,dict) or not isinstance(analysis,dict):
            raise ValueError('Manifest and source analysis must be objects, not lists or scalars.')
        base=validate_delivery(reference,output_dir,manifest,analysis,layout_dir)
        errors+=base['errors']
        file_report=validate(reference,output_dir)
        publication=inspect_publication(output_dir);errors+=publication['errors']
        errors+=quality_record_errors(manifest,analysis,file_report)
    except (OSError,ValueError,TypeError,KeyError) as exc:
        errors.append('Release checker cannot validate malformed/inaccessible inputs: '+str(exc))
    return {'schema_version':1,'scope':'production_files_numeric_layout_freshness_lineage_and_reported_review_only',
            'release_record_passed':not errors,'errors':errors,'publication':publication,
            'image_semantics_verified_by_code':False,'aesthetic_quality_verified_by_code':False,
            'limitation':'A complete and current record is not proof of visual truth or a zero-error image model.'}

def main() -> int:
    p=argparse.ArgumentParser(description=__doc__)
    for key in ('reference','output-dir','run-manifest','analysis','layout-dir','report'):
        p.add_argument('--'+key,required=True,type=Path)
    a=p.parse_args()
    try:
        if a.report.exists():raise ValueError('Report exists: use a new revision path.')
        # Never place audit files inside final/ (which must contain only nine stills).
        if a.report.resolve().is_relative_to(a.output_dir.resolve()):
            raise ValueError('Put the report in qa/, not final/.')
        result=validate_release(a.reference,a.output_dir,json.loads(a.run_manifest.read_text(encoding='utf-8')),
                    json.loads(a.analysis.read_text(encoding='utf-8')),a.layout_dir)
        a.report.parent.mkdir(parents=True,exist_ok=True)
        text=json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False)
        with a.report.open('x',encoding='utf-8') as f:f.write(text+'\n')
        print(text)
        return 0 if result['release_record_passed'] else 2
    except (OSError,ValueError,TypeError,KeyError) as exc:
        print('Release check error: '+str(exc),file=sys.stderr);return 2
if __name__=='__main__':raise SystemExit(main())
