"""SYNTHETIC fixtures only. NEVER use this helper to mark actual images reviewed."""
from pathlib import Path
from validate_outputs import inspect_image
from audit_evidence import region_digest


def add_current_bindings(manifest, report, output_dir, source):
    m=manifest; rows={r['id']:r for r in report['items']};g=m['geometry_revision']
    m['schema_version']=2
    for pair in m['pair_reviews']:
        pair['geometry_revision']=g
        pair['pixel_sha256_by_id']={k:rows[k]['pixel_sha256'] for k in pair['ids']}
        if pair['ids']==['04_outdoor_front','07_night']:
            w,h=rows['04_outdoor_front']['pixels'];nw,nh=rows['07_night']['pixels']
            pair['framing_measurements']={'status':'reviewed','day_subject_box':[w*.1,h*.2,w*.9,h*.8],
                'night_subject_box':[nw*.2,nh*.25,nw*.8,nh*.75],
                'observations':'SYNTHETIC TEST BOUNDS ONLY','outside_target_reason':''}
    wanted={'front':['F'],'left':['F','L'],'right':['F','R']}
    for row in m['images'][:7]:
        planes=wanted[row['observed_view']]
        row['view_evidence']={'landmark_ids':planes if len(planes)>1 else ['F','roof'],
            'visible_planes':planes,'occlusion_and_plane_observation':'SYNTHETIC TEST OCCLUSION ONLY'}
    for field,parent,cols,nrows in [('construction_panels','08_construction_grid',2,2),('detail_panels','09_detail_grid',3,3)]:
        im=rows[parent];w,h=im['pixels']
        for i,p in enumerate(m[field]):
            c=i%cols;r=i//cols
            box=[c*w//cols,r*h//nrows,(c+1)*w//cols,(r+1)*h//nrows]
            p.update(parent_id=parent,parent_pixel_sha256=im['pixel_sha256'],geometry_revision=g,
                     region_xyxy=box,region_pixel_sha256=region_digest(Path(output_dir)/im['file'],box))
            if field=='detail_panels':
                p.update(source_file=str(Path(source).resolve()),source_pixel_sha256=inspect_image(source)[2],
                    landmark_ids=['F'],status='pass',observations='SYNTHETIC DETAIL TEST ONLY',pattern_check='pass')
