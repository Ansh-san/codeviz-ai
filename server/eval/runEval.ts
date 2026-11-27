import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import {
  buildSimplePrompt,
  safeParseSimpleAnalysis,
  VALID_PATTERNS,
} from '../src/routes/analyzeSimple';

dotenv.config({ path: path.resolve(__dirname, '../.env') });

export interface EvalCase {
  id: string;
  title: string;
  language: string;
  expectedPattern: string;
  acceptablePatterns?: string[];
  code: string;
}

export interface RecordedEntry {
  id: string;
  title: string;
  language: string;
  expectedPattern: string;
  acceptablePatterns?: string[];
  modelUsed: string;
  rawText: string;
  rawJson: unknown;
}

export interface RecordedEvalFile {
  recordedAt: string;
  model: string;
  fallbackModel: string;
  total: number;
  entries: RecordedEntry[];
}

const DATASET_PATH = path.resolve(__dirname, 'dataset.json');
const RECORDED_PATH = path.resolve(__dirname, 'recorded-responses.json');

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
const GEMINI_FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash';

function tryParseJSON(raw: string): unknown {
  try {
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
}

function buildCandidateModels(cliModel?: string): string[] {
  const raw = [
    cliModel || GEMINI_MODEL,
    GEMINI_FALLBACK_MODEL,
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-2.5-flash-lite',
    'gemini-3.7-flash',
    'gemini-3.8-flash',
    'gemini-2.5-flash',
  ];
  return Array.from(new Set(raw.filter(Boolean)));
}

function flushRecordedFile(entries: RecordedEntry[]): RecordedEvalFile {
  const uniqueModels = Array.from(new Set(entries.map(e => e.modelUsed)));
  const recorded: RecordedEvalFile = {
    recordedAt: new Date().toISOString(),
    model: uniqueModels.join(', ') || GEMINI_MODEL,
    fallbackModel: GEMINI_FALLBACK_MODEL,
    total: entries.length,
    entries,
  };
  fs.writeFileSync(RECORDED_PATH, JSON.stringify(recorded, null, 2) + '\n', 'utf8');
  return recorded;
}

async function callWithFallback(
  ai: GoogleGenAI,
  candidates: string[],
  exhaustedModels: Set<string>,
  prompt: string
): Promise<{ rawText: string; modelUsed: string }> {
  let lastErr: unknown;
  for (const model of candidates) {
    if (exhaustedModels.has(model)) continue;
    try {
      const r = await ai.models.generateContent({ model, contents: prompt });
      return { rawText: r.text ?? '', modelUsed: model };
    } catch (err) {
      lastErr = err;
      if (isQuotaError(err)) {
        console.warn(`[Eval] Model "${model}" exhausted quota (429); switching to next candidate.`);
        exhaustedModels.add(model);
      } else {
        console.warn(
          `[Eval] Model "${model}" failed (${(err as Error).message}); trying next candidate.`
        );
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('All candidate Gemini models failed');
}

async function runLiveEval(
  dataset: EvalCase[],
  cliModel?: string,
  fresh = false
): Promise<RecordedEvalFile> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing in server/.env; cannot run --live evaluation.');
  }

  const ai = new GoogleGenAI({ apiKey });
  const candidates = buildCandidateModels(cliModel);
  const exhaustedModels = new Set<string>();

  const entryMap = new Map<string, RecordedEntry>();
  if (!fresh && fs.existsSync(RECORDED_PATH)) {
    const existing = JSON.parse(fs.readFileSync(RECORDED_PATH, 'utf8')) as RecordedEvalFile;
    for (const e of existing.entries ?? []) {
      entryMap.set(e.id, e);
    }
    if (entryMap.size > 0) {
      console.log(`Resuming from ${entryMap.size} already-recorded entries in recorded-responses.json`);
    }
  }

  for (let i = 0; i < dataset.length; i++) {
    const item = dataset[i];
    if (entryMap.has(item.id)) {
      const prev = entryMap.get(item.id)!;
      const parsed = safeParseSimpleAnalysis(prev.rawJson);
      const predicted = parsed.functions[0]?.pattern ?? 'PARSE_FAILED';
      console.log(
        `[${i + 1}/${dataset.length}] ${item.id} (${item.title}) -> ${predicted} [CACHED]`
      );
      continue;
    }

    const prompt = buildSimplePrompt(item.code, item.language);
    let { rawText, modelUsed } = await callWithFallback(ai, candidates, exhaustedModels, prompt);

    let rawJson = tryParseJSON(rawText);
    if (!rawJson) {
      const retryPrompt =
        prompt +
        '\n\nIMPORTANT: Your response MUST be a valid JSON object starting with { and ending with }. No other text.';
      const retry = await callWithFallback(ai, [modelUsed, ...candidates], exhaustedModels, retryPrompt);
      rawText = retry.rawText || rawText;
      modelUsed = retry.modelUsed;
      rawJson = tryParseJSON(rawText);
    }

    const parsed = safeParseSimpleAnalysis(rawJson);
    const predicted = parsed.functions[0]?.pattern ?? 'PARSE_FAILED';
    const match = predicted === item.expectedPattern ? 'PASS' : 'MISS';
    console.log(
      `[${i + 1}/${dataset.length}] ${item.id} (${item.title}) [${modelUsed}] -> ${predicted} (expected: ${item.expectedPattern}) [${match}]`
    );

    entryMap.set(item.id, {
      id: item.id,
      title: item.title,
      language: item.language,
      expectedPattern: item.expectedPattern,
      ...(item.acceptablePatterns ? { acceptablePatterns: item.acceptablePatterns } : {}),
      modelUsed,
      rawText,
      rawJson,
    });

    const orderedEntries = dataset
      .map(d => entryMap.get(d.id))
      .filter((e): e is RecordedEntry => Boolean(e));
    flushRecordedFile(orderedEntries);

    if (i < dataset.length - 1) {
      await sleep(300);
    }
  }

  const orderedEntries = dataset
    .map(d => entryMap.get(d.id))
    .filter((e): e is RecordedEntry => Boolean(e));
  return flushRecordedFile(orderedEntries);
}

export function scoreRecordedResponses(
  dataset: EvalCase[],
  recorded: RecordedEvalFile
): {
  total: number;
  schemaValid: number;
  strictCorrect: number;
  acceptableCorrect: number;
  strictAccuracy: number;
  acceptableAccuracy: number;
  perPattern: Array<{ pattern: string; total: number; strictCorrect: number; accuracy: string }>;
  misses: Array<{ id: string; title: string; expected: string; predicted: string }>;
} {
  const byId = new Map(recorded.entries.map(e => [e.id, e]));
  let schemaValid = 0;
  let strictCorrect = 0;
  let acceptableCorrect = 0;

  const patternTotals = new Map<string, { total: number; strictCorrect: number }>();
  const misses: Array<{ id: string; title: string; expected: string; predicted: string }> = [];

  for (const item of dataset) {
    if (!VALID_PATTERNS.has(item.expectedPattern)) {
      throw new Error(`Dataset item ${item.id} has invalid pattern "${item.expectedPattern}"`);
    }
    const entry = byId.get(item.id);
    const raw = entry?.rawJson ?? (entry?.rawText ? tryParseJSON(entry.rawText) : null);
    const parsed = safeParseSimpleAnalysis(raw);
    const fn = parsed.functions[0];
    const predicted = fn?.pattern ?? 'NONE';

    if (parsed.functions.length > 0 && VALID_PATTERNS.has(predicted)) {
      schemaValid++;
    }

    const bucket = patternTotals.get(item.expectedPattern) ?? { total: 0, strictCorrect: 0 };
    bucket.total++;

    const isStrict = predicted === item.expectedPattern;
    const isAcceptable =
      isStrict || (item.acceptablePatterns?.includes(predicted) ?? false);

    if (isStrict) {
      strictCorrect++;
      bucket.strictCorrect++;
    } else {
      misses.push({
        id: item.id,
        title: item.title,
        expected: item.expectedPattern,
        predicted,
      });
    }

    if (isAcceptable) {
      acceptableCorrect++;
    }

    patternTotals.set(item.expectedPattern, bucket);
  }

  const perPattern = [...patternTotals.entries()].map(([pattern, stat]) => ({
    pattern,
    total: stat.total,
    strictCorrect: stat.strictCorrect,
    accuracy: `${((stat.strictCorrect / stat.total) * 100).toFixed(1)}%`,
  }));

  const total = dataset.length;
  return {
    total,
    schemaValid,
    strictCorrect,
    acceptableCorrect,
    strictAccuracy: strictCorrect / total,
    acceptableAccuracy: acceptableCorrect / total,
    perPattern,
    misses,
  };
}

async function main(): Promise<void> {
  const isLive = process.argv.includes('--live');
  const fresh = process.argv.includes('--fresh');
  const modelArg = process.argv.find(a => a.startsWith('--model='));
  const cliModel = modelArg ? modelArg.slice('--model='.length).trim() : undefined;

  const dataset = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8')) as EvalCase[];

  let recorded: RecordedEvalFile;
  if (isLive) {
    console.log(`Running live Gemini evaluation across ${dataset.length} snippets...`);
    recorded = await runLiveEval(dataset, cliModel, fresh);
  } else {
    if (!fs.existsSync(RECORDED_PATH)) {
      throw new Error(`Recorded responses file not found at ${RECORDED_PATH}. Run with --live first.`);
    }
    recorded = JSON.parse(fs.readFileSync(RECORDED_PATH, 'utf8')) as RecordedEvalFile;
    console.log(`Evaluating recorded Gemini responses (${recorded.recordedAt}, model=${recorded.model})...`);
  }

  const summary = scoreRecordedResponses(dataset, recorded);
  console.log('\n── DSA Pattern Evaluation Summary ─────────────────────────────────');
  console.log(`Total snippets:      ${summary.total}`);
  console.log(`Valid schema:        ${summary.schemaValid}/${summary.total} (${((summary.schemaValid / summary.total) * 100).toFixed(1)}%)`);
  console.log(`Strict accuracy:     ${summary.strictCorrect}/${summary.total} (${(summary.strictAccuracy * 100).toFixed(1)}%)`);
  console.log(`Acceptable accuracy: ${summary.acceptableCorrect}/${summary.total} (${(summary.acceptableAccuracy * 100).toFixed(1)}%)`);
  console.table(summary.perPattern);

  if (summary.misses.length > 0) {
    console.log('Mismatches:');
    console.table(summary.misses);
  }

  if (summary.schemaValid < summary.total) {
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
