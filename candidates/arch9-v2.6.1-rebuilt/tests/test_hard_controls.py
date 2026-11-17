"""Tests of numeric layout and record gates; never semantic model benchmarks."""
from pathlib import Path
import copy
import json
import sys
import tempfile
import unittest
from PIL import Image, ImageDraw
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
from prepare_white_canvas import make_layout, verify_receipt
from plan_white_layout import build_plan
from validate_delivery import preflight_errors

class LayoutTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
        self.src=self.root/'src.png';im=Image.new('RGB',(800,600),'white')
        ImageDraw.Draw(im).rectangle((100,100,699,499),fill=(80,100,110));im.save(self.src)
        self.out=self.root/'out.png';self.box=(100,100,700,500)
    def tearDown(self):self.tmp.cleanup()
    def test_exact_margin_and_aspect(self):
        r=make_layout(self.src,self.out,self.box,(800,450),reviewed=True)
        self.assertAlmostEqual(r['top_margin_ratio'],.25);self.assertAlmostEqual(r['bottom_margin_ratio'],.25)
        self.assertEqual(Image.open(self.out).size,(800,450));self.assertEqual(verify_receipt(r,self.out),[])
    def test_no_review_rejected(self):
        with self.assertRaises(ValueError):make_layout(self.src,self.out,self.box,(800,450))
    def test_non_169_rejected(self):
        with self.assertRaises(ValueError):make_layout(self.src,self.out,self.box,(801,450),reviewed=True)
    def test_bad_box_rejected(self):
        with self.assertRaises(ValueError):make_layout(self.src,self.out,(100,100,900,500),(800,450),reviewed=True)
    def test_upscale_requires_permission(self):
        with self.assertRaises(ValueError):make_layout(self.src,self.out,self.box,(3840,2160),reviewed=True)
    def test_revision_never_overwrites(self):
        make_layout(self.src,self.out,self.box,(800,450),reviewed=True)
        with self.assertRaises(ValueError):make_layout(self.src,self.out,self.box,(800,450),reviewed=True)
    def test_changed_output_stale(self):
        r=make_layout(self.src,self.out,self.box,(800,450),reviewed=True)
        with Image.open(self.out) as im:im.putpixel((0,0),(1,2,3));im.save(self.out)
        self.assertTrue(verify_receipt(r,self.out))
    def test_changed_source_stale(self):
        r=make_layout(self.src,self.out,self.box,(800,450),reviewed=True)
        with Image.open(self.src) as im:im.putpixel((0,0),(1,2,3));im.save(self.src)
        self.assertTrue(verify_receipt(r,self.out))
    def test_fake_margin_rejected(self):
        r=make_layout(self.src,self.out,self.box,(800,450),reviewed=True)
        r['subject_box_output'][1]=3
        self.assertTrue(verify_receipt(r,self.out))
    def test_width_limited_not_stretched(self):
        r=make_layout(self.src,self.out,(10,200,790,300),(800,450),reviewed=True)
        self.assertTrue(r['width_limited']);self.assertGreater(r['top_margin_ratio'],.25)
        b=r['subject_box_output'];self.assertAlmostEqual((b[2]-b[0])/(b[3]-b[1]),7.8)

class AnalysisTests(unittest.TestCase):
    def good(self):
        return {'schema_version':2,'anchor_selection':{'first_output_id':'02_white_left','reason':'SYNTHETIC source view choice'},'status':'reviewed','reference_pixel_sha256':'hash','geometry_revision':'g1',
        'repetitive_patterns':{'status':'reviewed','present':False,'regions':[],'observations':'SYNTHETIC no-pattern assertion.'},
        'paired_camera_plan':{k:{'same_side':True,'capture_distance_or_framing_change':'SYNTHETIC plan.','site_foreground_plan':'SYNTHETIC plan.'} for k in ('01_04','02_05','03_06')},
        'faces':{f:{'visibility':'visible','evidence':'Synthetic test evidence'} for f in ('F','L','R')},
        'landmarks':[{'id':f,'face':f,'source':'observed','description':'Synthetic marker'} for f in ('F','L','R','roof')],
        'camera_plan':{'01_white_front':{'visible_planes':['F']},'02_white_left':{'visible_planes':['F','L']},'03_white_right':{'visible_planes':['F','R']}}}
    def test_valid_record_not_geometry(self):self.assertEqual(preflight_errors(self.good(),'hash'),[])
    def test_missing_analysis_fails(self):self.assertTrue(preflight_errors({},'hash'))
    def test_source_changed(self):self.assertTrue(preflight_errors(self.good(),'other'))
    def test_duplicate_left_plan_fails(self):
        d=self.good();d['camera_plan']['03_white_right']['visible_planes']=['F','L'];self.assertTrue(preflight_errors(d,'hash'))
    def test_hidden_side_needs_policy(self):
        d=self.good();d['faces']['R']['visibility']='hidden';self.assertTrue(preflight_errors(d,'hash'))
    def test_template_not_preapproved(self):
        d=json.loads((ROOT/'references/source-analysis.example.json').read_text())
        self.assertTrue(preflight_errors(d,'hash'))
    def test_manifest_observation_null(self):
        d=json.loads((ROOT/'references/run-manifest.example.json').read_text())
        self.assertTrue(all(i['observed_view'] is None for i in d['images']))

