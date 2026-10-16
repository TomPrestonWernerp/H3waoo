import sys
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'runtime'))
import local_runtime as runtime


class LocalChatTests(unittest.TestCase):
    def test_vision_grounding_sets_minimum_image_tokens_not_only_the_maximum(self):
        process=MagicMock()
        process.poll.return_value=None
        original=runtime.LLAMA
        runtime.LLAMA=None
        try:
            with patch.object(runtime,'activate'),patch.object(runtime,'checked_path',side_effect=lambda value:Path(value)),patch.object(runtime.subprocess,'Popen',return_value=process) as launch,patch.object(runtime,'request_json',return_value={'status':'ok'}):
                runtime.start_llama('vision')
            arguments=launch.call_args.args[0]
            self.assertEqual(arguments[arguments.index('--image-min-tokens')+1],'1024')
            self.assertEqual(arguments[arguments.index('--image-max-tokens')+1],'1024')
            self.assertEqual(arguments[arguments.index('--mmproj')+1],str(runtime.MODELS/'vision'/runtime.VISION_PROJECTOR))
        finally:
            runtime.LLAMA=original

    def completion(self):
        return {'choices': [{'finish_reason': 'stop', 'message': {'content': '{"camera":"Wide shot"}'}}]}

    def test_structured_storyboard_request_passes_ascii_schema_and_token_budget_to_llama(self):
        schema = {'type': 'object', 'properties': {'camera': {'type': 'string', 'pattern': '^[ -~]+$'}}}
        with patch.object(runtime, 'start_llama'), patch.object(runtime, 'request_json', return_value=self.completion()) as http:
            runtime.chat(runtime.ChatRequest(messages=[{'role':'user','content':'四个人听到门外声音'}], json_schema=schema, max_tokens=4096))
        params = http.call_args.args[1]
        self.assertEqual(params['max_tokens'], 4096)
        self.assertEqual(params['response_format'], {'type':'json_schema','json_schema':{'name':'local_response','strict':True,'schema':schema}})
        self.assertEqual(params['messages'][0]['content'], '四个人听到门外声音')

    def test_freeform_story_array_request_is_not_forced_into_a_json_object(self):
        with patch.object(runtime, 'start_llama'), patch.object(runtime, 'request_json', return_value=self.completion()) as http:
            runtime.chat(runtime.ChatRequest(messages=[{'role':'user','content':'返回角色数组'}], json_output=False))
        params = http.call_args.args[1]
        self.assertNotIn('response_format', params)
        self.assertEqual(params['max_tokens'], 8192)
