#!/usr/bin/env python3
"""Current-pixel evidence checks; not an architecture/vision evaluator.

All geometric rectangles and semantic observations are supplied by a reviewer.
Hash binding can detect stale records, never prove that their statements are true.
"""
from __future__ import annotations
import hashlib
import math
from pathlib import Path
from PIL import Image, ImageOps
from validate_outputs import inspect_image


def valid_text(value) -> bool:
    return isinstance(value,str) and bool(value.strip()) and value.strip().lower() not in {'none','null','unknown','n/a'}


def finite_box(box, size, *, integral=False):
    if not isinstance(box,(list,tuple)) or len(box)!=4:
        raise ValueError('Need four measured box coordinates.')
    if any(isinstance(v,bool) or not isinstance(v,(float,int)) or not math.isfinite(v) for v in box):
        raise ValueError('Box coordinates must be finite numbers.')
    if integral and any(type(v) is not int for v in box):
        raise ValueError('Grid region coordinates must be integers.')
    x0,y0,x1,y1=box;w,h=size
    if not (0<=x0<x1<=w and 0<=y0<y1<=h):
        raise ValueError('Box is outside actual image or has no area.')
    return x0,y0,x1,y1


def region_digest(path, box):
    with Image.open(path) as raw:
        im=ImageOps.exif_transpose(raw).convert('RGBA')
        finite_box(box,im.size,integral=True)
        crop=im.crop(tuple(box))
        d=hashlib.sha256(f'{crop.width}x{crop.height}:RGBA:'.encode())
        d.update(crop.tobytes())
        return d.hexdigest()


def check_pair_binding(pair, image_reviews, geometry_revision):
    errors=[]; ids=pair.get('ids',[])
    bindings=pair.get('pixel_sha256_by_id',{})
    if not isinstance(bindings,dict) or set(bindings)!=set(ids):
        return ['Pair: current per-image pixel bindings are missing.']
    for k in ids:
        digest=image_reviews.get(k,{}).get('pixel_sha256')
        if not valid_text(digest) or bindings.get(k)!=digest:
            errors.append(f'Pair {ids}: stale pixels for {k}; inspect pair again.')
    if pair.get('geometry_revision')!=geometry_revision:
        errors.append(f'Pair {ids}: geometry revision is stale.')
    return errors


def check_night_framing(pair, file_rows):
    errors=[]; record=pair.get('framing_measurements',{})
    if not isinstance(record,dict):record={}
    if record.get('status')!='reviewed' or not valid_text(record.get('observations')):
        errors.append('Night framing: final images have not been measured/reviewed.')
    try:
        day=file_rows['04_outdoor_front']['pixels']; night=file_rows['07_night']['pixels']
        d=finite_box(record.get('day_subject_box'),day)
        n=finite_box(record.get('night_subject_box'),night)
        ratio=((n[2]-n[0])/night[0])/((d[2]-d[0])/day[0])
        if ratio>=1:
            errors.append('Night framing: measured building is not smaller than daytime.')
        elif not .65<=ratio<=.80 and not valid_text(record.get('outside_target_reason')):
            errors.append('Night framing: outside 65–80% guide needs an explicit composition reason; no silent pass.')
    except (KeyError,TypeError,ValueError,ZeroDivisionError) as exc:
        errors.append('Night framing: invalid final subject measurements: '+str(exc))
    return errors


def check_view_landmarks(manifest, analysis):
    errors=[]
    marks=analysis.get('landmarks',[]) if isinstance(analysis,dict) else []
    registry={m['id']:m for m in marks if isinstance(m,dict) and valid_text(m.get('id'))}
    rows=manifest.get('images',[]) if isinstance(manifest,dict) else []
    images={r.get('id'):r for r in rows if isinstance(r,dict) and isinstance(r.get('id'),str)}
    wanted={'01_white_front':['F'],'02_white_left':['F','L'],'03_white_right':['F','R'],
            '04_outdoor_front':['F'],'05_outdoor_left':['F','L'],'06_outdoor_right':['F','R'],'07_night':['F']}
    for image_id,faces in wanted.items():
        ev=images.get(image_id,{}).get('view_evidence',{})
        if not isinstance(ev,dict):ev={}
        ids=ev.get('landmark_ids')
        if not isinstance(ids,list) or any(not valid_text(k) for k in ids) or len(ids)<2 or len(set(ids))!=len(ids):
            errors.append(f'{image_id}: at least two distinct real registry IDs are required.'); continue
        unknown=[k for k in ids if k not in registry]
        if unknown:errors.append(f'{image_id}: nonexistent landmark IDs: {unknown}')
        observed={registry[k].get('face') for k in ids if k in registry}
        if not set(faces)<=observed:
            errors.append(f'{image_id}: evidence must locate the actual required planes {faces}.')
        if ev.get('visible_planes')!=faces:
            errors.append(f'{image_id}: observed planes absent or conflict with requested side.')
        opposite={'L','R'}-set(faces)
        if observed & opposite:
            errors.append(f'{image_id}: evidence cites an opposite side wall as visible.')
        if not valid_text(ev.get('occlusion_and_plane_observation')):
            errors.append(f'{image_id}: missing actual occlusion/corner observation.')
    return errors


