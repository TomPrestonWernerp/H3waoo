import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'runtime'))
import local_runtime as runtime


class LocalChatTests(unittest.TestCase):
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
