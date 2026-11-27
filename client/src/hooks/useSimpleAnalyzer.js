import { useState, useCallback, useRef } from 'react';
import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

const COLD_START_THRESHOLD_MS = 5000;
// Slightly longer — structured JSON prompt needs more tokens; still covers cold start
const REQUEST_TIMEOUT_MS = 75000;

/**
 * Hook for the /api/analyze-simple endpoint.
 * Returns structured analysis data (pattern, complexity, explanation, recursion trace)
 * for a small snippet — used exclusively by SimpleModeView.
 */
export function useSimpleAnalyzer() {
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState(null);
  const [result, setResult]     = useState(null);
  const [isMock, setIsMock]     = useState(false);
  const [mockWarning, setMockWarning] = useState(null);
  const [isWakingUp, setIsWakingUp] = useState(false);
  const wakeTimerRef = useRef(null);

  const analyze = useCallback(async (code, language = 'python') => {
    setLoading(true);
    setError(null);
    setResult(null);
    setIsMock(false);
    setMockWarning(null);
    setIsWakingUp(false);

    wakeTimerRef.current = setTimeout(() => setIsWakingUp(true), COLD_START_THRESHOLD_MS);

    try {
      const res = await axios.post(
        `${API_BASE}/analyze-simple`,
        { code, language },
        { timeout: REQUEST_TIMEOUT_MS }
      );
      setResult(res.data.result);
      setIsMock(!!res.data.mock);
      setMockWarning(res.data.warning || null);
      return res.data.result;
    } catch (err) {
      const isTimeout = err.code === 'ECONNABORTED' || err.message?.toLowerCase().includes('timeout');
      const msg = isTimeout
        ? 'The server took too long to respond. It may be waking up — please try again in a moment.'
        : (err.response?.data?.error || err.message || 'Simple analysis request failed');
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
    setIsMock(false);
    setMockWarning(null);
  }, []);

  return { analyze, loading, isWakingUp, error, result, isMock, mockWarning, clearResult };
}
