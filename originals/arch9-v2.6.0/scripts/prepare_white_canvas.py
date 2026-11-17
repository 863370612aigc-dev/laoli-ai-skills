#!/usr/bin/env python3
"""Deterministic, antialiased white layout using a reviewed COMPLETE subject box.

Requires Pillow. Does not segment architecture, turn off lights, repair holes,
or verify perspective. Uses one uniform scale/translation, no shape deformation.
A supplied pre-generation plan must match the output size. No silent upscaling.
"""
from __future__ import annotations
import argparse
import json
import math
import sys
from pathlib import Path
from PIL import Image, ImageOps
from validate_outputs import inspect_image
from plan_white_layout import build_plan, validate_plan
from white_pixel_audit import audit_white_bands


def make_layout(source: Path, output: Path, box: tuple[float, float, float, float],
                size: tuple[int, int] = (1920, 1080), *, reviewed: bool = False,
                allow_upscale: bool = False, plan: dict | None = None) -> dict:
    source = Path(source).resolve(strict=True)
    output = Path(output).resolve()
    if not reviewed:
        raise ValueError('Review the complete subject box and isolated white/transparent background first.')
    if output.exists() or output == source:
        raise ValueError('Output must be a new file; originals are never overwritten.')
    if output.suffix.lower() != '.png': raise ValueError('Use a PNG output.')
    explicit = plan is not None
    plan = build_plan(size) if plan is None else plan
    errors = validate_plan(plan)
    if errors: raise ValueError('; '.join(errors))
    if tuple(plan['output_size']) != size: raise ValueError('Requested size differs from the locked plan.')
    w, h = size
    if len(box) != 4 or not all(not isinstance(v, bool) and isinstance(v, (float, int)) and math.isfinite(v) for v in box):
        raise ValueError('Box must contain four finite pixel coordinates.')
    sw, sh, source_digest = inspect_image(source)
    x0, y0, x1, y1 = map(float, box)
    if not (0 <= x0 < x1 <= sw and 0 <= y0 < y1 <= sh):
        raise ValueError('Subject box is invalid or outside the oriented source image.')
    hs = plan['target_subject_height_px'] / (y1-y0)
    ws = plan['max_subject_width_px'] / (x1-x0)
    scale = min(hs, ws)
    if scale > 1 and not allow_upscale:
        raise ValueError('Insufficient source pixels. Use a smaller plan or explicit --allow-upscale; interpolation cannot restore details.')
    tx = w/2-scale*(x0+x1)/2
    ty = h/2-scale*(y0+y1)/2
    # Inverse-map the entire output canvas into source coordinates. White-pad the
    # source so floating-point crop boundaries stay valid, then resize once with
    # LANCZOS. This gives proper minification filtering without unequal x/y scale.
    roi = (-tx/scale, -ty/scale, (w-tx)/scale, (h-ty)/scale)
    left, top = min(0, math.floor(roi[0])), min(0, math.floor(roi[1]))
    right, bottom = max(sw, math.ceil(roi[2])), max(sh, math.ceil(roi[3]))
    if (right-left)*(bottom-top) > 100_000_000:
        raise ValueError('Padded working image exceeds safety limit; inspect the subject box.')
    with Image.open(source) as raw:
        rgba = ImageOps.exif_transpose(raw).convert('RGBA')
        rgb = Image.alpha_composite(Image.new('RGBA', rgba.size, (255,255,255,255)), rgba).convert('RGB')
        pad = Image.new('RGB', (right-left, bottom-top), 'white')
        pad.paste(rgb, (-left, -top))
        crop = (roi[0]-left, roi[1]-top, roi[2]-left, roi[3]-top)
        final = pad.resize((w,h), resample=Image.Resampling.LANCZOS, box=crop, reducing_gap=3.0)
    output.parent.mkdir(parents=True, exist_ok=True)
    final.save(output, format='PNG')
    mapped = [scale*x0+tx, scale*y0+ty, scale*x1+tx, scale*y1+ty]
    return {'schema_version': 2, 'method': 'uniform_white_canvas_lanczos_v2',
            'source_file': str(source), 'source_pixel_sha256': source_digest,
            'source_size': [sw,sh], 'subject_box_source': list(box),
            'source_box_and_background_reviewed': True,
            'output_file': str(output), 'output_pixel_sha256': inspect_image(output)[2],
            'output_size': [w,h], 'subject_box_output': mapped,
            'uniform_scale': scale, 'translation': [tx,ty],
            'top_margin_px': mapped[1], 'bottom_margin_px': h-mapped[3],
            'top_margin_ratio': mapped[1]/h, 'bottom_margin_ratio': 1-mapped[3]/h,
            'subject_height_ratio': (mapped[3]-mapped[1])/h, 'width_limited': ws < hs,
            'interpolated_upscale': scale > 1, 'resampling_filter': 'LANCZOS',
            'explicit_layout_plan_supplied': explicit, 'layout_plan': plan,
            'layout_plan_sha256': plan['plan_sha256'],
            'actual_white_band_scan': audit_white_bands(output, mapped),
            'geometry_or_camera_verified': False, 'lights_and_materials_verified_by_code': False,
            'limitation': 'Numeric placement relative to reviewed bounds only; visual review of edges, light emission, hole quality and geometry remains required.'}


