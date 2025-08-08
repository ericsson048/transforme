# test_utils.py
import pytest
from utils import real_time_fft, apply_window

def test_real_time_fft():
    signal = [1.0, 0.0, -1.0, 0.0]
    result = real_time_fft(signal)
    assert "real" in result and "imag" in result
    assert len(result["real"]) > 0

def test_apply_window():
    signal = [1.0, 1.0, 1.0]
    result = apply_window(signal, "hann")
    assert len(result) == len(signal)