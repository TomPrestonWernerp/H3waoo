"""Loopback-only, offline model runtime. Model and media paths are restricted to D:."""
from __future__ import annotations

import gc
import json
import os
import re
import subprocess
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
from local_voice import LocalVoiceEngine, MODEL_NAMES
from local_vision import VISION_MODEL, VISION_PROJECTOR, inspect_visual
from local_layout import plan_regions
from local_speech_check import check_speech
from local_anatomy import inspect_anatomy,merge_anatomy

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("LOCAL_PRODUCTION_ROOT", ROOT / "data/local-production")).resolve()
MODELS = Path(os.environ.get("LOCAL_MODELS_ROOT", ROOT / "runtime/models")).resolve()
TOKEN = os.environ.get("LOCAL_RUNTIME_TOKEN", "")
LOCK = threading.RLock()
LLAMA: subprocess.Popen | None = None
TTS = None
ACTIVE = "idle"


def checked_path(value: str, *, must_exist: bool = True) -> Path:
    for prefix, target in [("/local-data/", DATA), ("/comfy-input/", Path("D:/MinMaxH3/reference"))]:
        if value.startswith(prefix):
            value = str(target / value[len(prefix):])
            break
    result = Path(value).resolve()
    if os.name == "nt" and result.drive.lower() != "d:":
        raise ValueError("All model/media paths must be on D:")
    allowed = [DATA, MODELS, ROOT / "runtime", Path("D:/MinMaxH3/reference")]
    if not any(result.is_relative_to(directory.resolve()) for directory in allowed):
        raise ValueError("Path is outside local production storage")
    if must_exist and not result.is_file():
        raise ValueError(f"File does not exist: {result}")
    return result


def request_json(url: str, body: object | None = None, timeout: int = 30) -> dict:
    req = Request(url, data=None if body is None else json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=timeout) as response:
        data = response.read()
        return json.loads(data) if data else {}


def release_models() -> None:
    global TTS, LLAMA
    if LLAMA is not None:
        LLAMA.terminate()
        try:
            LLAMA.wait(timeout=20)
        except subprocess.TimeoutExpired:
            LLAMA.kill()
            LLAMA.wait(timeout=10)
        LLAMA = None
    if TTS is not None:
        TTS.release()
        TTS = None


def activate(stage: str) -> None:
    global ACTIVE
    if stage in {"text", "voice", "vision", "idle"}:
        queue = request_json("http://127.0.0.1:8188/queue")
        if queue.get("queue_running") or queue.get("queue_pending"):
            raise ValueError("ComfyUI has another active task. Finish or cancel it before switching models.")
    if stage == ACTIVE:
        return
    release_models()
    if stage in {"text", "voice", "vision", "idle"}:
        request_json("http://127.0.0.1:8188/free", {"unload_models": True, "free_memory": True})
    ACTIVE = stage


def start_llama(mode: str = 'text') -> None:
    global LLAMA
    activate(mode)
    if LLAMA is not None and LLAMA.poll() is None:
        return
    executable = checked_path(str(ROOT / "runtime/llama/llama-server.exe"))
    model = checked_path(str(MODELS / ('vision/' + VISION_MODEL if mode == 'vision' else 'llm/Qwen3-8B-Q4_K_M.gguf')))
    logs = ROOT / "runtime/logs"
    logs.mkdir(parents=True, exist_ok=True)
    with (logs / "llama.log").open("ab") as output:
        arguments = [str(executable), "-m", str(model), "--host", "127.0.0.1", "--port", "8081", "-ngl", "99", "-c", "16384", "-np", "1", "--jinja"]
        if mode == 'vision':
            # Qwen-VL grounding requires at least 1024 image tokens. A maximum
            # alone leaves the default minimum too low for anatomy/identity checks.
            arguments += ['--mmproj', str(checked_path(str(MODELS / 'vision' / VISION_PROJECTOR))), '--image-min-tokens', '1024', '--image-max-tokens', '1024']
        LLAMA = subprocess.Popen(arguments, stdout=output, stderr=output, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    for _ in range(180):
        if LLAMA.poll() is not None:
            raise ValueError("llama-server exited; see runtime/logs/llama.log")
        try:
            if request_json("http://127.0.0.1:8081/health", timeout=2).get("status") == "ok":
                return
        except (URLError, HTTPError, TimeoutError):
            pass
        time.sleep(1)
    raise ValueError("Local language model startup timed out")


def ffmpeg(arguments: list[str], cwd: Path | None = None) -> None:
    import imageio_ffmpeg
    result = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-y", *arguments], cwd=cwd, capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if result.returncode:
        raise ValueError("FFmpeg failed: " + result.stderr.decode("utf8", errors="replace")[-3000:])


def auth(authorization: str = Header(default="")) -> None:
    if not TOKEN or authorization != f"Bearer {TOKEN}":
        raise HTTPException(status_code=401, detail="Local runtime authentication required")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    release_models()


app = FastAPI(lifespan=lifespan, dependencies=[Depends(auth)])


@app.exception_handler(ValueError)
async def value_error_handler(_request, exception: ValueError):
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=422, content={"error": str(exception)})


