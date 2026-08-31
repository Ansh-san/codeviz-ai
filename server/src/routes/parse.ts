import express, { Request, Response } from 'express';
import { parsePython } from '../parsers/pythonParser';
import { parseJava } from '../parsers/javaParser';
import { parseJavaScript } from '../parsers/javascriptParser';

const router = express.Router();

interface ParseRequestBody {
  code?: string;
  language?: string;
}

const SUPPORTED_LANGUAGES = ['python', 'java', 'javascript', 'typescript'];

router.post('/', (req: Request<object, object, ParseRequestBody>, res: Response) => {
  try {
    const { code, language } = req.body;

    if (!code || typeof code !== 'string') {
      return res.status(400).json({ error: 'Missing or invalid "code" field' });
    }

    const lang = (language || 'python').toLowerCase().trim();
    if (!SUPPORTED_LANGUAGES.includes(lang)) {
      return res.status(400).json({
        error: `Unsupported language. Use one of: ${SUPPORTED_LANGUAGES.join(', ')}`
      });
    }

    console.log(`[Parse] Language: ${lang}, Code length: ${code.length} chars`);

    let result;
    if (lang === 'python') {
      result = parsePython(code);
    } else if (lang === 'java') {
      result = parseJava(code);
    } else if (lang === 'javascript') {
      // tsx grammar is a superset — handles plain JS and JSX
      result = parseJavaScript(code, 'tsx');
    } else {
      // typescript
      result = parseJavaScript(code, 'typescript');
    }

    // Deduplicate edges (same source/target/type triple)
    const seenEdges = new Set<string>();
    const dedupedEdges = result.edges.filter(e => {
      const key = `${e.source}->${e.target}:${e.data?.edgeType}`;
      if (seenEdges.has(key)) return false;
      seenEdges.add(key);
      return true;
    });

    console.log(`[Parse] Result: ${result.nodes.length} nodes, ${dedupedEdges.length} edges`);

    return res.json({
      success: true,
      language: lang,
      stats: { nodes: result.nodes.length, edges: dedupedEdges.length },
      nodes: result.nodes,
      edges: dedupedEdges
    });
  } catch (err) {
    const error = err as Error;
    console.error('[Parse Error]', error);
    return res.status(500).json({ error: 'Parse failed: ' + error.message });
  }
});

export default router;
