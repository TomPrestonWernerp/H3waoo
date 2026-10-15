import hashlib
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import imageio_ffmpeg

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'runtime'))
import local_runtime as runtime


class NativeAudioRuntimeTests(unittest.TestCase):
    def test_busy_comfy_blocks_even_same_voice_stage_before_releasing_models(self):
        with patch.object(runtime, 'ACTIVE', 'voice'), patch.object(runtime, 'request_json', return_value={'queue_running': [[1]], 'queue_pending': []}), patch.object(runtime, 'release_models') as release:
            with self.assertRaisesRegex(ValueError, 'another active task'):
                runtime.activate('voice')
            self.assertEqual(release.call_args_list, [])

    def test_segment_retains_native_audio_samples_and_rejects_missing_audio(self):
        with tempfile.TemporaryDirectory(dir=runtime.ROOT / 'runtime') as directory:
            root = Path(directory)
            source = root / 'source.mp4'
            destination = root / 'subtitles.mp4'
            executable = imageio_ffmpeg.get_ffmpeg_exe()
            subprocess.run([executable, '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=24:d=3', '-f', 'lavfi', '-i', 'sine=frequency=437:sample_rate=48000:duration=3', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', str(source)], check=True)
            with patch.object(runtime, 'request_json', return_value={'queue_running': [], 'queue_pending': []}):
                result = runtime.segment(runtime.SegmentRequest(video=str(source), destination=str(destination), subtitle='原声音轨', duration=3, width=320, height=180))
            def pcm(file):
                return subprocess.run([executable, '-v', 'error', '-i', str(file), '-map', '0:a:0', '-t', '2', '-f', 's16le', '-acodec', 'pcm_s16le', '-'], capture_output=True, check=True).stdout
            self.assertEqual(hashlib.sha256(pcm(source)).hexdigest(), hashlib.sha256(pcm(destination)).hexdigest())
            self.assertEqual(result['duration'], 3)
            silent = root / 'silent.mp4'
            subprocess.run([executable, '-v', 'error', '-i', str(source), '-an', '-c:v', 'copy', str(silent)], check=True)
            with patch.object(runtime, 'request_json', return_value={'queue_running': [], 'queue_pending': []}):
                with self.assertRaisesRegex(ValueError, 'FFmpeg failed'):
                    runtime.segment(runtime.SegmentRequest(video=str(silent), destination=str(root/'must-fail.mp4'), subtitle='缺少原声', duration=3, width=320, height=180))


if __name__ == '__main__':
    unittest.main()
