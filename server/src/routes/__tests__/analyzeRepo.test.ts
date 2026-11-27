import { describe, it, expect } from 'vitest';
import { isValidRepoInput, parseRepoUrl } from '../analyzeRepo';

describe('analyzeRepo input validation', () => {
  it('accepts valid owner, repo, and branch names', () => {
    expect(isValidRepoInput('Ansh-san', 'codeviz-ai')).toBe(true);
    expect(isValidRepoInput('vercel', 'next.js', 'canary')).toBe(true);
    expect(isValidRepoInput('org_1', 'repo_2', 'feature/tree-sitter')).toBe(true);
  });

  it('rejects path traversal and injection attempts in owner/repo', () => {
    expect(isValidRepoInput('..', 'repo')).toBe(false);
    expect(isValidRepoInput('.', 'repo')).toBe(false);
    expect(isValidRepoInput('owner/evil', 'repo')).toBe(false);
    expect(isValidRepoInput('owner', 'repo?foo=bar')).toBe(false);
    expect(isValidRepoInput('owner', 'repo#hash')).toBe(false);
    expect(isValidRepoInput('', 'repo')).toBe(false);
    expect(isValidRepoInput('owner', '')).toBe(false);
  });

  it('rejects path traversal in branch ref', () => {
    expect(isValidRepoInput('owner', 'repo', '../secret')).toBe(false);
    expect(isValidRepoInput('owner', 'repo', 'main..other')).toBe(false);
    expect(isValidRepoInput('owner', 'repo', 'main?token=1')).toBe(false);
  });

  it('parses standard GitHub URLs with optional .git and branch', () => {
    expect(parseRepoUrl('https://github.com/Ansh-san/codeviz-ai')).toEqual({
      owner: 'Ansh-san',
      repo: 'codeviz-ai',
      branch: null,
    });
    expect(parseRepoUrl('https://github.com/Ansh-san/codeviz-ai.git')).toEqual({
      owner: 'Ansh-san',
      repo: 'codeviz-ai',
      branch: null,
    });
    expect(parseRepoUrl('https://github.com/Ansh-san/codeviz-ai/tree/dev')).toEqual({
      owner: 'Ansh-san',
      repo: 'codeviz-ai',
      branch: 'dev',
    });
  });

  it('throws on invalid GitHub URLs', () => {
    expect(() => parseRepoUrl('https://example.com/foo/bar')).toThrow();
  });
});
