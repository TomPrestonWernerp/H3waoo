import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'runtime'))
from local_anatomy import merge_anatomy


class AnatomyMergeTests(unittest.TestCase):
    def test_identity_and_scene_pass_cannot_override_a_malformed_leg(self):
        visual={'accepted':True,'reports':[{'accepted':True,'physics':'pass','issues':[]}]}
        result=merge_anatomy(visual,[{'physics':'fail','issues':['同一髋部连接了三条腿']}])
        self.assertFalse(result['accepted'])
        self.assertEqual(result['reports'][0]['physics'],'fail')
        self.assertEqual(result['reports'][0]['issues'],['同一髋部连接了三条腿'])

    def test_uncertain_joint_connection_is_not_silently_accepted(self):
        result=merge_anatomy({'accepted':True,'reports':[{'accepted':True,'physics':'pass','issues':[]}]},[{'physics':'uncertain','issues':['髋部连接无法确认']}])
        self.assertFalse(result['accepted'])
        self.assertEqual(result['reports'][0]['physics'],'uncertain')


if __name__=='__main__':unittest.main()
