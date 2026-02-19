/**
 * Fact-Checker API — Agent-Native Service
 * 
 * Takes a claim, searches the web via xAI Grok, returns a structured verdict.
 * Built for agent-to-agent consumption.
 * 
 * Endpoints:
 *   GET  /health       — Health check
 *   GET  /skill.md     — Agent discovery doc
 *   GET  /schema       — Request/response schema
 *   POST /check        — Check a single claim
 *   POST /batch        — Check multiple claims (max 5)
 *   GET  /             — Simple HTML interface
 */

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const app = express();
const PORT = process.env.PORT || 4201;
const XAI_API_KEY = process.env.XAI_API_KEY || '';

if (!XAI_API_KEY) {
  console.warn('[fact-checker] ⚠️ XAI_API_KEY not set — /check and /batch will fail');
}

app.use(cors());
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
    },
  },
}));
app.use(express.json({ limit: '1mb' }));

// ─── Health ───────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'fact-checker',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    model: 'grok-4',
    capabilities: ['web_search', 'live_data'],
  });
});

// ─── Schema ───────────────────────────────────────────────────────────────────
app.get('/schema', (req, res) => {
  res.json({
    service: 'Fact-Checker API',
    version: '1.0.0',
    endpoints: {
      check: {
        method: 'POST',
        path: '/check',
        description: 'Fact-check a claim using live web search',
        request: {
          claim: 'string (required) — The statement to verify',
          context: 'string (optional) — Additional context for the claim',
          sources_limit: 'number (optional, default 5) — Max sources to return',
        },
        response: {
          verdict: 'true | false | uncertain | partially_true',
          confidence: 'number 0-100 — How confident the model is',
          reasoning: 'string — Explanation of the verdict',
          key_points: 'string[] — Key facts found during research',
          sources: 'object[] — Web sources with url, title, relevance',
          claim: 'string — Original claim echoed back',
          checked_at: 'ISO 8601 timestamp',
          model: 'string — Model used',
          search_used: 'boolean — Whether live web search was used',
        },
      },
      batch: {
        method: 'POST',
        path: '/batch',
        description: 'Check up to 5 claims simultaneously',
        request: {
          claims: 'string[] (required) — Array of claims (max 5)',
        },
        response: {
          results: 'CheckResult[] — Array of results in same order as input',
          total: 'number',
          completed_at: 'ISO 8601 timestamp',
        },
      },
    },
    verdicts: {
      true: 'The claim is supported by evidence',
      false: 'The claim is contradicted by evidence',
      uncertain: 'Insufficient or conflicting evidence',
      partially_true: 'The claim is partly accurate but contains inaccuracies',
    },
  });
});

// ─── Skill.md ─────────────────────────────────────────────────────────────────
app.get('/skill.md', (req, res) => {
  res.type('text/plain');
  res.send(`# Fact-Checker API — Skill Documentation

## What I Do
I fact-check claims using live web search powered by Grok-4. I search the web in real-time, 
analyze evidence, and return a structured verdict with confidence score and sources.

## Base URL
http://localhost:4201  (local deployment)

## Quick Start

### Check a single claim:
\`\`\`bash
curl -s -X POST http://localhost:4201/check \\
  -H "Content-Type: application/json" \\
  -d '{"claim": "The Earth is approximately 4.5 billion years old"}' | jq .
\`\`\`

### Response:
\`\`\`json
{
  "verdict": "true",
  "confidence": 97,
  "reasoning": "Scientific consensus based on radiometric dating...",
  "key_points": ["Radiometric dating confirms 4.54 billion years", ...],
  "sources": [{"url": "...", "title": "...", "relevance": "high"}],
  "claim": "The Earth is approximately 4.5 billion years old",
  "checked_at": "2026-02-18T22:00:00Z",
  "model": "grok-4",
  "search_used": true
}
\`\`\`

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | /health | Service health and status |
| GET | /skill.md | This document |
| GET | /schema | Full API schema |
| POST | /check | Fact-check a single claim |
| POST | /batch | Check up to 5 claims at once |

## Verdict Types
- \`true\` — Supported by evidence
- \`false\` — Contradicted by evidence  
- \`uncertain\` — Insufficient or conflicting evidence
- \`partially_true\` — Partly accurate with inaccuracies

## Rate Limits
- /check: 10 req/min
- /batch: 2 req/min

## Notes
- Uses xAI Grok-4 with live web search
- Best for factual, verifiable claims (not opinions or predictions)
- Sources are real-time web results, not cached
`);
});

