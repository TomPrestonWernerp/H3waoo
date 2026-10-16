import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'runtime'))
from local_speech_check import evaluate_transcript


class SpeechGateTests(unittest.TestCase):
    def test_punctuation_only_difference_does_not_change_the_spoken_words(self):
        result=evaluate_transcript(['先别出声。'],'先别出声',1.2,False)
        self.assertTrue(result['accepted'])
        self.assertEqual(result['editDistance'],0)

    def test_extra_missing_wrong_or_repeated_words_never_pass(self):
        for actual in ['先别出声你好','别出声','先别出去','先别出声先别出声']:
            result=evaluate_transcript(['先别出声。'],actual,2,False)
            self.assertFalse(result['accepted'])
            self.assertGreater(result['editDistance'],0)

    def test_silent_shot_rejects_unrequested_speech_and_unintelligible_vocalization(self):
        self.assertFalse(evaluate_transcript([],'大家好',1,False)['accepted'])
        self.assertFalse(evaluate_transcript([],'',0.6,False)['accepted'])
        self.assertTrue(evaluate_transcript([],'',0,False)['accepted'])

    def test_uncertain_recognition_cannot_become_a_false_exact_match(self):
        self.assertFalse(evaluate_transcript(['你好'],'你好',1,True)['accepted'])


if __name__=='__main__':unittest.main()