class StageRequest(BaseModel):
    stage: str = Field(pattern="^(text|image|voice|vision|video|idle)$")


@app.get("/health")
def health():
    return {"status": "ok", "activeStage": ACTIVE, "dataRoot": str(DATA), "modelsRoot": str(MODELS)}


@app.post("/activate")
def activate_route(body: StageRequest):
    with LOCK:
        activate(body.stage)
    return {"stage": ACTIVE}


@app.get('/models')
def models():
    installed = []
    if all((MODELS/'asr/faster-whisper-large-v3-turbo'/name).is_file() for name in ['model.bin','config.json','tokenizer.json']):
        installed.append('whisper-large-v3-turbo')
    if (MODELS / 'llm/Qwen3-8B-Q4_K_M.gguf').is_file() and (ROOT / 'runtime/llama/llama-server.exe').is_file():
        installed.append('qwen3-8b-q4')
    tts = MODELS / 'tts/Qwen3-TTS-12Hz-0.6B-CustomVoice'
    if all((tts / name).is_file() for name in ['config.json', 'model.safetensors', 'speech_tokenizer/config.json', 'speech_tokenizer/model.safetensors']):
        installed.append('qwen3-tts-0.6b')
    for kind, model_id in [('design', 'qwen3-tts-1.7b-design'), ('clone', 'qwen3-tts-1.7b-base')]:
        directory = MODELS / 'tts' / MODEL_NAMES[kind]
        if all((directory / name).is_file() for name in ['config.json', 'model.safetensors', 'speech_tokenizer/config.json', 'speech_tokenizer/model.safetensors']):
            installed.append(model_id)
    return {'models': installed}


class ChatRequest(BaseModel):
    messages: list[dict[str, str]]
    json_output: bool = True
    temperature: float = Field(default=0.4, ge=0, le=2)
    json_schema: dict[str, object] | None = None
    max_tokens: int = Field(default=8192, ge=128, le=8192)


@app.post("/chat")
def chat(body: ChatRequest):
    with LOCK:
        start_llama()
        params = {"model": "local", "messages": body.messages, "temperature": body.temperature, "max_tokens": body.max_tokens, "chat_template_kwargs": {"enable_thinking": False}}
        if body.json_schema is not None:
            params['response_format'] = {'type': 'json_schema', 'json_schema': {'name': 'local_response', 'strict': True, 'schema': body.json_schema}}
        elif body.json_output:
            params['response_format'] = {'type': 'json_object'}
        result = request_json("http://127.0.0.1:8081/v1/chat/completions", params, timeout=900)
        if result['choices'][0]['finish_reason'] == 'length':
            raise ValueError('Local text output reached the token limit; shorten the input or split the episode.')
        return {"content": result["choices"][0]["message"]["content"], 'completion': result}


class VoiceRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    voice: str
    destination: str


def voice_engine():
    global TTS
    if TTS is None:
        TTS = LocalVoiceEngine(MODELS, DATA)
    return TTS


class VoiceDesignRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=80)
    voice_prompt: str = Field(min_length=1, max_length=500)
    preview_text: str = Field(min_length=5, max_length=200)
    language: str = Field(default='zh', pattern='^(zh|en)$')


@app.post('/voice-design')
def design_voice(body: VoiceDesignRequest):
    with LOCK:
        activate('voice')
        return voice_engine().design(body.user_id, body.voice_prompt, body.preview_text, body.language)


class VoiceCloneRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=80)
    voice_id: str | None = None
    reference_audio_base64: str | None = None
    text: str = Field(min_length=1, max_length=1000)
    language: str = Field(default='zh', pattern='^(zh|en)$')


@app.post('/voice-clone')
def clone_voice(body: VoiceCloneRequest):
    with LOCK:
        activate('voice')
        return voice_engine().clone(body.user_id, body.voice_id, body.text, body.language, body.reference_audio_base64)


@app.post("/voice")
def voice(body: VoiceRequest):
    with LOCK:
        activate("voice")
        engine = voice_engine()
        wavs, sample_rate = engine.load('preset').generate_custom_voice(text=body.text, language="Chinese", speaker=body.voice)
        audio, duration = engine.audio_bytes(wavs[0], sample_rate)
        destination = checked_path(body.destination, must_exist=False)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(audio)
        return {"file": str(destination), "duration": duration, "sampleRate": sample_rate}


