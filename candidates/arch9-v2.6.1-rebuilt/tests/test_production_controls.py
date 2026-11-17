"""Synthetic records and pixel fixtures only. NOT generative-model accuracy tests."""
from pathlib import Path
import copy
import json
import sys
import tempfile
import unittest
from PIL import Image, ImageDraw, PngImagePlugin
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
import test_hard_controls as hard
import test_validation as base
from validate_outputs import EXPECTED, validate, inspect_image
from validate_delivery import preflight_errors
from validate_release import (SERIES_CHECKS, analysis_signature, inspect_publication,
    quality_record_errors, file_signature, validate_release)
from prepare_white_canvas import make_layout
from plan_white_layout import build_plan, estimate_sampling
from audit_evidence import region_digest

class ProvenanceAndNumeric(unittest.TestCase):
    def test_hidden_face_cannot_claim_observed(self):
        a=hard.AnalysisTests().good();a['faces']['R'].update(visibility='hidden',unknown_handling='SYNTHETIC inferred plan')
        self.assertTrue(preflight_errors(a,'hash'))
    def test_hidden_face_can_be_explicitly_inferred(self):
        a=hard.AnalysisTests().good();a['faces']['R'].update(visibility='hidden',unknown_handling='SYNTHETIC inferred plan')
        for row in a['landmarks']:
            if row['face']=='R':row['source']='inferred'
        self.assertEqual(preflight_errors(a,'hash'),[])
    def test_hidden_face_cannot_be_anchor(self):
        a=hard.AnalysisTests().good();a['faces']['R'].update(visibility='hidden',unknown_handling='SYNTHETIC inferred plan')
        for row in a['landmarks']:
            if row['face']=='R':row['source']='inferred'
        a['anchor_selection']['first_output_id']='03_white_right'
        self.assertTrue(preflight_errors(a,'hash'))
    def test_analysis_snapshot_rejects_nan(self):
        with self.assertRaises(ValueError):analysis_signature({'value':float('nan')})
    def test_analysis_snapshot_key_order_stable(self):
        self.assertEqual(analysis_signature({'a':1,'b':2}),analysis_signature({'b':2,'a':1}))
    def test_boolean_sampling_box_not_numeric(self):
        with self.assertRaises(ValueError):estimate_sampling((800,600),(True,1,700,500),build_plan(),3)
    def test_boolean_feature_diameter_not_numeric(self):
        with self.assertRaises(ValueError):estimate_sampling((800,600),(1,1,700,500),build_plan(),True)
    def test_boolean_input_layout_box_rejected_at_start(self):
        f=hard.LayoutTests();f.setUp()
        try:
            with self.assertRaises(ValueError):make_layout(f.src,f.out,(True,1,700,500),(800,450),reviewed=True)
        finally:f.tearDown()

class FileGateTests(unittest.TestCase):
    def setUp(self):self.f=base.ValidationTests();self.f.setUp()
    def tearDown(self):self.f.tearDown()
    def test_final_json_extra_rejected(self):
        (self.f.out/'audit.json').write_text('{}');self.assertFalse(self.f.files()['file_checks_passed'])
    def test_final_subdirectory_rejected(self):
        (self.f.out/'failed').mkdir();self.assertFalse(self.f.files()['file_checks_passed'])
    def test_final_text_extra_rejected(self):
        (self.f.out/'notes.txt').write_text('test');self.assertFalse(self.f.files()['file_checks_passed'])
    def test_lowres_is_not_production_success(self):
        self.assertTrue(self.f.files()['file_checks_passed'])
        self.assertFalse(inspect_publication(self.f.out)['passed'])
    def test_animated_webp_not_still(self):
        p=self.f.out/'09_detail_grid.png';p.unlink()
        Image.new('RGB',(160,90),'red').save(self.f.out/'09_detail_grid.webp',save_all=True,
            append_images=[Image.new('RGB',(160,90),'blue')],duration=100,loop=0)
        self.assertFalse(self.f.files()['file_checks_passed'])
    def test_release_unknown_input_fails_closed(self):
        result=validate_release(self.f.source,self.f.out,{},[],self.f.out)
        self.assertFalse(result['release_record_passed'])

