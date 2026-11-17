"""v2.3 synthetic unit tests; not architecture, photography or generative-model tests."""
from pathlib import Path
import copy, json, sys, tempfile, unittest
from PIL import Image, ImageDraw
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
from plan_white_layout import build_plan, validate_plan, signature, estimate_sampling
from prepare_white_canvas import make_layout, verify_receipt
from validate_delivery import preflight_errors
from validate_run import validate_review
import test_validation as oldv
import test_hard_controls as oldh

class PlanTests(unittest.TestCase):
    def test_1080_quarters(self):
        p=build_plan();self.assertEqual((p['target_top_px'],p['target_subject_height_px'],p['target_bottom_px']),(270,540,270));self.assertEqual(validate_plan(p),[])
    def test_other_169_resolution(self):
        p=build_plan((3840,2160));self.assertEqual(p['target_top_px'],540)
    def test_no_malformed_aspect(self):
        with self.assertRaises(ValueError):build_plan((1648,928))
    def test_bad_dimensions(self):
        for size in [(0,0),(-16,-9),(1920.,1080.)]:
            with self.assertRaises(ValueError):build_plan(size)
    def test_tampered_plan_rejected(self):
        p=build_plan();p['target_top_px']=100;self.assertTrue(validate_plan(p))
    def test_rehashed_wrong_quarters_rejected(self):
        p=build_plan();p['target_top_px']=100;p['plan_sha256']=signature(p);self.assertTrue(validate_plan(p))
    def test_sampling_budget(self):
        p=build_plan((800,450));q=estimate_sampling((800,600),(100,100,700,500),p,2)
        self.assertAlmostEqual(q['feature_diameter_final_px_estimate'],1.125);self.assertEqual(q['risk'],'undersampling_risk')
    def test_sampling_thresholds_not_guarantee(self):
        p=build_plan((800,450))
        self.assertEqual(estimate_sampling((800,600),(100,100,700,500),p,5)['risk'],'inspect_carefully')
        self.assertEqual(estimate_sampling((800,600),(100,100,700,500),p,10)['risk'],'inspect_normally')
    def test_invalid_diameter(self):
        for d in (-1,0,float('nan')):
            with self.assertRaises(ValueError):estimate_sampling((800,600),(100,100,700,500),build_plan(),d)
    def test_bad_box(self):
        with self.assertRaises(ValueError):estimate_sampling((800,600),(100,100,900,500),build_plan(),3)

class PixelLayoutTests(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory();self.root=Path(self.t.name);self.src=self.root/'in.png';self.dst=self.root/'out.png'
        im=Image.new('RGBA',(1000,800),(255,255,255,0));ImageDraw.Draw(im).rectangle((100,100,899,699),fill=(60,80,100,255));im.save(self.src)
    def tearDown(self):self.t.cleanup()
    def test_uniform_scale_and_actual_pixels(self):
        p=build_plan((960,540));r=make_layout(self.src,self.dst,(100,100,900,700),(960,540),reviewed=True,plan=p)
        self.assertTrue(r['explicit_layout_plan_supplied']);self.assertEqual(verify_receipt(r,self.dst),[])
        self.assertAlmostEqual(r['top_margin_px'],135);self.assertAlmostEqual(r['bottom_margin_px'],135)
        # Ignore one antialias edge pixel; verify visible object actually moved.
        with Image.open(self.dst) as im:
            self.assertEqual(im.getpixel((480,120)),(255,255,255));self.assertLess(im.getpixel((480,270))[0],100)
            self.assertEqual(im.getpixel((480,420)),(255,255,255))
        self.assertEqual(r['resampling_filter'],'LANCZOS');self.assertFalse(r['lights_and_materials_verified_by_code'])
    def test_mismatched_plan_size_rejected(self):
        with self.assertRaises(ValueError):make_layout(self.src,self.dst,(100,100,900,700),(960,540),reviewed=True,plan=build_plan())
    def test_filter_claim_tampering(self):
        r=make_layout(self.src,self.dst,(100,100,900,700),(960,540),reviewed=True,plan=build_plan((960,540)))
        r['resampling_filter']='NEAREST';self.assertTrue(verify_receipt(r,self.dst))

class NewGateTests(unittest.TestCase):
    def test_source_pattern_analysis_required(self):
        a=oldh.AnalysisTests().good();a.pop('repetitive_patterns');self.assertTrue(preflight_errors(a,'hash'))
    def test_holes_require_located_regions(self):
        a=oldh.AnalysisTests().good();a['repetitive_patterns']['present']=True;self.assertTrue(preflight_errors(a,'hash'))
    def test_camera_pair_plan_required(self):
        a=oldh.AnalysisTests().good();a['paired_camera_plan'].pop('02_05');self.assertTrue(preflight_errors(a,'hash'))
    def test_missing_pattern_check_fails(self):
        f=oldv.ValidationTests();f.setUp()
        try:
            r=f.files();m=f.record(r);m['images'][0]['checks'].pop('repetitive_pattern_integrity')
            self.assertFalse(validate_review(r,m)['review_record_passed'])
        finally:f.tearDown()
    def test_missing_material_state_review_fails(self):
        f=oldv.ValidationTests();f.setUp()
        try:
            r=f.files();m=f.record(r);m['pair_reviews'][0]['paired_composition']['material_state_difference_observed']=''
            self.assertFalse(validate_review(r,m)['review_record_passed'])
        finally:f.tearDown()
    def test_background_only_record_missing_camera_fails(self):
        f=oldv.ValidationTests();f.setUp()
        try:
            r=f.files();m=f.record(r);m['pair_reviews'][1]['paired_composition']['camera_or_framing_difference_observed']=''
            self.assertFalse(validate_review(r,m)['review_record_passed'])
        finally:f.tearDown()
    def test_no_plan_delivery_fails(self):
        f=oldh.DeliveryIntegrationTests();f.setUp()
        try:
            (f.r/'white-layout-plan.json').unlink();self.assertFalse(f.run_gate()['delivery_record_passed'])
        finally:f.tearDown()
    def test_source_plan_binding_fails(self):
        f=oldh.DeliveryIntegrationTests();f.setUp()
        try:
            f.a['white_layout_plan_sha256']='wrong';self.assertFalse(f.run_gate()['delivery_record_passed'])
        finally:f.tearDown()
    def test_different_plan_receipt_fails(self):
        f=oldh.DeliveryIntegrationTests();f.setUp()
        try:
            p=f.layout/'01_white_front.layout.json';r=json.loads(p.read_text());r['layout_plan_sha256']='wrong';p.write_text(json.dumps(r))
            self.assertFalse(f.run_gate()['delivery_record_passed'])
        finally:f.tearDown()
    def test_templates_not_preapproved(self):
        m=json.loads((ROOT/'references/run-manifest.example.json').read_text())
        self.assertTrue(all(r['checks']['repetitive_pattern_integrity']=='unreviewed' for r in m['images']))
        a=json.loads((ROOT/'references/source-analysis.example.json').read_text());self.assertIsNone(a['repetitive_patterns']['present'])

if __name__=='__main__':unittest.main(verbosity=2)