class DeliveryIntegrationTests(unittest.TestCase):
    def setUp(self):
        from validate_outputs import EXPECTED, validate
        from validate_run import VIEWS
        self.tmp=tempfile.TemporaryDirectory();self.r=Path(self.tmp.name)
        self.src=self.r/'reference.png';Image.new('RGB',(320,180),(200,209,210)).save(self.src)
        self.out=self.r/'final';self.out.mkdir();self.layout=self.r/'layout';self.layout.mkdir()
        self.plan=build_plan((160,90))
        (self.r/'white-layout-plan.json').write_text(json.dumps(self.plan))
        for n,key in enumerate(EXPECTED):
            if n<3:
                src=self.r/f'white_{n}.png';im=Image.new('RGB',(320,180),'white')
                ImageDraw.Draw(im).rectangle((40,20,279,159),fill=(70+n*20,90,100));im.save(src)
                receipt=make_layout(src,self.out/(key+'.png'),(40,20,280,160),(160,90),reviewed=True,plan=self.plan)
                (self.layout/(key+'.layout.json')).write_text(json.dumps(receipt))
            else:Image.new('RGB',(160,90),(n*20,60,70)).save(self.out/(key+'.png'))
        report=validate(self.src,self.out)
        self.m=json.loads((ROOT/'references/run-manifest.example.json').read_text())
        self.m.update(reference_pixel_sha256=report['reference_pixel_sha256'],geometry_revision='TEST_ONLY')
        for row,file in zip(self.m['images'],report['items']):
            row.update(pixel_sha256=file['pixel_sha256'],geometry_revision='TEST_ONLY',observed_view=VIEWS[row['id']],status='pass',observations='SYNTHETIC RECORD ONLY; not architectural inspection.')
            row['checks']={k:'pass' for k in row['checks']}
            row['view_evidence']={'landmark_ids':['F','L'],'occlusion_and_plane_observation':'SYNTHETIC evidence record only.'}
        for pair in self.m['pair_reviews']:
            pair.update(status='pass',observations='SYNTHETIC pair assertion only.')
            if 'paired_composition' in pair:pair['paired_composition']={'status':'pass','same_physical_side':True,
                'camera_or_framing_difference_observed':'SYNTHETIC camera difference assertion ONLY.',
                'foreground_and_depth_observed':'SYNTHETIC depth assertion ONLY.',
                'material_state_difference_observed':'SYNTHETIC surface state assertion ONLY.'}
        for panel in self.m['construction_panels']:
            panel.update(observed_view={'08a':'site','08b':'right','08c':'left','08d':'front'}[panel['id']],status='pass',scale_check='pass',projection_check='pass',operating_equipment_present=False,observations='SYNTHETIC panel assertion only.')
        self.m['construction_panels'][0].update(frame_erected=False,materials_ready=True,workers_preparing=True,delivery_truck_present=True)
        from fixture_bindings import add_current_bindings
        add_current_bindings(self.m,report,self.out,self.src)
        self.a=AnalysisTests().good();self.a.update(reference_pixel_sha256=report['reference_pixel_sha256'],geometry_revision='TEST_ONLY',white_layout_plan_sha256=self.plan['plan_sha256'])
    def tearDown(self):self.tmp.cleanup()
    def run_gate(self):
        from validate_delivery import validate_delivery
        return validate_delivery(self.src,self.out,self.m,self.a,self.layout)
    def test_complete_record_pass_not_geometry_proof(self):
        r=self.run_gate();self.assertTrue(r['delivery_record_passed'],r['errors']);self.assertFalse(r['geometry_verified_by_code'])
    def test_missing_layout_rejected(self):
        (self.layout/'03_white_right.layout.json').unlink();self.assertFalse(self.run_gate()['delivery_record_passed'])
    def test_missing_source_analysis_rejected(self):
        self.a={};self.assertFalse(self.run_gate()['delivery_record_passed'])
    def test_no_observed_right_evidence_rejected(self):
        self.m['images'][2]['view_evidence']={};self.assertFalse(self.run_gate()['delivery_record_passed'])

if __name__=='__main__':unittest.main()