class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
        for i,k in enumerate(EXPECTED):Image.new('RGB',(1280,720),(i*20,30,70)).save(self.root/(k+'.png'))
    def tearDown(self):self.tmp.cleanup()
    def test_uniform_opaque_rgb_meets_file_policy(self):
        r=inspect_publication(self.root);self.assertTrue(r['passed'],r['errors']);self.assertFalse(r['native_resolution_or_sharpness_verified'])
    def test_one_transparent_pixel_rejected(self):
        p=self.root/(EXPECTED[0]+'.png')
        with Image.open(p) as image:im=image.convert('RGBA');im.putpixel((0,0),(255,255,255,0));im.save(p)
        self.assertFalse(inspect_publication(self.root)['passed'])
    def test_palette_export_rejected(self):
        p=self.root/(EXPECTED[0]+'.png');Image.new('P',(1280,720)).save(p)
        self.assertFalse(inspect_publication(self.root)['passed'])
    def test_different_final_sizes_rejected(self):
        Image.new('RGB',(1600,900),'red').save(self.root/(EXPECTED[5]+'.png'))
        self.assertFalse(inspect_publication(self.root)['passed'])
    def test_symbolic_link_output_rejected(self):
        p=self.root/(EXPECTED[0]+'.png');p.unlink();p.symlink_to(self.root/(EXPECTED[1]+'.png'))
        self.assertFalse(inspect_publication(self.root)['passed'])

class QualityRecordTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);self.out=self.root/'final';self.out.mkdir()
        self.source=self.root/'reference.png'
        im=Image.new('RGB',(1920,1080),'white');draw=ImageDraw.Draw(im)
        for i in range(9):
            c,r=i%3,i//3;draw.rectangle((c*640,r*360,(c+1)*640-1,(r+1)*360-1),fill=(20+i*20,60+i*3,90))
        im.save(self.source)
        for i,k in enumerate(EXPECTED):Image.new('RGB',(1280,720),(i*20,10,20)).save(self.out/(k+'.png'))
        self.report=validate(self.source,self.out)
        self.a={'schema_version':2,'geometry_revision':'TEST_ONLY','repetitive_patterns':{'present':False}}
        self.m={'release_profile_version':1,'geometry_revision':'TEST_ONLY','source_analysis_sha256':analysis_signature(self.a),
            'series_review':{'status':'pass','geometry_revision':'TEST_ONLY',
              'pixel_sha256_by_id':{r['id']:r['pixel_sha256'] for r in self.report['items']},
              'encoded_sha256_by_id':{r['id']:file_signature(self.out/r['file']) for r in self.report['items']},
              'checks':{k:'pass' for k in SERIES_CHECKS},
              **{k:'SYNTHETIC observations, NOT real visual review' for k in ('full_set_observations','small_screen_observations','final_size_detail_observations','color_management_observations')}},
            'approved_working_sources':[],'open_issues':[],'detail_panels':[]}
        for i in range(9):
            c,r=i%3,i//3
            self.m['detail_panels'].append({'id':'09'+chr(97+i),'source_file':str(self.source),
               'source_pixel_sha256':inspect_image(self.source)[2],
               'region_xyxy':[c*1280//3,r*240,(c+1)*1280//3,(r+1)*240],
               'region_pixel_sha256':'SYNTHETIC_UNIQUE_'+str(i),'detail_role':'material',
               'source_usage':{'kind':'crop','source_region_xyxy':[c*640,r*360,(c+1)*640,(r+1)*360]}})
    def tearDown(self):self.tmp.cleanup()
    def errors(self):return quality_record_errors(self.m,self.a,self.report)
    def test_complete_synthetic_quality_records(self):self.assertEqual(self.errors(),[])
    def test_analysis_changed_without_revision_bump(self):
        self.a['new_inference']='added door';self.assertTrue(self.errors())
    def test_analysis_binding_missing(self):
        self.m.pop('source_analysis_sha256');self.assertTrue(self.errors())
    def test_series_pixels_stale(self):
        self.m['series_review']['pixel_sha256_by_id'][EXPECTED[0]]='old';self.assertTrue(self.errors())
    def test_unreviewed_series_not_pass(self):
        self.m['series_review']['status']='unreviewed';self.assertTrue(self.errors())
    def test_small_screen_inspection_missing(self):
        self.m['series_review']['small_screen_observations']='';self.assertTrue(self.errors())
    def test_one_aesthetic_check_missing(self):
        self.m['series_review']['checks'].pop(SERIES_CHECKS[0]);self.assertTrue(self.errors())
    def test_metadata_only_export_change_invalidates_series(self):
        p=self.out/(EXPECTED[0]+'.png');before=inspect_image(p)[2]
        with Image.open(p) as raw:im=raw.copy()
        info=PngImagePlugin.PngInfo();info.add_text('ColorChangeSimulation','SYNTHETIC metadata change')
        im.save(p,pnginfo=info)
        self.assertEqual(inspect_image(p)[2],before);self.assertTrue(self.errors())
    def test_unregistered_detail_file_rejected(self):
        p=self.root/'other.png';Image.new('RGB',(1920,1080),'red').save(p)
        self.m['detail_panels'][0].update(source_file=str(p),source_pixel_sha256=inspect_image(p)[2]);self.assertTrue(self.errors())
    def test_approved_working_source_can_be_used(self):
        p=self.root/'closeup.png';Image.new('RGB',(1000,800),'green').save(p);dig=inspect_image(p)[2]
        self.m['approved_working_sources']=[{'file':str(p),'pixel_sha256':dig,'status':'pass','geometry_revision':'TEST_ONLY','observations':'SYNTHETIC parent match assertion only'}]
        self.m['detail_panels'][0].update(source_file=str(p),source_pixel_sha256=dig,
            source_usage={'kind':'generated_closeup','source_region_xyxy':[0,0,1000,800],'parent_constraint_observation':'SYNTHETIC connection only'})
        self.assertEqual(self.errors(),[])
    def test_insufficient_source_crop_rejected(self):
        self.m['detail_panels'][0]['source_usage']['source_region_xyxy']=[0,0,30,20];self.assertTrue(self.errors())
    def test_reused_identical_source_crop_rejected(self):
        self.m['detail_panels'][1]['source_usage']=copy.deepcopy(self.m['detail_panels'][0]['source_usage']);self.assertTrue(self.errors())
    def test_duplicate_final_detail_tile_rejected(self):
        self.m['detail_panels'][1]['region_pixel_sha256']=self.m['detail_panels'][0]['region_pixel_sha256'];self.assertTrue(self.errors())
    def test_repeated_surface_requires_closeup_slot(self):
        self.a['repetitive_patterns']['present']=True;self.m['source_analysis_sha256']=analysis_signature(self.a)
        self.assertTrue(self.errors());self.m['detail_panels'][0]['detail_role']='repeated_surface';self.assertEqual(self.errors(),[])
    def test_open_structural_issue_blocks_release(self):
        self.m['open_issues']=[{'severity':'critical','status':'open','description':'SYNTHETIC twisted right'}];self.assertTrue(self.errors())
    def test_cannot_waive_critical_issue_as_style(self):
        self.m['open_issues']=[{'severity':'critical','status':'accepted_minor','reason':'looks good'}];self.assertTrue(self.errors())
    def test_minor_documented_style_choice_accepted(self):
        self.m['open_issues']=[{'severity':'minor','status':'accepted_minor','reason':'SYNTHETIC optional plant distribution'}];self.assertEqual(self.errors(),[])
    def test_missing_release_profile_fails(self):
        self.m.pop('release_profile_version');self.assertTrue(self.errors())
    def test_malformed_containers_fail_without_pass(self):
        self.assertTrue(quality_record_errors([],self.a,self.report))


class FullReleaseIntegration(unittest.TestCase):
    """A fully connected synthetic workflow, not an image-model trial."""
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);self.out=self.root/'final';self.out.mkdir()
        self.layout=self.root/'qa'/'layout';self.layout.mkdir(parents=True)
        self.src=self.root/'reference.png';ref=Image.new('RGB',(1920,1080),'white');draw=ImageDraw.Draw(ref)
        for i in range(9):
            c,r=i%3,i//3;draw.rectangle((c*640,r*360,(c+1)*640-1,(r+1)*360-1),fill=(20+i*21,70+i*7,89))
        ref.save(self.src)
        plan=build_plan((1280,720));(self.layout.parent/'white-layout-plan.json').write_text(json.dumps(plan))
        for i,k in enumerate(EXPECTED):
            dest=self.out/(k+'.png')
            if i<3:
                src=self.root/('working_'+k+'.png');im=Image.new('RGB',(1600,900),'white')
                ImageDraw.Draw(im).rectangle((160,90,1439,809),fill=(50+i*40,80,100));im.save(src)
                receipt=make_layout(src,dest,(160,90,1440,810),(1280,720),reviewed=True,plan=plan)
                (self.layout/(k+'.layout.json')).write_text(json.dumps(receipt))
            elif i==8:ref.resize((1280,720)).save(dest)
            else:Image.new('RGB',(1280,720),(i*20,77,91)).save(dest)
        self.report=validate(self.src,self.out)
        helper=base.ValidationTests();helper.source=self.src;helper.out=self.out
        self.m=helper.record(self.report)
        self.a=hard.AnalysisTests().good();self.a.update(reference_pixel_sha256=self.report['reference_pixel_sha256'],
            geometry_revision=self.m['geometry_revision'],white_layout_plan_sha256=plan['plan_sha256'])
        self.m.update(release_profile_version=1,source_analysis_sha256=analysis_signature(self.a),approved_working_sources=[],open_issues=[])
        self.m['series_review']={'status':'pass','geometry_revision':self.m['geometry_revision'],
             'pixel_sha256_by_id':{r['id']:r['pixel_sha256'] for r in self.report['items']},
             'encoded_sha256_by_id':{r['id']:file_signature(self.out/r['file']) for r in self.report['items']},
             'checks':{k:'pass' for k in SERIES_CHECKS},
             **{k:'SYNTHETIC TEST ONLY, not architecture' for k in ('full_set_observations','small_screen_observations','final_size_detail_observations','color_management_observations')}}
        for i,row in enumerate(self.m['detail_panels']):
            c,r=i%3,i//3;row['detail_role']='material'
            row['source_usage']={'kind':'crop','source_region_xyxy':[c*640,r*360,(c+1)*640,(r+1)*360]}
    def tearDown(self):self.tmp.cleanup()
    def gate(self):return validate_release(self.src,self.out,self.m,self.a,self.layout)
    def test_complete_current_synthetic_release_record_passes(self):
        result=self.gate();self.assertTrue(result['release_record_passed'],result['errors'])
        self.assertFalse(result['image_semantics_verified_by_code']);self.assertFalse(result['aesthetic_quality_verified_by_code'])
    def test_completed_base_record_missing_series_fails(self):
        self.m['series_review']['status']='unreviewed';self.assertFalse(self.gate()['release_record_passed'])
    def test_changed_source_analysis_invalidates_release(self):
        self.a['faces']['R']['unknown_handling']='SYNTHETIC new unreviewed design assumption'
        self.assertFalse(self.gate()['release_record_passed'])

if __name__=='__main__':unittest.main()
