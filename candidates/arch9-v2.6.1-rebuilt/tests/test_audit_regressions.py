"""v2.4 regression/adversarial tests; no generative images or semantic judging."""
from pathlib import Path
import copy,json,sys,unittest
from PIL import Image,ImageDraw
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
import test_validation as base
import test_hard_controls as hard
from validate_run import validate_review
from prepare_white_canvas import make_layout,verify_receipt
from validate_outputs import inspect_image
from validate_delivery import preflight_errors
from white_pixel_audit import audit_white_bands
from audit_evidence import region_digest

class BindingRegressions(unittest.TestCase):
    def setUp(self):
        self.f=base.ValidationTests();self.f.setUp();self.r=self.f.files();self.m=self.f.record(self.r)
    def tearDown(self):self.f.tearDown()
    def gate(self):return validate_review(self.r,self.m)
    def test_current_synthetic_records_pass(self):self.assertTrue(self.gate()['review_record_passed'])
    def test_stale_pair_after_single_image_refresh(self):
        Image.new('RGB',(160,90),(221,2,3)).save(self.f.out/'04_outdoor_front.png');self.r=self.f.files()
        self.m['images'][3]['pixel_sha256']=self.r['items'][3]['pixel_sha256']
        result=self.gate();self.assertFalse(result['review_record_passed']);self.assertTrue(any('stale pixels' in e for e in result['errors']))
    def test_pair_binding_required(self):
        self.m['pair_reviews'][0].pop('pixel_sha256_by_id');self.assertFalse(self.gate()['review_record_passed'])
    def test_pair_geometry_mismatch(self):
        self.m['pair_reviews'][0]['geometry_revision']='OLD';self.assertFalse(self.gate()['review_record_passed'])
    def test_night_no_measured_boxes(self):
        self.m['pair_reviews'][-1]['framing_measurements']['day_subject_box']=None;self.assertFalse(self.gate()['review_record_passed'])
    def test_night_same_size_rejected(self):
        f=self.m['pair_reviews'][-1]['framing_measurements'];f['night_subject_box']=f['day_subject_box'];self.assertFalse(self.gate()['review_record_passed'])
    def test_night_guidance_exception_explicit(self):
        f=self.m['pair_reviews'][-1]['framing_measurements'];f['night_subject_box']=[0,0,140,90]
        self.assertFalse(self.gate()['review_record_passed'])
        f['night_subject_box']=[24,12,136,78];f['outside_target_reason']='Synthetic composition exception explicitly documented.'
        self.assertTrue(self.gate()['review_record_passed'])
    def test_detail_cells_not_optional(self):
        self.m.pop('detail_panels');self.assertFalse(self.gate()['review_record_passed'])
    def test_detail_cell_count(self):
        self.m['detail_panels'].pop();self.assertFalse(self.gate()['review_record_passed'])
    def test_detail_cell_source_changed(self):
        self.m['detail_panels'][0]['source_pixel_sha256']='OLD';self.assertFalse(self.gate()['review_record_passed'])
    def test_detail_cannot_be_own_source(self):
        self.m['detail_panels'][0]['source_file']=str(self.f.out/'09_detail_grid.png');self.assertFalse(self.gate()['review_record_passed'])
    def test_detail_stale_final_cell_hash(self):
        self.m['detail_panels'][0]['region_pixel_sha256']='OLD';self.assertFalse(self.gate()['review_record_passed'])
    def test_construction_stale_parent_hash(self):
        self.m['construction_panels'][0]['parent_pixel_sha256']='OLD';self.assertFalse(self.gate()['review_record_passed'])
    def test_swapped_cell_region_rejected(self):
        a,b=self.m['construction_panels'][:2];a['region_xyxy']=b['region_xyxy'];a['region_pixel_sha256']=b['region_pixel_sha256'];self.assertFalse(self.gate()['review_record_passed'])
    def test_nonfinite_grid_region(self):
        self.m['detail_panels'][0]['region_xyxy']=[float('nan'),0,20,20];self.assertFalse(self.gate()['review_record_passed'])
    def test_old_schema_rejected(self):
        self.m['schema_version']=1;self.assertFalse(self.gate()['review_record_passed'])

