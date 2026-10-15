import base64
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'runtime'))
from local_voice import LocalVoiceEngine, MODEL_NAMES


class LocalVoiceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(dir='D:/MinMaxH3/temp')
        self.root = Path(self.directory.name)
        for name in MODEL_NAMES.values():
            for file in ['config.json', 'model.safetensors', 'speech_tokenizer/config.json', 'speech_tokenizer/model.safetensors']:
                destination = self.root / 'models/tts' / name / file
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(b'test fixture')
        self.wave = np.linspace(-0.2, 0.2, 6000, dtype=np.float32)
        self.model = Mock()
        self.model.generate_voice_design.return_value = ([self.wave], 24000)
        self.model.generate_voice_clone.return_value = ([self.wave], 24000)
        self.factory = Mock(return_value=self.model)
        self.empty_cache = Mock()
        self.modules = patch.dict(sys.modules, {
            'torch': SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: True, empty_cache=self.empty_cache), bfloat16='bf16'),
            'qwen_tts': SimpleNamespace(Qwen3TTSModel=SimpleNamespace(from_pretrained=self.factory)),
        })
        self.modules.start()
        self.engine = LocalVoiceEngine(self.root / 'models', self.root / 'data')

    def tearDown(self):
        self.engine.release()
        self.modules.stop()
        self.directory.cleanup()

    def design(self):
        return self.engine.design('user-1', '年轻清亮的学生男声', '你好，这是一段声音试听。', 'zh')

    def test_design_then_clone_preserves_transcript_and_loads_only_one_offline_model(self):
        result = self.design()
        self.assertTrue(base64.b64decode(result['audioBase64']).startswith(b'RIFF'))
        voice_id = result['voiceId']
        manifest = json.loads(self.engine.voice_file('user-1', voice_id, '.json').read_text(encoding='utf-8'))
        self.assertEqual(manifest['previewText'], '你好，这是一段声音试听。')
        self.model.generate_voice_design.assert_called_once_with(text='你好，这是一段声音试听。', language='Chinese', instruct='年轻清亮的学生男声', max_new_tokens=2048)
        cloned = self.engine.clone('user-1', voice_id, '门外有人吗？', 'zh', None)
        arguments = self.model.generate_voice_clone.call_args.kwargs
        self.assertEqual(arguments['ref_text'], manifest['previewText'])
        self.assertFalse(arguments['x_vector_only_mode'])
        self.assertEqual(arguments['text'], '门外有人吗？')
        self.assertEqual(cloned['sampleRate'], 24000)
        self.assertEqual([Path(call.args[0]).name for call in self.factory.call_args_list], [MODEL_NAMES['design'], MODEL_NAMES['clone']])
        self.assertTrue(all(call.kwargs['local_files_only'] and call.kwargs['attn_implementation'] == 'sdpa' for call in self.factory.call_args_list))
        self.empty_cache.assert_called_once_with()

    def test_another_user_cannot_reuse_a_private_designed_voice(self):
        result = self.design()
        with self.assertRaisesRegex(ValueError, 'does not exist for this user'):
            self.engine.clone('other-user', result['voiceId'], '新的台词', 'zh', None)
        self.model.generate_voice_clone.assert_not_called()

    def test_modified_reference_is_rejected_without_synthesizing(self):
        result = self.design()
        self.engine.voice_file('user-1', result['voiceId'], '.wav').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'checksum'):
            self.engine.clone('user-1', result['voiceId'], '新的台词', 'zh', None)
        self.model.generate_voice_clone.assert_not_called()

    def test_invalid_owner_and_voice_id_cannot_escape_voice_directory(self):
        for user, voice in [('../other', 'local-voice-' + 'a' * 36), ('user-1', '../../other')]:
            with self.assertRaises(ValueError):
                self.engine.voice_file(user, voice, '.wav')

    def test_missing_model_fails_without_loading_another_model(self):
        (self.root / 'models/tts' / MODEL_NAMES['design'] / 'model.safetensors').unlink()
        with self.assertRaisesRegex(ValueError, 'not completely installed'):
            self.design()
        self.factory.assert_not_called()

    def test_uploaded_reference_uses_explicit_embedding_mode_without_inventing_a_transcript(self):
        source, _ = self.engine.audio_bytes(self.wave, 24000)
        self.engine.clone('user-1', None, '新的台词', 'zh', base64.b64encode(source).decode())
        arguments = self.model.generate_voice_clone.call_args.kwargs
        self.assertIsNone(arguments['ref_text'])
        self.assertTrue(arguments['x_vector_only_mode'])


if __name__ == '__main__':
    unittest.main()