def verify_receipt(receipt: dict, image: Path) -> list[str]:
    errors = []
    if not isinstance(receipt,dict): return ['Layout receipt must be an object.']
    if receipt.get('method') != 'uniform_white_canvas_lanczos_v2': errors.append('Unknown or outdated layout method.')
    if receipt.get('source_box_and_background_reviewed') is not True: errors.append('Unreviewed subject bounds/background.')
    def numbers(value, count):
        if not isinstance(value,(list,tuple)) or len(value)!=count or any(isinstance(v,bool) or not isinstance(v,(int,float)) or not math.isfinite(v) for v in value):
            raise ValueError('Receipt contains non-finite or incorrectly typed numbers.')
        return value
    try:
        p=receipt['layout_plan']; errors += validate_plan(p)
        if errors: return errors
        if receipt.get('layout_plan_sha256') != p.get('plan_sha256'): errors.append('Mismatched layout plan.')
        w,h,digest=inspect_image(image)
        if w*9 != h*16: errors.append('Not exact 16:9.')
        if receipt.get('output_size') != [w,h] or receipt.get('output_pixel_sha256') != digest:
            errors.append('Layout receipt is stale or refers to another output.')
        if Path(receipt['output_file']).resolve() != Path(image).resolve(): errors.append('Receipt targets another output file.')
        if p.get('output_size') != [w,h]: errors.append('Image size differs from locked plan.')
        source=Path(receipt['source_file']).resolve(strict=True)
        sw,sh,sdigest=inspect_image(source)
        if sdigest != receipt.get('source_pixel_sha256'): errors.append('Source changed after review.')
        if receipt.get('source_size') != [sw,sh]: errors.append('Source size record differs from actual pixels.')
        sx0,sy0,sx1,sy1=numbers(receipt['subject_box_source'],4)
        if not (0<=sx0<sx1<=sw and 0<=sy0<sy1<=sh): raise ValueError('Source subject box outside actual pixels.')
        x0,y0,x1,y1=numbers(receipt['subject_box_output'],4)
        if not (0<=x0<x1<=w and 0<=y0<y1<=h): raise ValueError('Invalid mapped subject box.')
        scale=numbers([receipt['uniform_scale']],1)[0]
        tx,ty=numbers(receipt['translation'],2)
        hs=p['target_subject_height_px']/(sy1-sy0);ws=p['max_subject_width_px']/(sx1-sx0)
        if scale<=0 or abs(scale-min(hs,ws))>1e-9: errors.append('Invalid uniform scale.')
        if type(receipt.get('width_limited')) is not bool or receipt['width_limited']!=(ws<hs):
            errors.append('Width-limit flag inconsistent with actual dimensions.')
        if type(receipt.get('interpolated_upscale')) is not bool or receipt['interpolated_upscale']!=(scale>1):
            errors.append('Upscaling disclosure inconsistent with actual scale.')
        if abs(tx-(w/2-scale*(sx0+sx1)/2))>1e-6 or abs(ty-(h/2-scale*(sy0+sy1)/2))>1e-6:
            errors.append('Translation does not center the complete subject.')
        mapped=[scale*sx0+tx,scale*sy0+ty,scale*sx1+tx,scale*sy1+ty]
        if any(abs(a-b)>1e-6 for a,b in zip(mapped,(x0,y0,x1,y1))): errors.append('Mapped box disagrees with uniform transform.')
        top,bottom=y0,h-y1
        if min(top,bottom)<h/4-1.000001 or abs(top-bottom)>1.000001: errors.append('White margins insufficient or asymmetric.')
        if not (ws<hs) and max(abs(top-h/4),abs(bottom-h/4))>1.000001:
            errors.append('Expected exactly one-quarter margins, with one-pixel rounding tolerance.')
        reported=numbers([receipt['top_margin_px'],receipt['bottom_margin_px'],receipt['top_margin_ratio'],receipt['bottom_margin_ratio'],receipt['subject_height_ratio']],5)
        actual=[top,bottom,top/h,bottom/h,(y1-y0)/h]
        if any(abs(a-b)>1e-6 for a,b in zip(reported,actual)): errors.append('Reported margins differ from mapped box.')
        if receipt.get('resampling_filter')!='LANCZOS': errors.append('Missing antialiased resize record.')
        pixel_scan=audit_white_bands(image,(x0,y0,x1,y1))
        if not pixel_scan['passed']: errors.append('Actual outer white bands contain nonwhite content: '+', '.join(pixel_scan['flagged_bands']))
        if receipt.get('actual_white_band_scan')!=pixel_scan: errors.append('Actual white-band scan receipt missing or stale.')
    except (OSError,KeyError,ValueError,TypeError,ZeroDivisionError,OverflowError) as exc:
        errors.append(f'Incomplete layout receipt: {exc}')
    return errors


