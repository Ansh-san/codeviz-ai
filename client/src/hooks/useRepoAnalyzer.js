import { useState, useCallback, useRef } from 'react';
import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

const COLD_START_THRESHOLD_MS = 5000;

export function useRepoAnalyzer() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState(null); // status message
  const [isWakingUp, setIsWakingUp] = useState(false);
  const wakeTimerRef = useRef(null);

  const analyzeRepo = useCallback(async (repoUrl) => {
    if (!repoUrl?.trim()) {
      setError('Please enter a GitHub repository URL');
      return null;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    setIsWakingUp(false);
    setProgress('Fetching repository metadata...');

    wakeTimerRef.current = setTimeout(() => setIsWakingUp(true), COLD_START_THRESHOLD_MS);

    try {
      const res = await axios.post(
        `${API_BASE}/analyze-repo`,
        { repoUrl: repoUrl.trim() },
        { timeout: 120000 } // 2 min — large repos may take a while
      );

      const data = res.data;
      setProgress(null);
      setResult(data);

      // Build the graphData shape expected by App + CanvasView
      return {
        nodes: data.nodes,
        edges: data.edges,
        stats: {
          nodes: data.stats?.nodes ?? data.nodes.length,
          edges: data.stats?.edges ?? data.edges.length
        },
        repoMeta: {
          owner: data.owner,
          repo: data.repo,
          branch: data.branch,
          commitSha: data.commitSha,
          cached: data.cached,
          filesAnalyzed: data.stats?.files
        }
      };
    } catch (err) {
      const isTimeout = err.code === 'ECONNABORTED' || err.message?.toLowerCase().includes('timeout');
      const msg = isTimeout
        ? 'The server took too long to respond (>2 min). The service may still be waking up — try again shortly, or use a smaller repo.'
        : (err.response?.data?.error || err.message || 'Repository analysis failed');
      setError(msg);
      setProgress(null);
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
    setProgress(null);
  }, []);

  return { analyzeRepo, loading, isWakingUp, error, progress, result, clearResult };
}
