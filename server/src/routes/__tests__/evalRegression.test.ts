import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { safeParseSimpleAnalysis, VALID_PATTERNS } from '../analyzeSimple';

interface EvalCase {
  id: string;
  title: string;
  language: string;
  expectedPattern: string;
  acceptablePatterns?: string[];
}

interface RecordedEntry {
  id: string;
  rawJson: unknown;
}

interface RecordedEvalFile {
  total: number;
  entries: RecordedEntry[];
}

const EVAL_DIR = path.resolve(__dirname, '../../../eval');
const dataset = JSON.parse(
  fs.readFileSync(path.join(EVAL_DIR, 'dataset.json'), 'utf8')
) as EvalCase[];
const recorded = JSON.parse(
  fs.readFileSync(path.join(EVAL_DIR, 'recorded-responses.json'), 'utf8')
) as RecordedEvalFile;

describe('Simple Mode DSA pattern evaluation regression', () => {
  it('dataset contains 30 hand-labelled snippets with valid expected patterns', () => {
    expect(dataset).toHaveLength(30);
    for (const item of dataset) {
      expect(VALID_PATTERNS.has(item.expectedPattern)).toBe(true);
    }
  });

  it('has a recorded response for every dataset entry that passes defensive schema parsing', () => {
    const byId = new Map(recorded.entries.map(e => [e.id, e]));
    expect(recorded.entries).toHaveLength(dataset.length);

    for (const item of dataset) {
      const entry = byId.get(item.id);
      expect(entry).toBeDefined();
      const parsed = safeParseSimpleAnalysis(entry!.rawJson);
      expect(parsed.functions.length).toBeGreaterThanOrEqual(1);
      expect(VALID_PATTERNS.has(parsed.functions[0].pattern)).toBe(true);
    }
  });

  it('maintains >= 75% strict pattern-classification accuracy on recorded responses', () => {
    const byId = new Map(recorded.entries.map(e => [e.id, e]));
    let schemaValid = 0;
    let strictCorrect = 0;

    for (const item of dataset) {
      const entry = byId.get(item.id);
      const parsed = safeParseSimpleAnalysis(entry?.rawJson);
      const predicted = parsed.functions[0]?.pattern;
      if (predicted && VALID_PATTERNS.has(predicted)) {
        schemaValid++;
      }
      if (predicted === item.expectedPattern) {
        strictCorrect++;
      }
    }

    expect(schemaValid).toBe(30);
    expect(strictCorrect / dataset.length).toBeGreaterThanOrEqual(0.75);
  });
});