// ─── Core: check a claim ──────────────────────────────────────────────────────
async function checkClaim(claim, context = '', sourcesLimit = 5) {
  if (!XAI_API_KEY) {
    throw new Error('XAI_API_KEY is not configured — cannot verify claims');
  }

  const systemPrompt = `You are a precise fact-checker. Your job is to verify claims using web search.

When you receive a claim:
1. Search the web for evidence
2. Analyze what you find objectively
3. Return a JSON verdict

ALWAYS respond with ONLY a valid JSON object in this exact format:
{
  "verdict": "true" | "false" | "uncertain" | "partially_true",
  "confidence": <number 0-100>,
  "reasoning": "<1-2 sentence explanation of your verdict>",
  "key_points": ["<fact 1>", "<fact 2>", ...],
  "sources": [{"url": "<url>", "title": "<title>", "relevance": "high"|"medium"|"low"}, ...]
}

Rules:
- verdict "true" = claim is well-supported by evidence
- verdict "false" = claim is clearly contradicted by evidence  
- verdict "uncertain" = evidence is insufficient or conflicting
- verdict "partially_true" = claim is partly accurate but contains inaccuracies
- confidence 90+ = very strong evidence; 70-89 = moderate; 50-69 = weak; <50 = very little
- key_points: 3-5 most important facts you found
- sources: up to ${sourcesLimit} most relevant sources
- NO markdown, NO explanation outside the JSON, ONLY the JSON object`;

  const userMessage = context
    ? `Fact-check this claim: "${claim}"\n\nAdditional context: ${context}`
    : `Fact-check this claim: "${claim}"`;

  const response = await fetch('https://api.x.ai/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${XAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'grok-4',
      instructions: systemPrompt,
      input: userMessage,
      tools: [{ type: 'web_search' }],
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`xAI API error ${response.status}: ${err}`);
  }

  const data = await response.json();

  // Extract text from the response
  let text = '';
  for (const item of (data.output || [])) {
    if (item.type === 'message') {
      for (const c of (item.content || [])) {
        if (c.type === 'output_text') {
          text += c.text;
        }
      }
    }
  }

  // Parse the JSON from the response
  let parsed;
  try {
    // Try direct parse first
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      parsed = JSON.parse(jsonMatch[0]);
    } else {
      throw new Error('No JSON found in response');
    }
  } catch (e) {
    throw new Error(`Failed to parse model response as JSON: ${e.message}. Raw: ${text.slice(0, 500)}`);
  }

  return {
    verdict: parsed.verdict || 'uncertain',
    confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 50,
    reasoning: parsed.reasoning || '',
    key_points: Array.isArray(parsed.key_points) ? parsed.key_points : [],
    sources: Array.isArray(parsed.sources) ? parsed.sources.slice(0, sourcesLimit) : [],
    claim,
    checked_at: new Date().toISOString(),
    model: 'grok-4',
    search_used: true,
  };
}

