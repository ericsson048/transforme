

import { BrowserRouter as Router, Routes, Route } from "react-router-dom";
import FFTAnalyzer from "./pages/FFTAnalyzer";
import SignalAnalyzerDashboard from "./pages/SignalAnalyzerDashboard";

function App() {
  return (
    <Router>
      <Routes>
        {/* <Route path="/" element={<FFTAnalyzer />} /> */}
        <Route path="/" element={<SignalAnalyzerDashboard />} />
      </Routes>
    </Router>
  );
}

export default App;