class GeometryEvidenceRegressions(unittest.TestCase):
    def setUp(self):self.f=hard.DeliveryIntegrationTests();self.f.setUp()
    def tearDown(self):self.f.tearDown()
    def test_complete_synthetic_gate(self):
        r=self.f.run_gate();self.assertTrue(r['delivery_record_passed'],r['errors'])
    def test_missing_landmark_cannot_count_as_right_evidence(self):
        self.f.m['images'][2]['view_evidence']['landmark_ids']=['F','MISSING'];self.assertFalse(self.f.run_gate()['delivery_record_passed'])
    def test_right_evidence_must_include_right_plane(self):
        self.f.m['images'][2]['view_evidence']['landmark_ids']=['F','roof'];self.assertFalse(self.f.run_gate()['delivery_record_passed'])
    def test_front_cannot_claim_side_wall_visible(self):
        self.f.m['images'][0]['view_evidence']['landmark_ids']=['F','L'];self.assertFalse(self.f.run_gate()['delivery_record_passed'])
    def test_unique_landmarks_required(self):
        self.f.m['images'][2]['view_evidence']['landmark_ids']=['F','F'];self.assertFalse(self.f.run_gate()['delivery_record_passed'])
    def test_detail_unknown_landmark_rejected(self):
        self.f.m['detail_panels'][0]['landmark_ids']=['MISSING'];self.assertFalse(self.f.run_gate()['delivery_record_passed'])
    def test_no_anchor_reason_rejected(self):
        self.f.a['anchor_selection']['reason']='';self.assertFalse(self.f.run_gate()['delivery_record_passed'])
    def test_null_is_not_source_evidence(self):
        self.f.a['faces']['R']['evidence']=None;self.assertTrue(preflight_errors(self.f.a,self.f.a['reference_pixel_sha256']))
    def test_null_pattern_observation_is_not_evidence(self):
        self.f.a['repetitive_patterns']['observations']=None;self.assertFalse(self.f.run_gate()['delivery_record_passed'])
    def test_wrong_json_container_fails_closed(self):
        self.assertTrue(preflight_errors([], 'x'))

class NumericRegressions(unittest.TestCase):
    def setUp(self):
        self.f=hard.LayoutTests();self.f.setUp();self.r=make_layout(self.f.src,self.f.out,self.f.box,(800,450),reviewed=True)
    def tearDown(self):self.f.tearDown()
    def gate(self):return verify_receipt(self.r,self.f.out)
    def test_nan_translation_rejected(self):
        self.r['translation'][0]=float('nan');self.assertTrue(self.gate())
    def test_infinite_margin_rejected(self):
        self.r['top_margin_px']=float('inf');self.assertTrue(self.gate())
    def test_boolean_coordinate_rejected(self):
        self.r['subject_box_source'][0]=True;self.assertTrue(self.gate())
    def test_source_dimensions_not_trusted(self):
        self.r['source_size']=[1,1];self.assertTrue(self.gate())
    def test_width_flag_not_trusted(self):
        self.r['width_limited']=True;self.assertTrue(self.gate())
    def test_output_path_not_trusted(self):
        self.r['output_file']=str(self.f.root/'other.png');self.assertTrue(self.gate())
    def test_incorrect_source_box_rejected(self):
        self.r['subject_box_source'][2]=99999;self.assertTrue(self.gate())
    def test_margin_ratio_not_trusted(self):
        self.r['top_margin_ratio']=.49;self.assertTrue(self.gate())
    def test_upscale_disclosure_not_trusted(self):
        self.r['interpolated_upscale']=True;self.assertTrue(self.gate())
    def test_direct_pixels_black_content_above_subject(self):
        with Image.open(self.f.out) as im:
            out=im.copy();ImageDraw.Draw(out).rectangle((100,20,300,70),fill='black');out.save(self.f.out)
        # Even refreshing the checksum cannot hide nonwhite content in a blank band.
        self.r['output_pixel_sha256']=inspect_image(self.f.out)[2]
        self.r['actual_white_band_scan']=audit_white_bands(self.f.out,self.r['subject_box_output'])
        self.assertTrue(any('nonwhite' in e for e in self.gate()))
    def test_scan_is_not_semantic_segmentation(self):
        scan=audit_white_bands(self.f.out,self.r['subject_box_output'])
        self.assertTrue(scan['passed']);self.assertIn('does not identify',scan['limitation'])

if __name__=='__main__':unittest.main()
