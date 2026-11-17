"""Synthetic validator tests only; not tests of an image-generation model."""
from __future__ import annotations
import copy
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
from validate_outputs import EXPECTED, validate, parse_aspect_ratio
from validate_run import validate_review, VIEWS

class ValidationTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        root=Path(self.temp.name)
        self.source=root/'source.png'
        # Different source ratio: output ratio must stay 16:9.
        Image.new('RGB',(173,101),(234,231,219)).save(self.source)
        self.out=root/'final';self.out.mkdir()
        for n,stem in enumerate(EXPECTED):
            Image.new('RGB',(160,90),(n*21+4,71,109)).save(self.out/(stem+'.png'))
    def tearDown(self):self.temp.cleanup()
    def files(self):return validate(self.source,self.out)
    def record(self,report=None):
        report=report or self.files()
        m=json.loads((ROOT/'references/run-manifest.example.json').read_text())
        m['reference_pixel_sha256']=report['reference_pixel_sha256']
        m['geometry_revision']='TEST_SYNTHETIC_ONLY'
        for item,entry in zip(m['images'],report['items']):
            item['pixel_sha256']=entry['pixel_sha256'];item['geometry_revision']=m['geometry_revision']
            item['observed_view']=VIEWS[item['id']]  # Synthetic fixture assertion, not production inference.
            item['status']='pass';item['observations']='SYNTHETIC TEST ASSERTION, not a visual building review.'
            item['checks']={k:'pass' for k in item['checks']}
        for pair in m['pair_reviews']:
            pair['status']='pass';pair['observations']='SYNTHETIC TEST PAIR.'
            if 'paired_composition' in pair:pair['paired_composition']={'status':'pass','same_physical_side':True,
                'camera_or_framing_difference_observed':'SYNTHETIC camera difference assertion ONLY.',
                'foreground_and_depth_observed':'SYNTHETIC depth assertion ONLY.',
                'material_state_difference_observed':'SYNTHETIC surface state assertion ONLY.'}
        for panel in m['construction_panels']:
            panel['observed_view']={'08a':'site','08b':'right','08c':'left','08d':'front'}[panel['id']]  # Test fixture only.
            panel.update(status='pass',scale_check='pass',projection_check='pass',operating_equipment_present=False,observations='SYNTHETIC TEST PANEL.')
        m['construction_panels'][0].update(frame_erected=False,materials_ready=True,workers_preparing=True,delivery_truck_present=True)
        from fixture_bindings import add_current_bindings
        add_current_bindings(m,report,self.out,self.source)
        return m
    def test_01_nine_distinct_exact_ratio_pass(self):self.assertTrue(self.files()['file_checks_passed'])
    def test_02_source_ratio_not_reused(self):self.assertEqual(self.files()['target_aspect_label'],'16:9')
    def test_03_missing_output_fails(self):
        (self.out/'03_white_right.png').unlink();self.assertFalse(self.files()['file_checks_passed'])
    def test_04_wrong_ratio_fails(self):
        Image.new('RGB',(160,100)).save(self.out/'04_outdoor_front.png');self.assertFalse(self.files()['file_checks_passed'])
    def test_05_duplicate_pixels_fail(self):
        shutil.copyfile(self.out/'01_white_front.png',self.out/'02_white_left.png');self.assertFalse(self.files()['file_checks_passed'])
    def test_06_corrupt_image_fails(self):
        (self.out/'07_night.png').write_bytes(b'broken');self.assertFalse(self.files()['file_checks_passed'])
    def test_07_extra_image_fails(self):
        Image.new('RGB',(160,90)).save(self.out/'contact_sheet.png');self.assertFalse(self.files()['file_checks_passed'])
    def test_08_ambiguous_same_stem_fails(self):
        Image.new('RGB',(160,90)).save(self.out/'01_white_front.jpg');self.assertFalse(self.files()['file_checks_passed'])
    def test_09_original_copy_fails(self):
        Image.new('RGB',(160,90),(234,231,219)).save(self.source)
        shutil.copyfile(self.source,self.out/'04_outdoor_front.png');self.assertFalse(self.files()['file_checks_passed'])
    def test_10_explicit_aspect_override(self):
        for n,stem in enumerate(EXPECTED):Image.new('RGB',(120,90),(n*19,22,55)).save(self.out/(stem+'.png'))
        self.assertTrue(validate(self.source,self.out,target_ratio=(4,3))['file_checks_passed'])
    def test_11_mixed_size_warning(self):
        Image.new('RGB',(320,180),(23,34,45)).save(self.out/'09_detail_grid.png')
        self.assertTrue(self.files()['warnings']);self.assertTrue(self.files()['file_checks_passed'])
    def test_12_invalid_tolerance_rejected(self):
        with self.assertRaises(ValueError):validate(self.source,self.out,tolerance_px=float('nan'))
    def test_13_unreviewed_template_fails(self):
        m=json.loads((ROOT/'references/run-manifest.example.json').read_text())
        self.assertFalse(validate_review(self.files(),m)['review_record_passed'])
    def test_14_complete_synthetic_records_pass_not_visual_proof(self):
        r=self.files();result=validate_review(r,self.record(r))
        self.assertTrue(result['review_record_passed']);self.assertFalse(result['image_semantics_checked_by_script'])
    def test_15_wrong_right_view_label_fails(self):
        r=self.files();m=self.record(r);m['images'][2]['observed_view']='left'
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_16_missing_pair_fails(self):
        r=self.files();m=self.record(r);m['pair_reviews'].pop()
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_17_stale_image_detected(self):
        r=self.files();m=self.record(r);Image.new('RGB',(160,90),(12,15,17)).save(self.out/'03_white_right.png')
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_18_missing_specific_observation_fails(self):
        r=self.files();m=self.record(r);m['images'][2]['observations']=' '
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_19_stage_one_frame_fails(self):
        r=self.files();m=self.record(r);m['construction_panels'][0]['frame_erected']=True
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_20_same_construction_angles_fail(self):
        r=self.files();m=self.record(r)
        for panel in m['construction_panels'][1:]:panel['observed_view']='left'
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_21_operating_equipment_fails(self):
        r=self.files();m=self.record(r);m['construction_panels'][3]['operating_equipment_present']=True
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_22_missing_truck_fails(self):
        r=self.files();m=self.record(r);m['construction_panels'][0]['delivery_truck_present']=False
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_23_geometry_revision_mismatch_fails(self):
        r=self.files();m=self.record(r);m['images'][5]['geometry_revision']='OTHER'
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_24_update_mode_cannot_count_as_images(self):
        r=self.files();m=self.record(r);m['mode']='update_skill'
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_25_unreviewed_check_fails(self):
        r=self.files();m=self.record(r);m['images'][0]['checks']['coherent_projection']='unreviewed'
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_26_source_changed_detected(self):
        r=self.files();m=self.record(r);Image.new('RGB',(173,101),(33,34,35)).save(self.source)
        self.assertFalse(validate_review(r,m)['review_record_passed'])

    def test_27_missing_night_distance_check_fails(self):
        r=self.files();m=self.record(r)
        m['images'][6]['checks'].pop('farther_than_day_front')
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_28_unreviewed_night_context_fails(self):
        r=self.files();m=self.record(r)
        m['images'][6]['checks']['expanded_night_context']='unreviewed'
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_29_missing_day_night_composition_pair_fails(self):
        r=self.files();m=self.record(r)
        m['pair_reviews']=[p for p in m['pair_reviews'] if p['ids']!=['04_outdoor_front','07_night']]
        self.assertFalse(validate_review(r,m)['review_record_passed'])
    def test_30_day_night_pair_without_observation_fails(self):
        r=self.files();m=self.record(r)
        for p in m['pair_reviews']:
            if p['ids']==['04_outdoor_front','07_night']:p['observations']=' '
        self.assertFalse(validate_review(r,m)['review_record_passed'])

if __name__=='__main__':unittest.main(verbosity=2)