class SegmentRequest(BaseModel):
    video: str
    destination: str
    subtitle: str
    duration: float = Field(ge=2, le=10)
    width: int = 960
    height: int = 544


def timestamp(seconds: float) -> str:
    milliseconds = round(seconds * 1000)
    return f"{milliseconds // 3600000:02}:{milliseconds // 60000 % 60:02}:{milliseconds // 1000 % 60:02},{milliseconds % 1000:03}"


@app.post("/segment")
def segment(body: SegmentRequest):
    with LOCK:
        activate("idle")
        video = checked_path(body.video)
        destination = checked_path(body.destination, must_exist=False)
        destination.parent.mkdir(parents=True, exist_ok=True)
        subtitle = destination.with_suffix(".srt")
        subtitle.write_text(f"1\n00:00:00,000 --> {timestamp(body.duration)}\n{body.subtitle}\n", encoding="utf8")
        filters = f"scale={body.width}:{body.height}:force_original_aspect_ratio=decrease,pad={body.width}:{body.height}:(ow-iw)/2:(oh-ih)/2,fps=24,subtitles={subtitle.name}:force_style='FontName=Microsoft YaHei,FontSize=20,Outline=1'"
        # A required source audio map fails explicitly if H3 produced no audio.
        # Copy the native track: no post-dubbing and no re-encoding of the sound.
        ffmpeg(["-i", str(video), "-map", "0:v:0", "-map", "0:a:0", "-vf", filters, "-t", str(body.duration), "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", str(destination)], cwd=destination.parent)
        return {"file": str(destination), "duration": body.duration}


class PrepareAudioRequest(BaseModel):
    source: str
    destination: str


@app.post('/prepare-audio')
def prepare_audio(body: PrepareAudioRequest):
    source = checked_path(body.source)
    destination = checked_path(body.destination, must_exist=False)
    if source == destination:
        raise ValueError('Audio source and destination must differ')
    destination.parent.mkdir(parents=True, exist_ok=True)
    # One short speech sample conditions timbre; it is never mixed into the final video.
    ffmpeg(['-i', str(source), '-map', '0:a:0', '-t', '12', '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', str(destination)])
    return {'file': str(destination)}


class ConcatRequest(BaseModel):
    segments: list[str] = Field(min_length=1, max_length=60)
    destination: str


class EditorRequest(BaseModel):
    props: dict
    destination: str


