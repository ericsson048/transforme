from typing import List
import asyncio, json, logging, time, base64, wave, io
import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from utils import (
    real_time_fft, real_time_ifft, apply_window, fir_lowpass,
    shannon_sampling, dominant_frequency, amplitude_to_db,process_video_frame
)
from config import API_TITLE, ALLOWED_ORIGINS, SAMPLE_RATE, BUFFER_CHUNKS
from fastapi.responses import StreamingResponse
import io


# ---------- FastAPI initialisation ----------
app = FastAPI(title=API_TITLE)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- Modèles Pydantic ----------
class SignalData(BaseModel):
    signal: List[float]

class FFTData(BaseModel):
    real: List[float]
    imag: List[float]

class SamplingData(BaseModel):
    signal: List[float]
    fe: float
    duree: float

# ---------- REST Endpoints ----------
@app.post("/fft/")
async def fft_endpoint(data: SignalData):
    """Calcule la FFT + fréquence dominante."""
    win_signal = apply_window(data.signal)
    fft = real_time_fft(win_signal)
    freq_dom = dominant_frequency(data.signal)
    amplitudes = np.hypot(fft["real"], fft["imag"])
    return {
        "fft": fft,
        "amplitudes_db": amplitude_to_db(amplitudes).tolist(),
        "freq_dominante_hz": freq_dom,
    }

@app.post("/ifft/")
async def ifft_endpoint(data: FFTData):
    return {"signal": real_time_ifft(data.real, data.imag)}

@app.post("/echantillonnage/")
async def echantillonnage_endpoint(data: SamplingData):
    return {"echantillons": shannon_sampling(data.signal, data.fe, data.duree)}

@app.post("/lowpass/")
async def lowpass_endpoint(data: SignalData, cutoff_hz: float = 5_000):
    """Passe-bas FIR pour atténuer les hautes fréquences."""
    return {"filtered": fir_lowpass(data.signal, cutoff_hz)}

@app.post("/upload-audio/")
async def upload_audio(file: UploadFile = File(...)):
    """Analyse FFT d’un fichier WAV ou MP3 envoyé par l’utilisateur."""
    raw = await file.read()
    try:
        # Lit le fichier via wave si c’est du WAV, sinon via numpy frombuffer
        wf = wave.open(io.BytesIO(raw))
        frames = wf.readframes(wf.getnframes())
        sig = np.frombuffer(frames, dtype=np.int16).astype(np.float32)
    except wave.Error:
        raise HTTPException(status_code=415, detail="Format audio non supporté")
    win_signal = apply_window(sig.tolist())
    fft = real_time_fft(win_signal)
    return {"fft": fft}

@app.post("/video/")
async def upload_video_frame(file: UploadFile = File(...)):
    frame_bytes = await file.read()
    processed_bytes = process_video_frame(frame_bytes)
    return StreamingResponse(io.BytesIO(processed_bytes), media_type="image/jpeg")

# ---------- WebSocket pour streaming audio ----------
@app.websocket("/ws/audio")
async def ws_audio(websocket: WebSocket):
    await websocket.accept()
    buffer = []
    try:
        while True:
            chunk = await websocket.receive_bytes()
            if len(chunk) % 4 != 0:  # Validate 32-bit float size
                await websocket.send_text(json.dumps({"error": "Invalid chunk size"}))
                continue
            buffer.append(chunk)
            if len(buffer) >= BUFFER_CHUNKS:
                audio = np.frombuffer(b"".join(buffer[-BUFFER_CHUNKS:]), dtype=np.float32)
                win_signal = apply_window(audio.tolist())
                fft = real_time_fft(win_signal)
                response = {
                    "timestamp": time.time(),
                    "freq_dom": dominant_frequency(audio.tolist()),
                    "fft": fft,
                }
                await websocket.send_text(json.dumps(response))
    except WebSocketDisconnect:
        logging.info("Client WebSocket déconnecté")
        
# ---------- WebSocket pour streaming vidéo (base64) ----------
@app.websocket("/ws/video")
async def websocket_video_endpoint(websocket: WebSocket):
    await websocket.accept()
    try:
        while True:
            frame_bytes = await websocket.receive_bytes()
            processed = process_video_frame(frame_bytes)
            await websocket.send_bytes(processed)
    except WebSocketDisconnect:
        print("WebSocket vidéo déconnecté")

# ---------- Point de santé ----------
@app.get("/health/")
def health():
    return {"status": "ok"}

# ---------- Lancement ----------
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000, reload=True)
