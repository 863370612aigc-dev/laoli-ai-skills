#!/usr/bin/env python3
"""Inspect actual outer white bands; not a subject segmentation algorithm.

The immediate contact-shadow zone below the object is excluded. Very pale
objects can escape this check, and unusually broad shadows can trigger it.
Review the full silhouette separately; never erase flagged pixels blindly.
"""
from __future__ import annotations
import math
from pathlib import Path
from PIL import Image, ImageOps, ImageChops


def audit_white_bands(path: Path, subject_box) -> dict:
    with Image.open(path) as raw:
        im=ImageOps.exif_transpose(raw).convert('RGB');w,h=im.size
        x0,y0,x1,y1=subject_box
        guard=3
        # Numerical bbox excludes shadow; reserve only a restrained local zone.
        top_end=max(0,math.floor(y0)-guard)
        bottom_start=min(h,math.ceil(y1)+max(guard,math.ceil(h*.035)))
        regions={'top':(0,0,w,top_end),'bottom':(0,bottom_start,w,h)}
        result={}
        for key,box in regions.items():
            crop=im.crop(box);total=crop.width*crop.height
            if not total:
                result[key]={'pixels':0,'offwhite_pixels':0,'offwhite_fraction':0.0};continue
            r,g,b=crop.split()
            minimum=ImageChops.darker(ImageChops.darker(r,g),b)
            hist=minimum.histogram()
            offwhite=sum(hist[:250])
            result[key]={'pixels':total,'offwhite_pixels':offwhite,'offwhite_fraction':offwhite/total}
    bad=[k for k,v in result.items() if v['pixels']==0 or v['offwhite_fraction']>.001]
    return {'method':'actual_outer_white_band_scan_v1','channel_minimum_threshold':250,
            'max_offwhite_fraction':.001,'edge_guard_px':guard,
            'bottom_contact_shadow_allowance_ratio':.035,'bands':result,
            'passed':not bad,'flagged_bands':bad,
            'limitation':'Only tests background pixels in measured outer bands. It does not identify white-on-white missing features or validate the supplied subject bounds.'}
