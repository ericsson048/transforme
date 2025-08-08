import { useState, useRef, useEffect } from 'react';
import * as d3 from 'd3';

const SignalAnalyzerDashboard = () => {
  // États de l'application
  const [isProcessing, setIsProcessing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [dominantFrequency, setDominantFrequency] = useState(0);
  const [signalData, setSignalData] = useState([]);
  const [fftData, setFftData] = useState({ real: [], imag: [] });
  const [samplingRate, setSamplingRate] = useState(44100);
  const [duration, setDuration] = useState(1.0);
  const [apiStatus, setApiStatus] = useState('disconnected');
  const [error, setError] = useState('');
  
  // Références
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const animationRef = useRef(null);
  const svgRef = useRef(null);
  const canvasRef = useRef(null);

  // Configuration API
  const API_BASE_URL = 'http://localhost:8000';

  // Tester la connexion à l'API
  const checkApiConnection = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/docs`);
      setApiStatus(response.ok ? 'connected' : 'error');
    } catch (err) {
      setApiStatus('error');
      setError('Impossible de se connecter à l\'API FastAPI');
    }
  };

  // Initialiser l'analyseur audio
  const initAudioAnalyzer = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      
      const audioContext = new (window.AudioContext || window.webkitAudioContext)();
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      
      const source = audioContext.createMediaStreamSource(stream);
      source.connect(analyser);
      
      audioContextRef.current = audioContext;
      analyserRef.current = analyser;
      
      setIsProcessing(true);
      processAudioData();
      
    } catch (err) {
      setError('Erreur d\'accès au microphone: ' + err.message);
    }
  };

  // Traiter les données audio
  const processAudioData = () => {
    if (!analyserRef.current) return;
    
    const analyser = analyserRef.current;
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    
    const draw = () => {
      animationRef.current = requestAnimationFrame(draw);
      
      analyser.getByteTimeDomainData(dataArray);
      const normalizedData = Array.from(dataArray).map(val => (val - 128) / 128);
      
      // Mettre à jour l'état et envoyer à l'API
      setSignalData(normalizedData);
      sendToFastApi(normalizedData);
      
      // Visualisation
      visualizeSignal(normalizedData);
    };
    
    draw();
  };

  // Envoyer les données à l'API FastAPI
  const sendToFastApi = async (data) => {
    if (apiStatus !== 'connected') return;
    
    try {
      // Envoi pour FFT
      const fftResponse = await fetch(`${API_BASE_URL}/fft/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signal: data })
      });
      
      if (fftResponse.ok) {
        const fftResult = await fftResponse.json();
        setFftData(fftResult.fft);
        setDominantFrequency(fftResult.freq_dominante_hz);
      }
      
      // Envoi pour échantillonnage
      await fetch(`${API_BASE_URL}/echantillonnage/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signal: data,
          fe: samplingRate,
          duree: duration
        })
      });
      
    } catch (err) {
      console.error('API Error:', err);
    }
  };

  // Visualiser le signal
  const visualizeSignal = (data) => {
    if (!canvasRef.current) return;
    
    const canvas = canvasRef.current;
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
      
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
      
      x += sliceWidth;
    }
    
    ctx.stroke();
    
    // Visualisation FFT si disponible
    if (fftData.real.length > 0) {
      const magnitudes = fftData.real.map((r, i) => 
        Math.sqrt(r * r + (fftData.imag[i] || 0) * (fftData.imag[i] || 0))
        .slice(0, 100));
      
      const maxMag = Math.max(...magnitudes);
      const normalized = magnitudes.map(m => m / maxMag * height);
      
      ctx.fillStyle = 'rgba(239, 68, 68, 0.5)';
      for (let i = 0; i < normalized.length; i++) {
        const barHeight = normalized[i];
        ctx.fillRect(i * 10, height - barHeight, 8, barHeight);
      }
    }
  };

  // Gérer l'enregistrement audio
  const toggleRecording = async () => {
    if (isRecording) {
      // Arrêter l'enregistrement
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
        
        mediaRecorder.ondataavailable = (e) => {
          audioChunks.push(e.data);
        };
        
        mediaRecorder.onstop = async () => {
          const audioBlob = new Blob(audioChunks);
          const audioUrl = URL.createObjectURL(audioBlob);
          
          // Envoyer à l'API
          const reader = new FileReader();
          reader.onloadend = async () => {
            const base64Audio = reader.result.split(',')[1];
            await fetch(`${API_BASE_URL}/upload-audio/`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ audio: base64Audio })
            });
          };
          reader.readAsDataURL(audioBlob);
          
          // Créer un lien de téléchargement
          const a = document.createElement('a');
          a.href = audioUrl;
          a.download = 'recording.wav';
          a.click();
        };
        
        mediaRecorder.start();
        setIsRecording(true);
        
        // Arrêter après la durée spécifiée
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

  // Nettoyer à la destruction
  useEffect(() => {
    checkApiConnection();
    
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
    };
  }, []);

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
                  ref={canvasRef}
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
              <div className="h-64" ref={svgRef}></div>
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
                    <option value="8000">8000</option>
                    <option value="16000">16000</option>
                    <option value="44100">44100</option>
                    <option value="48000">48000</option>
                    <option value="96000">96000</option>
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