#!/usr/bin/env python3
"""Read actual grid pixels; print an UNREVIEWED region record, never auto-pass it."""
from pathlib import Path
import argparse,json
from audit_evidence import region_digest
from validate_outputs import inspect_image

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--image',type=Path,required=True)
    p.add_argument('--box',type=int,nargs=4,required=True)
    a=p.parse_args()
    try:
        w,h,d=inspect_image(a.image)
        print(json.dumps({'image_file':str(a.image.resolve()),'pixels':[w,h],
            'parent_pixel_sha256':d,'region_xyxy':a.box,
            'region_pixel_sha256':region_digest(a.image,a.box),
            'status':'unreviewed','observations':''},ensure_ascii=False,indent=2))
    except (OSError,ValueError,TypeError) as exc:p.exit(2,str(exc)+'\n')
if __name__=='__main__':main()
