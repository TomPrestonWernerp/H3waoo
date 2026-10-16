"""Offline transcript gate. Recognition never receives the expected dialogue as a prompt."""
import gc
import unicodedata
from pathlib import Path

MODEL = 'asr/faster-whisper-large-v3-turbo'


def normalized(text: str) -> str:
    return ''.join(char.lower() for char in unicodedata.normalize('NFKC', text) if char.isalnum())


def edit_distance(expected: str, actual: str) -> int:
    row=list(range(len(actual)+1))
    for i,left in enumerate(expected,1):
        next_row=[i]
        for j,right in enumerate(actual,1):
            next_row.append(min(row[j]+1,next_row[j-1]+1,row[j-1]+(left!=right)))
        row=next_row
    return row[-1]


def evaluate_transcript(lines: list[str], transcript: str, speech_seconds: float, uncertain: bool) -> dict:
    expected=normalized(''.join(lines));actual=normalized(transcript)
    distance=edit_distance(expected,actual)
    accepted=distance==0 and not uncertain and (bool(expected) or speech_seconds<0.25)
    reason='Exact dialogue match' if accepted and expected else 'No unexpected speech' if accepted else 'Speech is unclear or does not match the exact script; do not invent, omit, repeat or paraphrase words'
    return {'accepted':accepted,'expectedText':''.join(lines),'transcript':transcript,'editDistance':distance,'characterErrorRate':distance/max(1,len(expected)), 'speechSeconds':speech_seconds,'uncertain':uncertain,'reason':reason}


def check_speech(source: Path, lines: list[str], model_root: Path) -> dict:
    from faster_whisper import WhisperModel
    import subprocess
    import imageio_ffmpeg
    import numpy as np
    directory=model_root/MODEL
    for name in ['model.bin','config.json','tokenizer.json']:
        if not (directory/name).is_file():raise ValueError(f'Missing local speech inspection model: {directory/name}')
    model=WhisperModel(str(directory),device='cpu',compute_type='int8',cpu_threads=4,local_files_only=True)
    try:
        decoded=subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-i',str(source),'-map','0:a:0','-ac','1','-ar','16000','-f','f32le','pipe:1'],capture_output=True,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        if decoded.returncode:raise ValueError('Cannot decode generated audio for speech inspection: '+decoded.stderr.decode('utf8',errors='replace')[-500:])
        audio=np.frombuffer(decoded.stdout,dtype=np.float32)
        if not len(audio):raise ValueError('Generated audio track is empty')
        segments,info=model.transcribe(audio,language='zh',beam_size=5,temperature=0,condition_on_previous_text=False,
                                       vad_filter=True,word_timestamps=False)
        segments=list(segments)
        transcript=''.join(segment.text for segment in segments).strip()
        uncertain=any(segment.avg_logprob < -0.7 or segment.no_speech_prob > 0.6 for segment in segments)
        return evaluate_transcript(lines,transcript,info.duration_after_vad,uncertain)
    finally:
        del model
        gc.collect()
