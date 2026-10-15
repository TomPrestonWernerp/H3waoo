"""Offline Qwen voice design and reference-conditioned speech, one model at a time."""
from __future__ import annotations

import base64
import gc
import hashlib
import io
import json
import re
import uuid
from pathlib import Path


MODEL_NAMES = {
    'preset': 'Qwen3-TTS-12Hz-0.6B-CustomVoice',
    'design': 'Qwen3-TTS-12Hz-1.7B-VoiceDesign',
    'clone': 'Qwen3-TTS-12Hz-1.7B-Base',
}


class LocalVoiceEngine:
    def __init__(self, models: Path, data: Path):
        self.models = models
        self.data = data
        self.model = None
        self.kind = None

    def release(self):
        if self.model is not None:
            self.model = None
            self.kind = None
            gc.collect()
            import torch
            torch.cuda.empty_cache()

    def load(self, kind: str):
        if kind not in MODEL_NAMES:
            raise ValueError('Unsupported local voice model')
        directory = self.models / 'tts' / MODEL_NAMES[kind]
        required = ['config.json', 'model.safetensors', 'speech_tokenizer/config.json', 'speech_tokenizer/model.safetensors']
        if not all((directory / file).is_file() for file in required):
            raise ValueError(f'Local voice model is not completely installed: {directory}')
        if self.kind != kind:
            self.release()
        if self.model is None:
            import torch
            from qwen_tts import Qwen3TTSModel
            if not torch.cuda.is_available():
                raise ValueError('CUDA is unavailable; no implicit CPU fallback is permitted')
            self.model = Qwen3TTSModel.from_pretrained(str(directory), device_map='cuda:0', dtype=torch.bfloat16,
                                                     attn_implementation='sdpa', local_files_only=True)
            self.kind = kind
        return self.model

    @staticmethod
    def language(value: str):
        if value not in ('zh', 'en'):
            raise ValueError('Voice language must be zh or en')
        return 'Chinese' if value == 'zh' else 'English'

    @staticmethod
    def audio_bytes(samples, sample_rate: int):
        import numpy as np
        import soundfile as sf
        values = np.asarray(samples)
        if values.ndim != 1 or not values.size or not np.isfinite(values).all() or sample_rate <= 0:
            raise ValueError('Local voice model returned invalid audio')
        output = io.BytesIO()
        sf.write(output, values, sample_rate, format='WAV', subtype='PCM_16')
        return output.getvalue(), len(values) / sample_rate

    def voice_file(self, user_id: str, voice_id: str, extension: str):
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', user_id):
            raise ValueError('Invalid local voice owner')
        if not re.fullmatch(r'local-voice-[0-9a-f-]{36}', voice_id):
            raise ValueError('Invalid local voice ID')
        uuid.UUID(voice_id.removeprefix('local-voice-'))
        return self.data / 'voices' / user_id / (voice_id + extension)

    def design(self, user_id: str, voice_prompt: str, preview_text: str, language: str):
        voice_id = 'local-voice-' + str(uuid.uuid4())
        manifest_file = self.voice_file(user_id, voice_id, '.json')
        model = self.load('design')
        wavs, rate = model.generate_voice_design(text=preview_text, language=self.language(language),
                                                instruct=voice_prompt, max_new_tokens=2048)
        audio, duration = self.audio_bytes(wavs[0], rate)
        reference = self.voice_file(user_id, voice_id, '.wav')
        reference.parent.mkdir(parents=True, exist_ok=True)
        with reference.open('xb') as output:
            output.write(audio)
        manifest = {'version': 1, 'voiceId': voice_id, 'userId': user_id, 'previewText': preview_text,
                    'voicePrompt': voice_prompt, 'language': language, 'sha256': hashlib.sha256(audio).hexdigest()}
        with manifest_file.open('x', encoding='utf-8') as output:
            json.dump(manifest, output, ensure_ascii=False)
        return {'success': True, 'voiceId': voice_id, 'targetModel': 'local::qwen3-tts-1.7b-base',
                'audioBase64': base64.b64encode(audio).decode('ascii'), 'sampleRate': rate,
                'responseFormat': 'wav', 'duration': duration}

    def clone(self, user_id: str, voice_id: str | None, text: str, language: str, reference_audio: str | None):
        import numpy as np
        import soundfile as sf
        reference_text = None
        if voice_id:
            manifest_file = self.voice_file(user_id, voice_id, '.json')
            if not manifest_file.is_file():
                raise ValueError('Local voice does not exist for this user; design and save it first')
            manifest = json.loads(manifest_file.read_text(encoding='utf-8'))
            audio = self.voice_file(user_id, voice_id, '.wav').read_bytes()
            if manifest.get('userId') != user_id or manifest.get('sha256') != hashlib.sha256(audio).hexdigest():
                raise ValueError('Local voice reference ownership or checksum validation failed')
            reference_text = manifest['previewText']
        else:
            if not reference_audio or len(reference_audio) > 70 * 1024 * 1024:
                raise ValueError('A local reference audio clip is required (maximum 50 MB)')
            audio = base64.b64decode(reference_audio, validate=True)
        if not audio or len(audio) > 50 * 1024 * 1024:
            raise ValueError('Reference audio is empty or exceeds 50 MB')
        samples, rate = sf.read(io.BytesIO(audio), dtype='float32')
        if samples.ndim == 2:
            samples = samples.mean(axis=1)
        if not samples.size or not np.isfinite(samples).all() or len(samples) / rate > 120:
            raise ValueError('Reference audio is invalid or exceeds 120 seconds')
        model = self.load('clone')
        wavs, output_rate = model.generate_voice_clone(text=text, language=self.language(language),
            ref_audio=(samples, rate), ref_text=reference_text, x_vector_only_mode=reference_text is None,
            max_new_tokens=4096)
        result, duration = self.audio_bytes(wavs[0], output_rate)
        return {'audioBase64': base64.b64encode(result).decode('ascii'), 'sampleRate': output_rate,
                'responseFormat': 'wav', 'duration': duration}