def check_panel_bindings(manifest, file_rows, output_dir):
    errors=[]
    for field,parent,ids,cols,rows in [
        ('construction_panels','08_construction_grid',['08a','08b','08c','08d'],2,2),
        ('detail_panels','09_detail_grid',['09'+chr(97+i) for i in range(9)],3,3)]:
        panels=manifest.get(field,[])
        if not isinstance(panels,list):panels=[]
        found={p.get('id'):p for p in panels if isinstance(p,dict) and isinstance(p.get('id'),str)}
        if len(panels)!=len(ids) or set(found)!=set(ids):
            errors.append(f'{field}: need {len(ids)} unique panel records.')
        image=file_rows.get(parent,{})
        boxes=[]
        for index,key in enumerate(ids):
            p=found.get(key,{})
            if p.get('parent_id')!=parent or not valid_text(image.get('pixel_sha256')) or p.get('parent_pixel_sha256')!=image.get('pixel_sha256'):
                errors.append(f'{key}: stale/missing final-composite pixel binding.')
            if p.get('geometry_revision')!=manifest.get('geometry_revision'):
                errors.append(f'{key}: geometry binding is stale.')
            if p.get('status')!='pass' or not valid_text(p.get('observations')):
                errors.append(f'{key}: final panel must be visually reviewed with observations.')
            try:
                w,h=image['pixels'];box=finite_box(p.get('region_xyxy'),(w,h),integral=True)
                x0,y0,x1,y1=box;c=index%cols;r=index//cols
                if not (c*w/cols<=(x0+x1)/2<(c+1)*w/cols and r*h/rows<=(y0+y1)/2<(r+1)*h/rows):
                    errors.append(f'{key}: region belongs to another grid cell.')
                if (x1-x0)<w/cols*.45 or (y1-y0)<h/rows*.4:
                    errors.append(f'{key}: region too small to represent the panel.')
                for old in boxes:
                    if min(x1,old[2])>max(x0,old[0]) and min(y1,old[3])>max(y0,old[1]):
                        errors.append(f'{key}: grid regions overlap.')
                boxes.append(box)
                if output_dir is None:raise ValueError('No actual output directory.')
                filename=image['file']
                if Path(filename).name!=filename or '\\' in filename:raise ValueError('Unsafe composite name.')
                path=(Path(output_dir)/filename).resolve(strict=True)
                if not path.is_relative_to(Path(output_dir).resolve()):raise ValueError('Composite outside output directory.')
                if p.get('region_pixel_sha256')!=region_digest(path,box):
                    errors.append(f'{key}: final-cell pixels changed or were never measured.')
            except (OSError,KeyError,TypeError,ValueError) as exc:
                errors.append(f'{key}: invalid panel region: {exc}')
            if field=='detail_panels':
                if p.get('pattern_check')!='pass':errors.append(f'{key}: final-size texture check is not complete.')
                lids=p.get('landmark_ids')
                if not isinstance(lids,list) or not lids or any(not valid_text(k) for k in lids):
                    errors.append(f'{key}: missing component provenance.')
                try:
                    src=Path(p['source_file']).resolve(strict=True)
                    if output_dir is not None and src == (Path(output_dir)/image['file']).resolve():
                        raise ValueError('Detail board cannot be its own source.')
                    if inspect_image(src)[2]!=p.get('source_pixel_sha256'):
                        errors.append(f'{key}: detail source changed; re-review required.')
                except (OSError,KeyError,TypeError,ValueError) as exc:
                    errors.append(f'{key}: missing/read-failed detail source: {exc}')
    return errors
