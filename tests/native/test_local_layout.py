import json
import sys
import tempfile
import unittest
from pathlib import Path
from PIL import Image

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'runtime'))
from local_layout import plan_regions, reference_sheet


class LayoutTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir='D:/MinMaxH3/temp')
        self.file=Path(self.temp.name)/'portrait.png'
        Image.new('RGB',(96,144),'blue').save(self.file)

    def tearDown(self):
        self.temp.cleanup()

    def people(self,count):
        return [{'name':f'person-{i}','file':str(self.file)} for i in range(count)]

    def infer(self,params):
        intent=json.loads(params['messages'][1]['content'][-1]['text'])
        people=intent['characters']
        regions=[{'id':person['id'],'pose':'Standing with feet supported by the ground','left':i/len(people),'top':0.1,'right':(i+0.9)/len(people),'bottom':0.9} for i,person in enumerate(people)]
        return {'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'feasible':True,'reason':'','regions':regions})}}]}

    def test_dynamic_cast_has_one_named_region_per_actor_without_four_person_limit(self):
        for count in [1,4,7,12]:
            result=plan_regions(self.file,self.people(count),'Outdoor daytime, every actor stands separately',self.infer)
            self.assertEqual([item['name'] for item in result['regions']],[f'person-{i}' for i in range(count)])
            self.assertEqual(len(result['regions']),count)
            self.assertGreater(reference_sheet(self.people(count)).height,0)

    def test_missing_actor_or_outside_region_is_rejected(self):
        def invalid(params):
            reply=self.infer(params)
            report=json.loads(reply['choices'][0]['message']['content'])
            report['regions'][0]['right']=2
            reply['choices'][0]['message']['content']=json.dumps(report)
            return reply
        with self.assertRaisesRegex(ValueError,'outside'):
            plan_regions(self.file,self.people(2),'Two people',invalid)

    def test_truncated_layout_never_generates_with_invented_positions(self):
        with self.assertRaisesRegex(ValueError,'truncated'):
            plan_regions(self.file,self.people(2),'Two people',lambda params:{'choices':[{'finish_reason':'length'}]})

    def test_impossible_layout_remains_an_explicit_failure(self):
        reply={'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'feasible':False,'reason':'No physically valid free region','regions':[]})}}]}
        with self.assertRaisesRegex(ValueError,'physically valid'):
            plan_regions(self.file,self.people(2),'Two people',lambda params:reply)


if __name__=='__main__':unittest.main()
