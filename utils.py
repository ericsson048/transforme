"""
Fonctions utilitaires de traitement du signal.
Toutes sont pures (pas d’IO ni d’effets de bord).
"""
from typing import List, Tuple
import numpy as np
from scipy import signal as sg
from config import FFT_SIZE, SAMPLE_RATE, WINDOW_TYPE
from pydub import AudioSegment
from fastapi import File, UploadFile
import io
import cv2

# ---------- FFT / IFFT ----------
def real_time_fft(signal: List[float]) -> dict:
    if not signal or len(signal) < 2:
        raise ValueError("Signal must be non-empty and have at least 2 points")
    arr = np.asarray(signal, dtype=np.float32)
    fft_res = np.fft.rfft(arr, n=FFT_SIZE)
    return {"real": fft_res.real.tolist(), "imag": fft_res.imag.tolist()}

def real_time_ifft(real: List[float], imag: List[float]) -> List[float]:
    """Reconstruit le signal à partir des composantes FFT."""
    arr = np.asarray(real) + 1j * np.asarray(imag)
    return np.fft.irfft(arr).tolist()

# ---------- Fenêtrage & filtrage ----------
def apply_window(data: List[float], window_type: str = WINDOW_TYPE) -> List[float]:
    """Applique un fenêtrage pour réduire les fuites spectrales."""
    win = sg.get_window(window_type, len(data))
    return (np.asarray(data) * win).tolist()

def fir_lowpass(data: List[float], cutoff_hz: float, order: int = 101) -> List[float]:
    """Filtre passe-bas FIR conçu par la méthode de la fenêtre."""
    taps = sg.firwin(order, cutoff_hz, fs=SAMPLE_RATE)
    return sg.lfilter(taps, 1.0, data).tolist()

# ---------- Outils divers ----------
def amplitude_to_db(amplitudes: np.ndarray) -> np.ndarray:
    """Convertit l’amplitude linéaire en décibels."""
    return 20 * np.log10(np.maximum(amplitudes, 1e-12))

def dominant_frequency(signal: List[float]) -> float:
    """Renvoie la fréquence dominante en Hz."""
    fft = np.fft.rfft(signal)
    idx = np.argmax(np.abs(fft))
    freqs = np.fft.rfftfreq(len(signal), 1 / SAMPLE_RATE)
    return float(freqs[idx])

def shannon_sampling(signal: List[float], fe: float, duration: float) -> List[float]:
    """Échantillonne un signal selon le théorème de Shannon."""
    n_points = max(int(fe * duration), 2)
    indices = np.linspace(0, len(signal) - 1, n_points).astype(int)
    return [signal[i] for i in indices]


async def upload_audio(file: UploadFile = File(...)):
    raw = await file.read()
    try:
        audio = AudioSegment.from_file(io.BytesIO(raw))
        if audio.frame_rate != SAMPLE_RATE:
            audio = audio.set_frame_rate(SAMPLE_RATE)
        sig = np.array(audio.get_array_of_samples(), dtype=np.float32)
        win_signal = apply_window(sig.tolist())
        fft = real_time_fft(win_signal)
        return {"fft": fft}
    except Exception as e:
        raise HTTPException(status_code=415, detail=f"Erreur de traitement audio: {str(e)}")
    
    


def process_video_frame(frame_bytes: bytes):
    # Convertir les bytes en image OpenCV
    np_arr = np.frombuffer(frame_bytes, np.uint8)
    frame = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)

    # Traitement simple : conversion en niveaux de gris + détection de contours
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(gray, 100, 200)

    # Encodage du résultat au format JPEG pour retour
    _, jpeg = cv2.imencode('.jpg', edges)
    return jpeg.tobytes()
