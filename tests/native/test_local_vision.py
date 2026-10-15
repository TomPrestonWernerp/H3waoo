import json
import sys
import tempfile
import unittest
from pathlib import Path
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'runtime'))
from local_vision import inspect_visual


class LocalVisionTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(dir='D:/MinMaxH3/temp')
        self.root = Path(self.directory.name)
        self.image = self.root / 'candidate.png'
        Image.new('RGB', (96, 64), 'blue').save(self.image)
        self.calls = []

    def tearDown(self):
        self.directory.cleanup()

    def infer(self, params, **changes):
        self.calls.append(params)
        intent = json.loads(params['messages'][1]['content'][-1]['text'])
        report = {'visible_count': len(intent['expected_visible_people']), 'identity_checks': [{'name': name, 'status': 'pass', 'reason': 'matching fixed reference'} for name in intent['check_identities_in_this_batch']], 'scene': 'pass', 'style': 'pass', 'physics': 'pass', 'continuity': 'pass', 'issues': [], 'correction': ''}
        report.update(changes)
        return {'choices': [{'finish_reason': 'stop', 'message': {'content': json.dumps(report)}}]}

    def references(self, count):
        return [{'file': str(self.image), 'role': 'scene', 'name': 'room'}, *[{'file': str(self.image), 'role': 'character', 'name': f'person-{index}'} for index in range(count)]]

    def test_seven_people_are_all_inspected_in_bounded_batches_without_truncation(self):
        result = inspect_visual([self.image], self.references(7), [f'person-{index}' for index in range(7)], 'Seven people in one room', self.infer)
        self.assertTrue(result['accepted'])
        names = [check['name'] for report in result['reports'] for check in report['identity_checks']]
        self.assertEqual(names, [f'person-{index}' for index in range(7)])
        self.assertEqual(len(self.calls), 3)
        self.assertEqual([len([part for part in call['messages'][1]['content'] if part['type'] == 'image_url']) for call in self.calls], [5, 5, 3])

    def test_missing_person_is_rejected_even_when_all_model_statuses_say_pass(self):
        result = inspect_visual([self.image], self.references(4), [f'person-{index}' for index in range(4)], 'Four people', lambda params: self.infer(params, visible_count=3))
        self.assertFalse(result['accepted'])
        self.assertEqual(result['reports'][0]['visible_count'], 3)

    def test_bad_physics_or_uncertain_identity_never_passes(self):
        for state in ('fail', 'uncertain'):
            result = inspect_visual([self.image], self.references(1), ['person-0'], 'Standing at door', lambda params: self.infer(params, physics=state))
            self.assertFalse(result['accepted'])
            self.assertEqual(result['reports'][0]['physics'], state)

    def test_omitted_identity_is_an_error_not_an_implicit_pass(self):
        with self.assertRaisesRegex(ValueError, 'omitted'):
            inspect_visual([self.image], self.references(1), ['person-0'], 'One person', lambda params: self.infer(params, identity_checks=[]))

    def test_video_continuity_uncertain_is_rejected(self):
        result = inspect_visual([self.image, self.image, self.image], self.references(1), ['person-0'], 'One continuing shot', lambda params: self.infer(params, continuity='uncertain'))
        self.assertFalse(result['accepted'])
        self.assertEqual(len([part for part in self.calls[0]['messages'][1]['content'] if part['type'] == 'image_url']), 5)

    def test_incomplete_identity_schema_is_reinspected_without_inventing_pass(self):
        calls = 0
        def infer(params):
            nonlocal calls
            calls += 1
            return self.infer(params, identity_checks=[] if calls == 1 else [{'name':'person-0','status':'fail','reason':'missing person'}])
        result = inspect_visual([self.image], self.references(1), ['person-0'], 'One person', infer)
        self.assertFalse(result['accepted'])
        self.assertEqual(calls, 2)
        self.assertEqual(result['reports'][0]['identity_checks'][0]['reason'], 'missing person')

    def test_long_video_checks_every_frame_in_overlapping_windows(self):
        result=inspect_visual([self.image]*7,self.references(1),['person-0'],'One continuous shot',self.infer)
        self.assertTrue(result['accepted'])
        self.assertEqual(len(self.calls),3)
        self.assertEqual([len([part for part in call['messages'][1]['content'] if part['type']=='image_url']) for call in self.calls],[5,5,5])

    def test_truncated_report_is_reinspected_with_bounded_output_and_preserves_rejection(self):
        calls = 0
        def infer(params):
            nonlocal calls
            calls += 1
            if calls == 1:
                response = self.infer(params)
                response['choices'][0]['finish_reason'] = 'length'
                return response
            return self.infer(params,physics='fail',issues=['人物悬空'],correction='Keep feet on the floor')
        result=inspect_visual([self.image],self.references(1),['person-0'],'One standing person',infer)
        self.assertFalse(result['accepted'])
        self.assertEqual(calls,2)
        self.assertEqual(result['reports'][0]['physics'],'fail')
        schema=self.calls[0]['response_format']['json_schema']['schema']
        self.assertEqual(schema['properties']['identity_checks']['maxItems'],1)
        self.assertEqual(schema['properties']['issues']['maxItems'],6)
        self.assertEqual(schema['properties']['correction']['maxLength'],600)
        self.assertEqual(self.calls[0]['max_tokens'],4096)

    def test_repeated_truncation_never_releases_the_candidate(self):
        with self.assertRaisesRegex(ValueError,'truncated'):
            inspect_visual([self.image],self.references(1),['person-0'],'One person',lambda params:{'choices':[{'finish_reason':'length','message':{'content':'{"visible_count":'}}]})


if __name__ == '__main__':
    unittest.main()
