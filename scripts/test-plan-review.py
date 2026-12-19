"""Offline contract vectors only, not a JSON Schema engine or a product runtime test."""
import copy
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / 'docs' / 'contracts'


def read(path):
    return json.loads((ROOT / path).read_text(encoding='utf-8'))


class ReviewContract(unittest.TestCase):
    def setUp(self):
        self.case = read('examples/plan-review.json')
        self.submit = self.case['submit']
        self.command = read('review-command.schema.json')

    def test_local_ref_and_closed_candidate(self):
        schema = read('plan-submit.schema.json')
        self.assertEqual(schema['properties']['plan']['$ref'], read('edit-plan.schema.json')['$id'])
        self.assertFalse(schema['additionalProperties'])
        self.assertEqual(set(self.submit), set(schema['required']))
        self.assertEqual(set(self.submit), set(schema['properties']))
        self.assertTrue({'approved', 'action', 'approved_revision'}.isdisjoint(self.submit))
        self.assertEqual(self.submit['base_revision'], self.submit['plan']['base_revision'])
        self.assertEqual(self.submit['base_revision'] + 1, self.case['review']['revision'])

    def test_same_planning_attempt(self):
        samples = (ROOT / 'examples/rpc-samples.jsonl').read_text(encoding='utf-8').splitlines()
        start = next(m for m in map(json.loads, samples) if m.get('method') == 'agent.start')
        event = self.case['settled']
        self.assertEqual(event['event'], 'agent.settled')
        self.assertIs(event['payload']['ok'], True)
        self.assertEqual(event['payload']['attempt_id'], self.submit['attempt_id'])
        self.assertEqual(start['id'], self.submit['attempt_id'])
        self.assertEqual(start['params']['run_id'], event['run_id'])
        self.assertEqual(event['run_id'], self.submit['run_id'])
        self.assertEqual(start['params']['project_id'], self.submit['plan']['project_id'])

    def test_command_shapes(self):
        self.assertFalse(self.command['additionalProperties'])
        common = {'run_id', 'request_id', 'revision', 'action'}
        self.assertEqual(common, set(self.command['required']))
        shapes = {'select': {'scene_ids', 'captions_enabled'}, 'regenerate': {'instruction'}, 'confirm': set()}
        self.assertEqual(set(shapes), set(self.command['properties']['action']['enum']))
        self.assertEqual(set(self.command['properties']), common.union(*shapes.values()))
        branches = {b['properties']['action']['const']: b for b in self.command['oneOf']}
        self.assertEqual(set(branches), set(shapes))
        for key in ['select', 'alternative_regenerate', 'confirm']:
            cmd = self.case[key]
            action = cmd['action']
            branch = branches[action]
            self.assertEqual(cmd['run_id'], self.submit['run_id'])
            self.assertEqual(set(cmd), common | shapes[action])
            self.assertEqual(set(branch.get('required', [])), shapes[action])
            exclusions = branch['not'].get('anyOf', [branch['not']])
            self.assertEqual({tuple(x['required']) for x in exclusions},
                             {(k,) for k in self.command['properties'] if k not in cmd})

    def valid_links(self, rows):
        segments = self.case['transcript']['segments']
        scenes = {s['id']: s for s in self.submit['plan']['scenes']}
        if sorted(r['scene_id'] for r in rows) != sorted(scenes):
            return False
        for row in rows:
            i = row['segment_index']
            if not 0 <= i < len(segments):
                return False
            scene, seg = scenes[row['scene_id']], segments[i]
            if not (scene['start_ms'] < seg['end_ms'] and
                    seg['start_ms'] < scene['start_ms'] + scene['duration_ms']):
                return False
        return True

    def test_evidence_points_to_source_not_model_quote(self):
        rows = self.submit['evidence']
        self.assertTrue(self.valid_links(rows))
        self.assertFalse(self.valid_links([]))
        self.assertFalse(self.valid_links(rows + rows))
        for index in [-1, 0, 2]:  # negative, non-overlapping, out of bounds
            self.assertFalse(self.valid_links([dict(rows[0], segment_index=index)]))
        self.assertFalse(self.valid_links([dict(rows[0], scene_id='scene_other')]))

    def test_selection_requires_new_confirmation(self):
        before, after = self.case['review'], self.case['after_select']
        select = self.case['select']
        self.assertEqual(select['revision'], before['revision'])
        self.assertEqual(after['revision'], before['revision'] + 1)
        self.assertEqual(after['proposal_id'], before['proposal_id'])
        self.assertIsNone(after['approved_revision'])
        self.assertEqual(self.case['confirm']['revision'], after['revision'])
        self.assertNotEqual(self.case['confirm']['revision'], before['revision'])
        self.assertEqual(self.case['alternative_regenerate']['revision'], after['revision'])
        plan = copy.deepcopy(self.submit['plan'])
        plan['scenes'] = [s for s in plan['scenes'] if s['id'] in select['scene_ids']]
        self.assertEqual(after['scene_ids'], select['scene_ids'])
        self.assertEqual(plan['scenes'], [])
        self.assertTrue(select['captions_enabled'] and after['captions_enabled'])
        self.assertTrue(plan['audio']['preserve_original'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
