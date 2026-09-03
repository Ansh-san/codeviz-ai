import { useState, useCallback, useRef } from 'react';
import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

// How long to wait before showing the "waking up server" message (ms)
const COLD_START_THRESHOLD_MS = 5000;
// Extended timeout to survive a Render cold start (75 s)
const REQUEST_TIMEOUT_MS = 75000;

export function useParser() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [isWakingUp, setIsWakingUp] = useState(false);
  const wakeTimerRef = useRef(null);

  const parse = useCallback(async (code, language) => {
    if (!code.trim()) {
      setError('Please enter some code to parse');
      return null;
    }
    setLoading(true);
    setError(null);
    setIsWakingUp(false);

    // Show "waking up" banner if the request takes more than 5 s
    wakeTimerRef.current = setTimeout(() => setIsWakingUp(true), COLD_START_THRESHOLD_MS);

    try {
      const res = await axios.post(`${API_BASE}/parse`, { code, language }, {
        timeout: REQUEST_TIMEOUT_MS
      });
      setResult(res.data);
      return res.data;
    } catch (err) {
      const isTimeout = err.code === 'ECONNABORTED' || err.message?.toLowerCase().includes('timeout');
      const msg = isTimeout
        ? 'The server took too long to respond. It may be waking up — please try again in a moment.'
        : (err.response?.data?.error || err.message || 'Parse request failed');
      setError(msg);
      return null;
    } finally {
      clearTimeout(wakeTimerRef.current);
      setIsWakingUp(false);
      setLoading(false);
    }
  }, []);

  const clearResult = useCallback(() => {
    setResult(null);
    setError(null);
  }, []);

  return { parse, loading, isWakingUp, error, result, clearResult };
}