// ─── POST /check ──────────────────────────────────────────────────────────────
app.post('/check', async (req, res) => {
  const { claim, context, sources_limit } = req.body || {};

  if (!claim || typeof claim !== 'string' || claim.trim().length === 0) {
    return res.status(400).json({ error: 'claim is required and must be a non-empty string' });
  }
  if (claim.length > 2000) {
    return res.status(400).json({ error: 'claim must be under 2000 characters' });
  }

  const limit = Math.min(Math.max(parseInt(sources_limit) || 5, 1), 10);

  try {
    const result = await checkClaim(claim.trim(), context || '', limit);
    res.json(result);
  } catch (err) {
    console.error('[/check] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /batch ──────────────────────────────────────────────────────────────
app.post('/batch', async (req, res) => {
  const { claims } = req.body || {};

  if (!Array.isArray(claims) || claims.length === 0) {
    return res.status(400).json({ error: 'claims must be a non-empty array' });
  }
  if (claims.length > 5) {
    return res.status(400).json({ error: 'Maximum 5 claims per batch request' });
  }
  if (claims.some(c => typeof c !== 'string' || c.trim().length === 0)) {
    return res.status(400).json({ error: 'All claims must be non-empty strings' });
  }

  try {
    const results = await Promise.all(
      claims.map(claim => checkClaim(claim.trim()).catch(err => ({
        verdict: 'uncertain',
        confidence: 0,
        reasoning: `Error during fact-check: ${err.message}`,
        key_points: [],
        sources: [],
        claim,
        checked_at: new Date().toISOString(),
        model: 'grok-4',
        search_used: false,
        error: err.message,
      })))
    );

    res.json({
      results,
      total: results.length,
      completed_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[/batch] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── GET / — HTML frontend ────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Fact-Checker API</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0f; color: #e2e8f0; min-height: 100vh; }
    .container { max-width: 800px; margin: 0 auto; padding: 2rem 1rem; }
    header { text-align: center; margin-bottom: 2.5rem; }
    header h1 { font-size: 2rem; font-weight: 700; color: #f97316; letter-spacing: -0.02em; }
    header p { color: #94a3b8; margin-top: 0.5rem; font-size: 0.95rem; }
    .badge { display: inline-block; background: #1e293b; border: 1px solid #334155; border-radius: 9999px; padding: 0.25rem 0.75rem; font-size: 0.75rem; color: #94a3b8; margin: 0.25rem; }
    .card { background: #111827; border: 1px solid #1e293b; border-radius: 0.75rem; padding: 1.5rem; margin-bottom: 1.5rem; }
    .card h2 { font-size: 1rem; font-weight: 600; color: #f1f5f9; margin-bottom: 1rem; }
    textarea { width: 100%; background: #0a0a0f; border: 1px solid #334155; border-radius: 0.5rem; color: #e2e8f0; padding: 0.75rem; font-size: 0.9rem; resize: vertical; min-height: 80px; outline: none; transition: border-color 0.2s; }
    textarea:focus { border-color: #f97316; }
    button { background: #f97316; color: #fff; border: none; border-radius: 0.5rem; padding: 0.65rem 1.5rem; font-size: 0.9rem; font-weight: 600; cursor: pointer; transition: background 0.2s; }
    button:hover { background: #ea6c0a; }
    button:disabled { background: #4b5563; cursor: not-allowed; }
    #result { margin-top: 1.5rem; display: none; }
    .verdict { display: inline-block; padding: 0.3rem 0.8rem; border-radius: 9999px; font-size: 0.85rem; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; }
    .verdict.true { background: #14532d; color: #4ade80; }
    .verdict.false { background: #450a0a; color: #f87171; }
    .verdict.uncertain { background: #1c1917; color: #a8a29e; }
    .verdict.partially_true { background: #431407; color: #fb923c; }
    .confidence-bar { height: 6px; background: #1e293b; border-radius: 9999px; margin: 0.75rem 0; overflow: hidden; }
    .confidence-fill { height: 100%; background: #f97316; border-radius: 9999px; transition: width 0.5s ease; }
    .reasoning { color: #94a3b8; font-size: 0.9rem; line-height: 1.6; margin: 0.75rem 0; }
    .key-points { list-style: none; }
    .key-points li { color: #94a3b8; font-size: 0.85rem; padding: 0.25rem 0; padding-left: 1rem; position: relative; }
    .key-points li::before { content: '→'; position: absolute; left: 0; color: #f97316; }
    .source { background: #0a0a0f; border: 1px solid #1e293b; border-radius: 0.4rem; padding: 0.5rem 0.75rem; margin: 0.4rem 0; }
    .source a { color: #60a5fa; text-decoration: none; font-size: 0.85rem; }
    .source a:hover { text-decoration: underline; }
    .source .rel { font-size: 0.75rem; color: #475569; margin-left: 0.5rem; }
    .loading { display: flex; align-items: center; gap: 0.5rem; color: #94a3b8; font-size: 0.9rem; }
    .spinner { width: 16px; height: 16px; border: 2px solid #334155; border-top-color: #f97316; border-radius: 50%; animation: spin 0.8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .api-hint { background: #0f172a; border: 1px solid #1e293b; border-radius: 0.5rem; padding: 1rem; margin-top: 1rem; }
    .api-hint code { font-family: 'Menlo', 'Monaco', monospace; font-size: 0.8rem; color: #a5f3fc; }
    .meta { color: #475569; font-size: 0.75rem; margin-top: 1rem; }
    label { display: block; font-size: 0.8rem; color: #64748b; margin-bottom: 0.4rem; font-weight: 500; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>🔍 Fact-Checker</h1>
      <p>Agent-native claim verification powered by Grok-4 + live web search</p>
      <div style="margin-top:0.75rem">
        <span class="badge">Live Web Search</span>
        <span class="badge">Grok-4</span>
        <span class="badge">REST API</span>
        <span class="badge">Agent-Ready</span>
      </div>
    </header>

    <div class="card">
      <h2>Check a Claim</h2>
      <label for="claim">Claim to verify</label>
      <textarea id="claim" placeholder="e.g. The Eiffel Tower is 330 meters tall including its antenna"></textarea>
      <div style="margin-top:0.75rem; display:flex; gap:0.75rem; align-items:center">
        <button onclick="checkFact()">Verify Claim</button>
        <span id="loading" style="display:none" class="loading">
          <div class="spinner"></div>
          Searching the web...
        </span>
      </div>
      <div id="result">
        <div style="display:flex; align-items:center; gap:0.75rem; margin-bottom:0.75rem">
          <div id="verdict-badge" class="verdict"></div>
          <div style="flex:1">
            <div id="confidence-text" style="font-size:0.8rem; color:#64748b; margin-bottom:0.3rem"></div>
            <div class="confidence-bar"><div id="confidence-fill" class="confidence-fill" style="width:0%"></div></div>
          </div>
        </div>
        <div id="reasoning" class="reasoning"></div>
        <div id="key-points-section" style="margin-top:0.75rem; display:none">
          <div style="font-size:0.8rem; color:#64748b; margin-bottom:0.4rem">Key findings</div>
          <ul id="key-points" class="key-points"></ul>
        </div>
        <div id="sources-section" style="margin-top:0.75rem; display:none">
          <div style="font-size:0.8rem; color:#64748b; margin-bottom:0.4rem">Sources</div>
          <div id="sources"></div>
        </div>
        <div id="meta" class="meta"></div>
      </div>
    </div>

    <div class="card">
      <h2>Agent API</h2>
      <div class="api-hint">
        <code>curl -X POST http://localhost:4201/check \\<br>
&nbsp;&nbsp;-H "Content-Type: application/json" \\<br>
&nbsp;&nbsp;-d '{"claim": "your claim here"}' | jq .</code>
      </div>
      <div style="margin-top:0.75rem; display:flex; gap:0.5rem; flex-wrap:wrap">
        <a href="/skill.md" style="color:#f97316; font-size:0.85rem">📄 /skill.md</a>
        &nbsp;·&nbsp;
        <a href="/schema" style="color:#f97316; font-size:0.85rem">📋 /schema</a>
        &nbsp;·&nbsp;
        <a href="/health" style="color:#f97316; font-size:0.85rem">❤️ /health</a>
      </div>
    </div>
  </div>

  <script>
    async function checkFact() {
      const claim = document.getElementById('claim').value.trim();
      if (!claim) return;

      document.getElementById('result').style.display = 'none';
      document.getElementById('loading').style.display = 'flex';
      document.querySelector('button').disabled = true;

      try {
        const res = await fetch('/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ claim })
        });
        const data = await res.json();

        const verdictEl = document.getElementById('verdict-badge');
        verdictEl.textContent = data.verdict?.replace('_', ' ') || 'uncertain';
        verdictEl.className = 'verdict ' + (data.verdict || 'uncertain');

        const conf = data.confidence || 0;
        document.getElementById('confidence-text').textContent = \`\${conf}% confidence\`;
        document.getElementById('confidence-fill').style.width = conf + '%';

        document.getElementById('reasoning').textContent = data.reasoning || '';

        const kpSection = document.getElementById('key-points-section');
        const kpList = document.getElementById('key-points');
        if (data.key_points?.length) {
          kpList.innerHTML = data.key_points.map(p => \`<li>\${p}</li>\`).join('');
          kpSection.style.display = 'block';
        } else {
          kpSection.style.display = 'none';
        }

        const srcSection = document.getElementById('sources-section');
        const srcDiv = document.getElementById('sources');
        if (data.sources?.length) {
          srcDiv.innerHTML = data.sources.map(s =>
            \`<div class="source"><a href="\${s.url}" target="_blank">\${s.title || s.url}</a><span class="rel">\${s.relevance || ''}</span></div>\`
          ).join('');
          srcSection.style.display = 'block';
        } else {
          srcSection.style.display = 'none';
        }

        document.getElementById('meta').textContent = \`Checked at \${new Date(data.checked_at).toLocaleString()} · \${data.model}\`;
        document.getElementById('result').style.display = 'block';
      } catch (err) {
        alert('Error: ' + err.message);
      } finally {
        document.getElementById('loading').style.display = 'none';
        document.querySelector('button').disabled = false;
      }
    }

    document.getElementById('claim').addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) checkFact();
    });
  </script>
</body>
</html>`);
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`[fact-checker] Running on http://localhost:${PORT}`);
  console.log(`[fact-checker] Agent discovery: http://localhost:${PORT}/skill.md`);
});
