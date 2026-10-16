"""Keep ComfyUI native audio, but block SaveVideo when local ASR rejects its words."""
import json
import os
import uuid
from pathlib import Path
from urllib.request import Request,urlopen


class WaooH3SpeechCheck:
    @classmethod
    def INPUT_TYPES(cls):return {'required':{'audio':('AUDIO',),'expected_text':('STRING',{'default':'','multiline':True})}}
    RETURN_TYPES=('AUDIO',)
    FUNCTION='check'
    CATEGORY='waoowaoo/H3'

    def check(self,audio,expected_text):
        import folder_paths
        import soundfile as sf
        project=Path(os.environ.get('WAOO_PROJECT_ROOT','D:/Mwaoo/waoowaoo')).resolve()
        if project.drive.lower()!='d:':raise ValueError('Local runtime configuration must remain on D:')
        token=os.environ.get('LOCAL_RUNTIME_TOKEN','')
        if not token:
            for line in (project/'.env').read_text('utf8').splitlines():
                if line.startswith('LOCAL_RUNTIME_TOKEN='):token=line.split('=',1)[1].strip().strip('"')
        if not token:raise ValueError('Local speech inspection runtime is not configured')
        root=Path(folder_paths.get_input_directory())/'waoowaoo'
        root.mkdir(parents=True,exist_ok=True)
        file=root/f'speech-check-{uuid.uuid4().hex}.wav'
        waveform=audio['waveform']
        if waveform.shape[0]!=1:raise ValueError('Speech inspection supports one video per task')
        try:
            sf.write(file,waveform[0].movedim(0,-1).float().cpu().numpy(),audio['sample_rate'],subtype='FLOAT')
            req=Request('http://127.0.0.1:8190/audio-check',data=json.dumps({'source':str(file),'expected_lines':[expected_text] if expected_text.strip() else []}).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+token})
            with urlopen(req,timeout=600) as response:report=json.load(response)
            if not report['accepted']:raise ValueError('语音自检未通过：'+report['reason']+'；实际转写：'+report['transcript'])
            return (audio,)
        finally:file.unlink(missing_ok=True)


class WaooH3DialoguePrompt:
    @classmethod
    def INPUT_TYPES(cls):return {'required':{'template':('STRING',{'multiline':True}),'dialogue':('STRING',{'default':'别出声。','multiline':True})}}
    RETURN_TYPES=('STRING',)
    FUNCTION='build'
    CATEGORY='waoowaoo/H3'

    def build(self,template,dialogue):
        if template.count('__WAOO_DIALOGUE__')!=1:raise ValueError('H3 prompt template must contain exactly one __WAOO_DIALOGUE__ placeholder')
        if '<d>' in dialogue or '</d>' in dialogue:raise ValueError('Enter only exact spoken words, without dialogue tags')
        text=template.replace('__WAOO_DIALOGUE__',dialogue)
        if not dialogue.strip():text+='\nNo dialogue, narration, singing or intelligible speech. Mouths stay naturally closed. Only environmental sounds.'
        return (text,)
