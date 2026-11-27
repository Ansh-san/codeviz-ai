import { useState, useCallback, useRef } from 'react';
import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

const COLD_START_THRESHOLD_MS = 5000;
const REQUEST_TIMEOUT_MS = 75000;

export function useAnalyzer() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [isMock, setIsMock] = useState(false);
  const [mockWarning, setMockWarning] = useState(null);
  const [isWakingUp, setIsWakingUp] = useState(false);
  const wakeTimerRef = useRef(null);

  const analyze = useCallback(async (code, nodeLabel, nodeType, language, mode = 'tech') => {
    setLoading(true);
    setError(null);
    setAnalysis(null);
    setIsMock(false);
    setMockWarning(null);
    setIsWakingUp(false);

    wakeTimerRef.current = setTimeout(() => setIsWakingUp(true), COLD_START_THRESHOLD_MS);

    try {
      const res = await axios.post(`${API_BASE}/analyze`, {
        code, nodeLabel, nodeType, language, mode
      }, {
        timeout: REQUEST_TIMEOUT_MS
      });
      setAnalysis(res.data.analysis);
      setIsMock(!!res.data.mock);
      setMockWarning(res.data.warning || null);
      return res.data.analysis;
    } catch (err) {
      const isTimeout = err.code === 'ECONNABORTED' || err.message?.toLowerCase().includes('timeout');
      const msg = isTimeout
        ? 'The server took too long to respond. It may be waking up — please try again in a moment.'
        : (err.response?.data?.error || err.message || 'Analysis request failed');
      setError(msg);
      return null;
    } finally {
      clearTimeout(wakeTimerRef.current);
      setIsWakingUp(false);
      setLoading(false);
    }
  }, []);

  const clearAnalysis = useCallback(() => {
    setAnalysis(null);
    setError(null);
    setIsMock(false);
    setMockWarning(null);
  }, []);

  return { analyze, loading, isWakingUp, error, analysis, isMock, mockWarning, clearAnalysis };
}
