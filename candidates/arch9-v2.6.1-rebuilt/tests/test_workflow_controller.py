"""Controller tests: synthetic shapes/declared observations, NOT vision accuracy."""
import copy,json,sys,tempfile,unittest
from pathlib import Path
from PIL import Image,ImageDraw
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
from workflow_controller import Run,WorkflowError,CHECKS,EXPECTED,CHILDREN,KIND,VIEW,capabilities_errors,read_json,write_json,image_is_current
from validate_outputs import inspect_image
import test_hard_controls as fixtures

class ControllerTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.p=Path(self.tmp.name)
  self.ref=self.p/'source.png';Image.new('RGB',(256,144),(222,211,204)).save(self.ref)
  self.a=fixtures.AnalysisTests().good();self.a['reference_pixel_sha256']=inspect_image(self.ref)[2]
  self.r=Run.create(self.p/'run',self.ref,self.a,{},(1280,720),offline_replay=True)
  self.n=0
 def tearDown(self):self.tmp.cleanup()
 def candidate(self,size=(1280,720)):
  self.n+=1;p=self.p/f'candidate-{self.n}.png';im=Image.new('RGB',size,'white')
  ImageDraw.Draw(im).rectangle((180,100,size[0]-180,size[1]-100),fill=(40+self.n*4,70+self.n*3,100+self.n))
  im.save(p);return p
 def obs(self,asset,key,**overrides):
  o={'candidate_pixel_sha256':asset['pixel_sha256'],'observed_kind':KIND[key],
     'observed_layout':'2x2' if key=='08_construction_grid' else '3x3' if key=='09_detail_grid' else 'single',
     'observed_view':VIEW[key],'verdict':'accept','evidence':'SYNTHETIC TEST assertion; not visual validation of architecture.',
     'checks':{k:'pass' for k in CHECKS},'operating_equipment_present':False,
     'synthetic_disclosure_visible':True,'frame_erected':False,'truck_and_materials_present':True,'farther_than_day_verified':True,
     'emissive_lights_visible':False,'complete_subject_reviewed':True,'subject_box':[180,100,1101,621]}
  planes={'front':['F'],'left':['F','L'],'right':['F','R']}.get(VIEW[key],[])
  if planes:o['view_evidence']={'landmark_ids':planes+(['roof'] if len(planes)==1 else []),'visible_planes':planes,'occlusion_and_plane_observation':'SYNTHETIC view evidence, not a real image judgement.'}
  o.update(overrides);return o
 def accept(self,key=None):
  b=self.r.checkout(key);t=b['ticket'];k=t['job_id'];token=t['token']
  asset=self.r.compose(token) if t['operation']=='compose_local' else self.r.submit(token,self.candidate())
  result=self.r.review(token,self.obs(asset,k))
  if result['status']=='layout_pending':
   result=self.r.layout(token);a=result['asset']
   result=self.r.approve_layout(token,{'candidate_pixel_sha256':a['pixel_sha256'],'verdict':'accept','complete_outline_and_final_texture_checked':True,'evidence':'SYNTHETIC TEST review after deterministic layout.'})
  return k,result
 def anchors(self):
  self.accept('02_white_left');self.accept('01_white_front');self.accept('03_white_right')
 def test_live_init_blocks_unverified_capabilities(self):
  with self.assertRaises(WorkflowError):Run.create(self.p/'live',self.ref,self.a,{},(1280,720))
 def test_context_inferred_needs_actual_scope_evidence(self):
  c={k:{'status':'verified','evidence':'TEST ONLY fabricated capability'} for k in ('image_generation','reference_binding','single_job_scoping','image_readback','python_postprocess')};c['request_contract']='context_inferred'
  self.assertTrue(capabilities_errors(c));c['scoping_probe_evidence']='TEST ONLY probe evidence';self.assertFalse(capabilities_errors(c))
 def test_source_supported_first_anchor(self):self.assertEqual(self.r.checkout()['ticket']['job_id'],'02_white_left')
 def test_unknown_source_hash_rejected(self):
  a=copy.deepcopy(self.a);a['reference_pixel_sha256']='no'
  with self.assertRaises(WorkflowError):Run.create(self.p/'bad',self.ref,a,{},(1280,720),offline_replay=True)
 def test_init_does_not_reset_existing_run(self):
  with self.assertRaises(WorkflowError):Run.create(self.r.root,self.ref,self.a,{},(1280,720),offline_replay=True)
 def test_only_one_active_job(self):
  self.r.checkout()
  with self.assertRaises(WorkflowError):self.r.checkout()
 def test_scene_cannot_start_before_anchor(self):
  with self.assertRaises(WorkflowError):self.r.checkout('04_outdoor_front')
 def test_stale_token_cannot_submit(self):
  self.r.checkout()
  with self.assertRaises(WorkflowError):self.r.submit('wrong',self.candidate())
 def test_missing_result_path_not_silently_replaced(self):
  t=self.r.checkout()['ticket']
  with self.assertRaises(WorkflowError):self.r.submit(t['token'],self.p/'missing.png')
  self.assertEqual(self.r.job(t['job_id'])['status'],'dispatched')
 def test_shared_temporary_filename_snapshotted(self):
  t=self.r.checkout()['ticket'];p=self.candidate();a=self.r.submit(t['token'],p)
  Image.new('RGB',(1280,720),(10,20,30)).save(p)
  self.assertTrue(image_is_current(a));self.assertNotEqual(a['pixel_sha256'],inspect_image(p)[2])
 def test_reference_cannot_count_as_output(self):
  t=self.r.checkout()['ticket']
  with self.assertRaises(WorkflowError):self.r.submit(t['token'],self.ref)
 def test_first_collage_rejected(self):
  t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate())
  z=self.r.review(t['token'],self.obs(a,t['job_id'],observed_layout='multi_panel'))
  self.assertEqual(z['status'],'pending');self.assertEqual(self.r.status()['accepted_final_count'],0)
 def test_two_collages_halt_route(self):
  for _ in range(2):
   t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate());z=self.r.review(t['token'],self.obs(a,t['job_id'],observed_layout='multi_panel'))
  self.assertTrue(z['run_halted'])
  with self.assertRaises(WorkflowError):self.r.checkout()
 def test_wrong_category_not_counted(self):
  t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate())
  self.r.review(t['token'],self.obs(a,t['job_id'],observed_kind='night'))
  self.assertEqual(self.r.status()['accepted_final_count'],0)
 def test_wrong_view_blocks_after_two_attempts(self):
  for _ in range(2):
   t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate());self.r.review(t['token'],self.obs(a,t['job_id'],observed_view='right'))
  self.assertEqual(self.r.job('02_white_left')['status'],'blocked')
  with self.assertRaises(WorkflowError):self.r.checkout('02_white_left')
 def test_white_requires_actual_layout_before_acceptance(self):
  t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate());z=self.r.review(t['token'],self.obs(a,t['job_id']))
  self.assertEqual(z['status'],'layout_pending');self.assertEqual(self.r.status()['accepted_final_count'],0)
 def test_white_lights_not_allowed(self):
  t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate())
  with self.assertRaises(WorkflowError):self.r.review(t['token'],self.obs(a,t['job_id'],emissive_lights_visible=True))
 def test_exact_layout_180_360_180_at_720(self):
  t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate());self.r.review(t['token'],self.obs(a,t['job_id']));z=self.r.layout(t['token'])
  self.assertAlmostEqual(z['top_px'],180);self.assertAlmostEqual(z['bottom_px'],180)
 def test_layout_needs_final_readback(self):
  t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate());self.r.review(t['token'],self.obs(a,t['job_id']));self.r.layout(t['token'])
  with self.assertRaises(WorkflowError):self.r.approve_layout(t['token'],{})
 def test_cannot_regenerate_accepted_anchor(self):
  self.accept()
  with self.assertRaises(WorkflowError):self.r.checkout('02_white_left')
 def test_state_survives_reload(self):
  self.accept();r=Run(self.r.root);self.assertEqual(r.status()['accepted_final_count'],1)
 def test_forged_review_hash_blocked(self):
  t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate())
  with self.assertRaises(WorkflowError):self.r.review(t['token'],self.obs(a,t['job_id'],candidate_pixel_sha256='wrong'))
 def test_modified_candidate_blocked(self):
  t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate());Image.new('RGB',(1280,720),'black').save(a['path'])
  with self.assertRaises(WorkflowError):self.r.review(t['token'],self.obs(a,t['job_id']))
 def test_analysis_change_invalidates_use(self):
  a=read_json(self.r.root/'qa/source-analysis.json');a['geometry_revision']='changed';write_json(self.r.root/'qa/source-analysis.json',a)
  with self.assertRaises(WorkflowError):self.r.checkout()
 def test_dependency_invalidated_not_kept_in_final(self):
  self.anchors();self.accept('04_outdoor_front');self.r.invalidate('01_white_front','Synthetic structure correction')
  self.assertEqual(self.r.job('04_outdoor_front')['status'],'stale');self.assertFalse((self.r.root/'final/04_outdoor_front.png').exists())
 def test_retry_stale_does_not_reset_budget(self):
  self.anchors();self.r.invalidate('01_white_front','Synthetic correction');self.r.retry_stale('01_white_front','Recheck after correction')
  self.assertEqual(self.r.job('01_white_front')['attempts'],1);self.assertEqual(self.r.checkout('01_white_front')['ticket']['attempt'],2)
 def test_no_complete_claim_with_two_images(self):
  self.accept();self.accept('01_white_front');self.assertEqual(len(self.r.status()['missing_final_ids']),7)
  with self.assertRaises(WorkflowError):self.r.release(self.p/'nonexistent.json')
 def test_evaluation_never_publishes(self):
  with self.assertRaisesRegex(WorkflowError,'Offline'):self.r.release(self.p/'none.json')
 def test_single_job_brief_has_no_other_shot_instructions(self):
  z=self.r.checkout();self.assertIn('ONE single white',z['current_job_only']);self.assertNotIn('3x3',z['current_job_only']);self.assertNotIn('night',z['current_job_only'])
 def test_scene_brief_does_not_inherit_white_background(self):
  self.anchors();z=self.r.checkout('05_outdoor_left');self.assertTrue(z['current_job_only'].startswith('ONE single outdoor'));self.assertNotIn('ALL fixed emissive lights OFF',z['current_job_only'])
 def construction_for_label_test(self):
  self.anchors()
  for k in ('08a','08b','08c','08d'):self.accept(k)
  ticket=self.r.checkout('08_construction_grid')['ticket'];asset=self.r.compose(ticket['token'])
  return ticket,asset
 def test_construction_label_field_optional(self):
  ticket,asset=self.construction_for_label_test();o=self.obs(asset,'08_construction_grid');o.pop('synthetic_disclosure_visible')
  self.r.review(ticket['token'],o);self.assertEqual(self.r.job('08_construction_grid')['status'],'accepted')
 def test_construction_label_false_allowed(self):
  ticket,asset=self.construction_for_label_test();o=self.obs(asset,'08_construction_grid',synthetic_disclosure_visible=False)
  self.r.review(ticket['token'],o);self.assertEqual(self.r.job('08_construction_grid')['status'],'accepted')
 def test_construction_no_label_still_blocks_equipment(self):
  ticket,asset=self.construction_for_label_test();o=self.obs(asset,'08_construction_grid',synthetic_disclosure_visible=False,operating_equipment_present=True)
  with self.assertRaises(WorkflowError):self.r.review(ticket['token'],o)
 def test_compose_is_not_a_model_call(self):
  self.anchors()
  for k in ('08a','08b','08c','08d'):self.accept(k)
  z=self.r.checkout('08_construction_grid');self.assertEqual(z['ticket']['operation'],'compose_local')
  with self.assertRaises(WorkflowError):self.r.submit(z['ticket']['token'],self.candidate())
  a=self.r.compose(z['ticket']['token']);self.assertEqual(a['size'],[1280,720])
 def test_composite_missing_child_not_ready(self):
  self.anchors()
  with self.assertRaises(WorkflowError):self.r.checkout('08_construction_grid')
 def test_all_jobs_complete_nine_final_files_not_twenty_two(self):
  while self.r.available():self.accept()
  s=self.r.status();self.assertEqual(s['accepted_final_count'],9);self.assertFalse(s['missing_final_ids']);self.assertEqual(len(list((self.r.root/'final').iterdir())),9);self.assertFalse(s['released'])
 def test_day_can_not_submit_extra_image_to_fill_different_job(self):
  self.anchors();self.accept('04_outdoor_front');a=self.r.job('04_outdoor_front')['asset'];t=self.r.checkout('05_outdoor_left')['ticket']
  with self.assertRaises(WorkflowError):self.r.submit(t['token'],a['path'])
 def test_subtle_aspect_error_normalizes_without_stretch(self):
  self.anchors();t=self.r.checkout('04_outdoor_front')['ticket'];self.r.submit(t['token'],self.candidate((1312,740)));a=self.r.normalize(t['token'])
  self.assertEqual(a['size'],[1280,720]);self.assertLessEqual(self.r.job('04_outdoor_front')['normalization']['uniform_scale'],1)
 def test_large_aspect_error_not_stretched(self):
  self.anchors();t=self.r.checkout('04_outdoor_front')['ticket'];self.r.submit(t['token'],self.candidate((1280,1000)))
  with self.assertRaises(WorkflowError):self.r.normalize(t['token'])
 def test_cancellation_consumes_attempt(self):
  t=self.r.checkout()['ticket'];self.r.fail(t['token'],'interrupted','Synthetic interruption, no result available');self.assertEqual(self.r.checkout()['ticket']['attempt'],2)
 def test_candidate_cannot_cite_invented_landmark(self):
  t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate());o=self.obs(a,t['job_id']);o['view_evidence']['landmark_ids']=['made_up','also_made_up']
  with self.assertRaises(WorkflowError):self.r.review(t['token'],o)
 def test_candidate_opposite_wall_evidence_rejected(self):
  t=self.r.checkout()['ticket'];a=self.r.submit(t['token'],self.candidate());o=self.obs(a,t['job_id']);o['view_evidence']['landmark_ids']=['F','R']
  with self.assertRaises(WorkflowError):self.r.review(t['token'],o)
 def test_geometry_failure_keeps_valid_independent_branches(self):
  self.accept('02_white_left');self.accept('01_white_front')
  for _ in range(2):
   t=self.r.checkout('03_white_right')['ticket'];a=self.r.submit(t['token'],self.candidate());self.r.review(t['token'],self.obs(a,'03_white_right',observed_view='left'))
  self.assertEqual(self.r.job('03_white_right')['status'],'blocked')
  self.assertIn('04_outdoor_front',self.r.available());self.assertNotIn('06_outdoor_right',self.r.available())
 def test_source_analysis_first_phase_cannot_be_skipped(self):
  self.accept('02_white_left');self.accept('01_white_front')
  with self.assertRaises(WorkflowError):self.r.checkout('04_outdoor_front')
 def test_unknown_failure_code_not_hidden(self):
  t=self.r.checkout()['ticket']
  with self.assertRaises(WorkflowError):self.r.fail(t['token'],'imaginary','Synthetic reason')

if __name__=='__main__':unittest.main()