@app.post('/render-editor')
def render_editor(body: EditorRequest):
    with LOCK:
        activate('idle')
        destination = checked_path(body.destination, must_exist=False)
        destination.parent.mkdir(parents=True, exist_ok=True)
        props = destination.parent / 'props.json'
        props.write_text(json.dumps(body.props, ensure_ascii=False), encoding='utf8')
        browser = Path(os.environ.get('LOCAL_BROWSER_PATH', ''))
        if not browser.is_file():
            raise ValueError('LOCAL_BROWSER_PATH must point to an installed Edge or Chrome executable')
        node = Path('D:/node.js/node.exe')
        cli = ROOT / 'node_modules/@remotion/cli/remotion-cli.js'
        if not node.is_file() or not cli.is_file():
            raise ValueError('Local Node.js or Remotion installation is missing')
        entry = ROOT / 'src/features/video-editor/remotion/entry.tsx'
        result = subprocess.run([str(node), str(cli), 'render', str(entry), 'ComicEpisode', str(destination), '--props=' + str(props), '--concurrency=1', '--browser-executable=' + str(browser), '--chrome-mode=chrome-for-testing', '--codec=h264', '--crf=18', '--log=error'], cwd=ROOT, capture_output=True, timeout=1800, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        (destination.parent / 'render.log').write_bytes(result.stdout + result.stderr)
        if result.returncode:
            raise ValueError('Local editor render failed: ' + result.stderr.decode('utf8', errors='replace')[-4000:])
        if not destination.is_file() or not destination.stat().st_size:
            raise ValueError('Renderer did not create an output video')
        return {'file': str(destination)}


class ImageRequest(BaseModel):
    source: str
    destination: str


class ProbeRequest(BaseModel):
    source: str


@app.post('/probe-media')
def probe_media(body: ProbeRequest):
    import imageio_ffmpeg
    source = checked_path(body.source)
    result = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-hide_banner', '-i', str(source), '-t', '0.1', '-f', 'null', os.devnull], capture_output=True, timeout=30, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    details = result.stderr.decode('utf8', errors='replace')
    duration = re.search(r'Duration: (\d+):(\d+):(\d+(?:\.\d+)?)', details)
    video = re.search(r'Video:.*?\b(\d{2,5})x(\d{2,5})\b', details)
    if result.returncode or not duration:
        raise ValueError('Media decoding failed: ' + details[-1000:])
    seconds = int(duration[1]) * 3600 + int(duration[2]) * 60 + float(duration[3])
    return {'duration': seconds, 'width': int(video[1]) if video else 0, 'height': int(video[2]) if video else 0, 'hasVideo': video is not None, 'hasAudio': 'Audio:' in details}


class VisualReference(BaseModel):
    file: str
    name: str
    role: str = Field(pattern='^(scene|character|continuity|composition)$')


class VisualCheckRequest(BaseModel):
    source: str
    kind: str = Field(pattern='^(image|video)$')
    references: list[VisualReference]
    expected_names: list[str]
    expectation: str = Field(min_length=1, max_length=12000)


class SpeechCheckRequest(BaseModel):
    source: str
    expected_lines: list[str] = Field(max_length=60)


@app.post('/audio-check')
def audio_check(body: SpeechCheckRequest):
    # CPU recognition is safe while ComfyUI owns the GPU. Never switch its models.
    with LOCK:
        return check_speech(checked_path(body.source),body.expected_lines,MODELS)


class LayoutPerson(BaseModel):
    name: str = Field(min_length=1,max_length=100)
    file: str = Field(min_length=1)


class VisualLayoutRequest(BaseModel):
    source: str
    people: list[LayoutPerson] = Field(min_length=1)
    expectation: str = Field(min_length=1,max_length=16000)


@app.post('/visual-layout')
def visual_layout(body: VisualLayoutRequest):
    with LOCK:
        source=checked_path(body.source)
        people=[{'name':item.name,'file':str(checked_path(item.file))} for item in body.people]
        start_llama('vision')
        return plan_regions(source,people,body.expectation,lambda params:request_json('http://127.0.0.1:8081/v1/chat/completions',params,timeout=900))


@app.post('/visual-check')
def visual_check(body: VisualCheckRequest):
    with LOCK:
        source = checked_path(body.source)
        references = [{'file': str(checked_path(item.file)), 'name': item.name, 'role': item.role} for item in body.references]
        candidates = [source]
        if body.kind == 'video':
            probe = probe_media(ProbeRequest(source=str(source)))
            if not probe['hasAudio'] or not probe['hasVideo']:
                raise ValueError('Native H3 video must contain both video and audio')
            candidates = []
            import math
            count = max(3, math.ceil(probe['duration']) + 1)
            for index in range(count):
                ratio = 0.02 + 0.96 * index / (count - 1)
                frame = source.with_name(source.stem + f'-check-frame-{index}.png')
                ffmpeg(['-ss', str(probe['duration'] * ratio), '-i', str(source), '-frames:v', '1', str(frame)])
                candidates.append(frame)
        start_llama('vision')
        infer=lambda params:request_json('http://127.0.0.1:8081/v1/chat/completions',params,timeout=900)
        report=inspect_visual(candidates,references,body.expected_names,body.expectation,infer)
        if body.expected_names:
            findings=inspect_anatomy(candidates,infer)
            source.with_name(source.stem+'-anatomy.json').write_text(json.dumps(findings,ensure_ascii=False,indent=2),encoding='utf8')
            report=merge_anatomy(report,findings)
        return report


@app.post('/prepare-image')
def prepare_image(body: ImageRequest):
    from PIL import Image
    source = checked_path(body.source)
    destination = checked_path(body.destination, must_exist=False)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as image:
        image.convert('RGB').save(destination, format='PNG')
    return {'file': str(destination)}


@app.post('/prepare-motion')
def prepare_motion(body: ImageRequest):
    import imageio_ffmpeg
    source = checked_path(body.source)
    destination = checked_path(body.destination, must_exist=False)
    _, duration = imageio_ffmpeg.count_frames_and_secs(str(source))
    if duration < 2:
        raise ValueError('Motion reference must contain at least two seconds of video')
    destination.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg(['-i', str(source), '-t', '2.5', '-vf', 'scale=512:288:force_original_aspect_ratio=decrease,pad=512:288:(ow-iw)/2:(oh-ih)/2,fps=24', '-an', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', str(destination)])
    return {'file': str(destination)}


@app.post("/concat")
def concat(body: ConcatRequest):
    with LOCK:
        activate("idle")
        segments = [checked_path(value) for value in body.segments]
        destination = checked_path(body.destination, must_exist=False)
        destination.parent.mkdir(parents=True, exist_ok=True)
        listing = destination.with_suffix(".concat.txt")
        listing.write_text("\n".join("file '" + str(value).replace("\\", "/").replace("'", "'\\''") + "'" for value in segments), encoding="utf8")
        ffmpeg(["-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy", "-movflags", "+faststart", str(destination)])
        return {"file": str(destination)}


if __name__ == "__main__":
    if not TOKEN:
        raise RuntimeError("LOCAL_RUNTIME_TOKEN must be configured")
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8190)