def main() -> int:
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--input',required=True,type=Path);p.add_argument('--output',required=True,type=Path)
    p.add_argument('--subject-box',required=True,nargs=4,type=float,metavar=('X0','Y0','X1','Y1'))
    p.add_argument('--width',type=int);p.add_argument('--height',type=int)
    p.add_argument('--plan',required=True,type=Path,help='Pre-generated white-layout-plan.json')
    p.add_argument('--reviewed',action='store_true');p.add_argument('--allow-upscale',action='store_true')
    p.add_argument('--report',required=True,type=Path)
    a=p.parse_args()
    try:
        if a.report.exists(): raise ValueError('Report already exists; use a new revision path.')
        plan=json.loads(a.plan.read_text(encoding='utf-8'))
        if (a.width is None)!=(a.height is None):raise ValueError('Use both width and height or neither.')
        size=tuple(plan['output_size']) if a.width is None else (a.width,a.height)
        r=make_layout(a.input,a.output,tuple(a.subject_box),size,reviewed=a.reviewed,allow_upscale=a.allow_upscale,plan=plan)
        errors=verify_receipt(r,a.output)
        if errors:raise ValueError('; '.join(errors))
        a.report.parent.mkdir(parents=True,exist_ok=True)
        with a.report.open('x',encoding='utf-8') as f:json.dump(r,f,ensure_ascii=False,indent=2)
        print(json.dumps(r,ensure_ascii=False,indent=2));return 0
    except Exception as exc:
        print(f'Layout error: {exc}',file=sys.stderr);return 2
if __name__=='__main__':raise SystemExit(main())
