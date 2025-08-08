import { useState, useRef, useEffect, useCallback } from 'react';
import * as d3 from 'd3';

const SignalAnalyzerDashboard = () => {
  // États de l'application
  const [isProcessing, setIsProcessing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [dominantFrequency, setDominantFrequency] = useState(null);
  const [signalData, setSignalData] = useState([]);
  const [fftData, setFftData] = useState({ real: [], imag: [] });
  const [filteredSignal, setFilteredSignal] = useState([]);
  const [resampledSignal, setResampledSignal] = useState([]);
  const [samplingRate, setSamplingRate] = useState(44100);
  const [duration, setDuration] = useState(1.0);
  const [cutoffHz, setCutoffHz] = useState(5000);
  const [apiStatus, setApiStatus] = useState('disconnected');
  const [error, setError] = useState('');

  // Références
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const webSocketRef = useRef(null);
  const animationRef = useRef(null);
  const svgRef = useRef(null);
  const signalCanvasRef = useRef(null);
  const resampledCanvasRef = useRef(null);

  // Configuration API
  const API_BASE_URL = 'http://localhost:8000';
  const WS_BASE_URL = 'ws://localhost:8000';
  const FFT_SIZE = 2048; // Doit correspondre à analyser.fftSize et backend FFT_SIZE

  // Tester la connexion à l'API
  const checkApiConnection = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/health/`);
      setApiStatus(response.ok ? 'connected' : 'error');
      setError(response.ok ? '' : 'Erreur lors de la connexion à l\'API');
    } catch (err) {
      setApiStatus('error');
      setError('Impossible de se connecter à l\'API FastAPI');
    }
  };

  // Initialiser le WebSocket pour streaming audio
  const initWebSocket = useCallback(() => {
    const ws = new WebSocket(`${WS_BASE_URL}/ws/audio`);
    ws.onopen = () => setApiStatus('connected');
    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      setFftData(data.fft);
      setDominantFrequency(Math.round(data.freq_dom));
      setError('');
    };
    ws.onerror = () => setError('Erreur WebSocket');
    ws.onclose = () => setApiStatus('disconnected');
    webSocketRef.current = ws;
    return ws;
  }, []);

  // Initialiser l'analyseur audio
  const initAudioAnalyzer = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: samplingRate });
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = FFT_SIZE;

      const source = audioContext.createMediaStreamSource(stream);
      source.connect(analyser);

      audioContextRef.current = audioContext;
      analyserRef.current = analyser;

      setIsProcessing(true);
      processAudioData();
    } catch (err) {
      setError('Erreur d\'accès au microphone : ' + err.message);
    }
  };

  console.log('====================================');
  console.log('signal filtre',filteredSignal);
  console.log('====================================');

  // Fonction de dessin FFT avec D3.js
  const drawFFT = useCallback((data, svgElement) => {
    if (!svgElement || !data.real.length || !data.imag.length || data.real.length !== data.imag.length) return;

    const width = svgElement.clientWidth || 700;
    const height = svgElement.clientHeight || 256;
    const margin = { top: 20, right: 20, bottom: 30, left: 40 };

    const svg = d3.select(svgElement);
    svg.selectAll('*').remove();

    const magnitudes = data.real.map((r, i) => Math.sqrt(r * r + (data.imag[i] || 0) ** 2));
    const maxMag = d3.max(magnitudes) || 1;

    const x = d3.scaleLinear()
      .domain([0, magnitudes.length])
      .range([margin.left, width - margin.right]);

    const y = d3.scaleLinear()
      .domain([0, maxMag])
      .range([height - margin.bottom, margin.top]);

    svg.append('g')
      .attr('transform', `translate(0,${height - margin.bottom})`)
      .call(d3.axisBottom(x).ticks(10).tickFormat(i => `${Math.round(i * (samplingRate / 2 / magnitudes.length))} Hz`));

    svg.append('g')
      .attr('transform', `translate(${margin.left},0)`)
      .call(d3.axisLeft(y));

    svg.append('g')
      .selectAll('rect')
      .data(magnitudes)
      .join('rect')
      .attr('x', (_, i) => x(i))
      .attr('y', d => y(d))
      .attr('width', Math.max(1, (width - margin.left - margin.right) / magnitudes.length))
      .attr('height', d => y(0) - y(d))
      .attr('fill', 'steelblue');
  }, [samplingRate]);

  // Traiter les données audio
  const processAudioData = () => {
    if (!analyserRef.current || !webSocketRef.current) return;

    const analyser = analyserRef.current;
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Float32Array(bufferLength);

    const draw = () => {
      animationRef.current = setTimeout(() => {
        analyser.getFloatTimeDomainData(dataArray);
        const normalizedData = Array.from(dataArray);
        setSignalData(normalizedData);
        visualizeSignal(normalizedData, signalCanvasRef.current);

        // Envoyer au WebSocket si connecté
        if (webSocketRef.current.readyState === WebSocket.OPEN) {
          webSocketRef.current.send(dataArray.buffer);
        }

        // Appeler /echantillonnage/
        sendSamplingRequest(normalizedData);

        animationRef.current = requestAnimationFrame(draw);
      }, 16); // ~60fps
    };

    draw();
  };

  // Envoyer requête d'échantillonnage
  const sendSamplingRequest = async (data, retries = 3) => {
    if (apiStatus !== 'connected') return;
    for (let i = 0; i < retries; i++) {
      try {
        const response = await fetch(`${API_BASE_URL}/echantillonnage/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ signal: data, fe: samplingRate, duree: duration })
        });
        if (response.ok) {
          const result = await response.json();
          setResampledSignal(result.echantillons);
          setError('');
          break;
        } else {
          throw new Error('Réponse non-OK');
        }
      } catch (err) {
        if (i === retries - 1) setError('Erreur échantillonnage: ' + err.message);
      }
    }
  };

  // Appliquer filtre passe-bas
  const applyLowpass = async () => {
    if (apiStatus !== 'connected' || !signalData.length) return;
    try {
      const response = await fetch(`${API_BASE_URL}/lowpass/?cutoff_hz=${cutoffHz}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signal: signalData })
      });
      if (response.ok) {
        const result = await response.json();
        setFilteredSignal(result.filtered);
        setError('');
      } else {
        setError('Erreur lors du filtrage');
      }
    } catch (err) {
      setError('Erreur lors du filtrage: ' + err.message);
    }
  };

  // Appliquer IFFT
  const applyIfft = async () => {
    if (apiStatus !== 'connected' || !fftData.real.length) return;
    try {
      const response = await fetch(`${API_BASE_URL}/ifft/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fftData)
      });
      if (response.ok) {
        const result = await response.json();
        setSignalData(result.signal);
        setError('');
      } else {
        setError('Erreur lors de l\'IFFT');
      }
    } catch (err) {
      setError('Erreur IFFT: ' + err.message);
    }
  };

  // Visualisation signal sur canvas
  const visualizeSignal = (data, canvas) => {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const width = canvas.width;
    const height = canvas.height;

    ctx.clearRect(0, 0, width, height);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#3b82f6';
    ctx.beginPath();

    const sliceWidth = width / data.length;
    let x = 0;

    for (let i = 0; i < data.length; i++) {
      const y = height / 2 + data[i] * (height / 2);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      x += sliceWidth;
    }

    ctx.stroke();
  };

  // Toggle enregistrement audio
  const toggleRecording = async () => {
    if (isRecording) {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach(track => track.stop());
      }
      setIsRecording(false);
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;

        const mediaRecorder = new MediaRecorder(stream);
        const audioChunks = [];

        mediaRecorder.ondataavailable = e => audioChunks.push(e.data);
        mediaRecorder.onstop = async () => {
          const audioBlob = new Blob(audioChunks, { type: 'audio/wav' });
          const formData = new FormData();
          formData.append('file', audioBlob, 'recording.wav');

          try {
            const response = await fetch(`${API_BASE_URL}/upload-audio/`, {
              method: 'POST',
              body: formData
            });
            if (response.ok) {
              const result = await response.json();
              setFftData(result.fft);
              setError('');
            } else {
              setError('Erreur lors de l\'upload audio');
            }
          } catch (err) {
            setError('Erreur d\'upload: ' + err.message);
          }

          const audioUrl = URL.createObjectURL(audioBlob);
          const a = document.createElement('a');
          a.href = audioUrl;
          a.download = 'recording.wav';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
        };

        mediaRecorder.start();
        setIsRecording(true);

        setTimeout(() => {
          if (mediaRecorder.state !== 'inactive') {
            mediaRecorder.stop();
            setIsRecording(false);
          }
        }, duration * 1000);
      } catch (err) {
        setError('Erreur d\'enregistrement: ' + err.message);
      }
    }
  };

  // Nettoyage à la destruction du composant
  useEffect(() => {
    checkApiConnection();
    const ws = initWebSocket();

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach(track => track.stop());
      }
      if (audioContextRef.current) {
        audioContextRef.current.close();
      }
      if (webSocketRef.current) {
        webSocketRef.current.close();
      }
    };
  }, [initWebSocket]);

  // Redessiner la FFT à chaque mise à jour des données
  useEffect(() => {
    drawFFT(fftData, svgRef.current);
  }, [fftData, drawFFT]);

  // Visualiser le signal resamplé
  useEffect(() => {
    visualizeSignal(resampledSignal, resampledCanvasRef.current);
  }, [resampledSignal]);

  return (
    <div className="min-h-screen bg-gray-100">
      <div className="max-w-7xl mx-auto bg-white rounded-xl shadow-md overflow-hidden">
        {/* En-tête */}
        <div className="p-6 bg-gradient-to-r from-blue-600 to-indigo-700 text-white">
          <h1 className="text-3xl font-bold">Analyseur de Signal Audio</h1>
          <p className="mt-2 opacity-90">
            Dashboard interactif pour l'analyse FFT avec FastAPI
          </p>
        </div>

        {/* Statut API */}
        <div className={`p-4 ${
          apiStatus === 'connected' ? 'bg-green-100 text-green-800' :
          apiStatus === 'error' ? 'bg-red-100 text-red-800' :
          'bg-yellow-100 text-yellow-800'
        }`}>
          <div className="flex items-center">
            <span className="font-semibold mr-2">Statut API:</span>
            {apiStatus === 'connected' ? (
              <span className="flex items-center">
                <span className="w-3 h-3 bg-green-500 rounded-full mr-1"></span>
                Connectée
              </span>
            ) : apiStatus === 'error' ? (
              <span className="flex items-center">
                <span className="w-3 h-3 bg-red-500 rounded-full mr-1"></span>
                Erreur de connexion
              </span>
            ) : (
              <span className="flex items-center">
                <span className="w-3 h-3 bg-yellow-500 rounded-full mr-1"></span>
                En attente...
              </span>
            )}
            <button 
              onClick={checkApiConnection}
              className="ml-auto bg-white px-3 py-1 rounded text-sm shadow"
            >
              Reconnecter
            </button>
          </div>
        </div>

        {/* Contenu principal */}
        <div className="p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Visualisation */}
          <div className="lg:col-span-2 space-y-6">
            {/* Signal temporel */}
            <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
              <h2 className="text-xl font-semibold mb-4 text-gray-800">
                Signal Temporel
              </h2>
              <div className="relative h-64">
                <canvas 
                  ref={signalCanvasRef}
                  width={800}
                  height={256}
                  className="w-full h-full border rounded"
                />
              </div>
            </div>

            {/* Signal resamplé */}
            <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
              <h2 className="text-xl font-semibold mb-4 text-gray-800">
                Signal Resamplé
              </h2>
              <div className="relative h-64">
                <canvas 
                  ref={resampledCanvasRef}
                  width={800}
                  height={256}
                  className="w-full h-full border rounded"
                />
              </div>
            </div>

            {/* Spectre fréquentiel */}
            <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
              <h2 className="text-xl font-semibold mb-4 text-gray-800">
                Analyse FFT
              </h2>
              <svg
                className="w-full h-64"
                ref={svgRef}
                width={700}
                height={256}
              />
            </div>
          </div>

          {/* Contrôles et informations */}
          <div className="space-y-6">
            {/* Paramètres */}
            <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-sm">
              <h2 className="text-xl font-semibold mb-4 text-gray-800">
                Paramètres
              </h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Fréquence d'échantillonnage (Hz)
                  </label>
                  <select
                    value={samplingRate}
                    onChange={(e) => setSamplingRate(Number(e.target.value))}
                    className="w-full p-2 border rounded-md"
                  >
                    <option value={8000}>8000</option>
                    <option value={16000}>16000</option>
                    <option value={44100}>44100</option>
                    <option value={48000}>48000</option>
                    <option value={96000}>96000</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Durée d'analyse (s)
                  </label>
                  <input
                    type="number"
                    value={duration}
                    onChange={(e) => setDuration(Number(e.target.value))}
                    min="0.1"
                    max="10"
                    step="0.1"
                    className="w-full p-2 border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Fréquence de coupure (Hz)
                  </label>
                  <input
                    type="number"
                    value={cutoffHz}
                    onChange={(e) => setCutoffHz(Number(e.target.value))}
                    min="100"
                    max="20000"
                    step="100"
                    className="w-full p-2 border rounded-md"
                  />
                </div>
              </div>
            </div>

            {/* Contrôles */}
            <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-sm">
              <h2 className="text-xl font-semibold mb-4 text-gray-800">
                Contrôles
              </h2>
              <div className="space-y-3">
                <button
                  onClick={() => isProcessing ? setIsProcessing(false) : initAudioAnalyzer()}
                  className={`w-full py-3 px-4 rounded-md font-medium flex items-center justify-center ${
                    isProcessing 
                      ? 'bg-red-500 hover:bg-red-600 text-white' 
                      : 'bg-blue-500 hover:bg-blue-600 text-white'
                  }`}
                >
                  {isProcessing ? (
                    <>
                      <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" />
                      </svg>
                      Arrêter l'analyse
                    </>
                  ) : (
                    <>
                      <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                      </svg>
                      Démarrer l'analyse
                    </>
                  )}
                </button>
                <button
                  onClick={toggleRecording}
                  className={`w-full py-3 px-4 rounded-md font-medium flex items-center justify-center ${
                    isRecording 
                      ? 'bg-red-500 hover:bg-red-600 text-white' 
                      : 'bg-green-500 hover:bg-green-600 text-white'
                  }`}
                >
                  {isRecording ? (
                    <>
                      <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" />
                      </svg>
                      Arrêter l'enregistrement
                    </>
                  ) : (
                    <>
                      <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                      </svg>
                      Enregistrer l'audio ({duration}s)
                    </>
                  )}
                </button>
                <button
                  onClick={applyLowpass}
                  className="w-full py-3 px-4 rounded-md font-medium flex items-center justify-center bg-blue-500 hover:bg-blue-600 text-white"
                >
                  Appliquer filtre passe-bas
                </button>
                <button
                  onClick={applyIfft}
                  className="w-full py-3 px-4 rounded-md font-medium flex items-center justify-center bg-purple-500 hover:bg-purple-600 text-white"
                >
                  Appliquer IFFT
                </button>
              </div>
            </div>

            {/* Résultats */}
            <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-sm">
              <h2 className="text-xl font-semibold mb-4 text-gray-800">
                Résultats
              </h2>
              <div className="space-y-3">
                <div className="bg-gray-100 p-3 rounded-md">
                  <div className="text-sm text-gray-500">Fréquence dominante</div>
                  <div className="text-2xl font-bold text-blue-600">
                    {dominantFrequency ? `${dominantFrequency} Hz` : '--'}
                  </div>
                </div>
                <div className="bg-gray-100 p-3 rounded-md">
                  <div className="text-sm text-gray-500">Niveau du signal</div>
                  <div className="h-4 bg-gray-300 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-green-500 transition-all duration-300"
                      style={{ width: `${Math.min(100, signalData.reduce((a, b) => a + Math.abs(b), 0) / signalData.length * 1000)}%` }}
                    ></div>
                  </div>
                </div>
                <div className="bg-gray-100 p-3 rounded-md">
                  <div className="text-sm text-gray-500">Données FFT</div>
                  <div className="text-xs font-mono text-gray-700 truncate">
                    {fftData.real.length > 0 ? 
                      `Re: [${fftData.real.slice(0, 3).map(n => n.toFixed(2)).join(', ')}...]` : 
                      'Aucune donnée'}
                  </div>
                  <div className="text-xs font-mono text-gray-700 truncate mt-1">
                    {fftData.imag.length > 0 ? 
                      `Im: [${fftData.imag.slice(0, 3).map(n => n.toFixed(2)).join(', ')}...]` : 
                      'Aucune donnée'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Erreurs */}
        {error && (
          <div className="p-4 bg-red-50 border-t border-red-200">
            <div className="text-red-700 flex items-center">
              <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              {error}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SignalAnalyzerDashboard;