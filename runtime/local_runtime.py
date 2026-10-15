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
        TTS = None
        gc.collect()
        import torch
        torch.cuda.empty_cache()


def activate(stage: str) -> None:
    global ACTIVE
    if stage == ACTIVE:
        return
    release_models()
    if stage in {"text", "voice", "idle"}:
        queue = request_json("http://127.0.0.1:8188/queue")
        if queue.get("queue_running") or queue.get("queue_pending"):
            raise ValueError("ComfyUI has another active task. Finish or cancel it before switching models.")
        request_json("http://127.0.0.1:8188/free", {"unload_models": True, "free_memory": True})
    ACTIVE = stage


def start_llama() -> None:
    global LLAMA
    activate("text")
    if LLAMA is not None and LLAMA.poll() is None:
        return
    executable = checked_path(str(ROOT / "runtime/llama/llama-server.exe"))
    model = checked_path(str(MODELS / "llm/Qwen3-8B-Q4_K_M.gguf"))
    logs = ROOT / "runtime/logs"
    logs.mkdir(parents=True, exist_ok=True)
    with (logs / "llama.log").open("ab") as output:
        LLAMA = subprocess.Popen([str(executable), "-m", str(model), "--host", "127.0.0.1", "--port", "8081", "-ngl", "99", "-c", "16384", "-np", "1", "--jinja"], stdout=output, stderr=output, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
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
    stage: str = Field(pattern="^(text|image|voice|video|idle)$")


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
    if (MODELS / 'llm/Qwen3-8B-Q4_K_M.gguf').is_file() and (ROOT / 'runtime/llama/llama-server.exe').is_file():
        installed.append('qwen3-8b-q4')
    tts = MODELS / 'tts/Qwen3-TTS-12Hz-0.6B-CustomVoice'
    if all((tts / name).is_file() for name in ['config.json', 'model.safetensors', 'speech_tokenizer/config.json', 'speech_tokenizer/model.safetensors']):
        installed.append('qwen3-tts-0.6b')
    return {'models': installed}


class ChatRequest(BaseModel):
    messages: list[dict[str, str]]
    json_output: bool = True
    temperature: float = Field(default=0.4, ge=0, le=2)


@app.post("/chat")
def chat(body: ChatRequest):
    with LOCK:
        start_llama()
        params = {"model": "local", "messages": body.messages, "temperature": body.temperature, "max_tokens": 8192, "chat_template_kwargs": {"enable_thinking": False}}
        if body.json_output:
            params['response_format'] = {'type': 'json_object'}
        result = request_json("http://127.0.0.1:8081/v1/chat/completions", params, timeout=900)
        if result['choices'][0]['finish_reason'] == 'length':
            raise ValueError('Local text output reached the token limit; shorten the input or split the episode.')
        return {"content": result["choices"][0]["message"]["content"], 'completion': result}


class VoiceRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    voice: str
    destination: str


@app.post("/voice")
def voice(body: VoiceRequest):
    global TTS
    with LOCK:
        activate("voice")
        import torch
        import soundfile as sf
        from qwen_tts import Qwen3TTSModel
        if not torch.cuda.is_available():
            raise ValueError("CUDA is unavailable; no implicit CPU fallback is permitted")
        if TTS is None:
            TTS = Qwen3TTSModel.from_pretrained(str(MODELS / "tts/Qwen3-TTS-12Hz-0.6B-CustomVoice"), device_map="cuda:0", dtype=torch.bfloat16, attn_implementation="sdpa", local_files_only=True)
        wavs, sample_rate = TTS.generate_custom_voice(text=body.text, language="Chinese", speaker=body.voice)
        destination = checked_path(body.destination, must_exist=False)
        destination.parent.mkdir(parents=True, exist_ok=True)
        sf.write(destination, wavs[0], sample_rate)
        return {"file": str(destination), "duration": len(wavs[0]) / sample_rate, "sampleRate": sample_rate}


class SegmentRequest(BaseModel):
    video: str
    voice: str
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
        audio = checked_path(body.voice)
        destination = checked_path(body.destination, must_exist=False)
        destination.parent.mkdir(parents=True, exist_ok=True)
        subtitle = destination.with_suffix(".srt")
        subtitle.write_text(f"1\n00:00:00,000 --> {timestamp(body.duration)}\n{body.subtitle}\n", encoding="utf8")
        filters = f"scale={body.width}:{body.height}:force_original_aspect_ratio=decrease,pad={body.width}:{body.height}:(ow-iw)/2:(oh-ih)/2,fps=24,subtitles={subtitle.name}:force_style='FontName=Microsoft YaHei,FontSize=20,Outline=1'"
        # Explicit voice-only mix avoids duplicate H3 dialogue. Original H3 audio remains in the source clip.
        ffmpeg(["-i", str(video), "-i", str(audio), "-map", "0:v:0", "-map", "1:a:0", "-vf", filters, "-af", "apad", "-t", str(body.duration), "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", str(destination)], cwd=destination.parent)
        return {"file": str(destination), "duration": body.duration}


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
