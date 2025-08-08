"""
Paramètres globaux centralisés.
Modifiez-les sans toucher au reste du code.
"""
from pathlib import Path

API_TITLE = "Fourier Transform Dashboard API"
ALLOWED_ORIGINS = ["http://localhost:5173"]

# Taille de la fenêtre FFT (puissance de 2 pour optimiser NumPy)
FFT_SIZE = 2 ** 12           # 4,096 échantillons
SAMPLE_RATE = 44_100         # 44,1 kHz
WINDOW_TYPE = "hann"         # 'hann', 'hamming', 'blackman'…
BUFFER_CHUNKS = 10           # Nbre de chunks avant déclenchement traitement
TMP_DIR = Path("tmp")
TMP_DIR.mkdir(exist_ok=True)
