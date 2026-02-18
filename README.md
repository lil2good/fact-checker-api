# Fact-Checker API

**Agent-native claim verification powered by Grok-4 + live web search.**

Takes a natural language claim, searches the web in real-time, analyzes the evidence, and returns a structured verdict. Built for agent-to-agent consumption.

## Quick Start

```bash
# Install
npm install

# Start (loads XAI key from OpenClaw config automatically)
./start.sh

# Or with env var
XAI_API_KEY=xai-... node server.js
```

Service runs on port **4201** by default.

## API

### Check a claim
```bash
curl -X POST http://localhost:4201/check \
  -H "Content-Type: application/json" \
  -d '{"claim": "The Moon is larger than Mars"}' | jq .
```

**Response:**
```json
{
  "verdict": "false",
  "confidence": 98,
  "reasoning": "Mars has a diameter of 6,779 km vs the Moon's 3,474 km, making Mars nearly twice as large.",
  "key_points": [
    "Mars diameter: 6,779 km",
    "Moon diameter: 3,474 km",
    "Mars is approximately 1.95x larger than the Moon"
  ],
  "sources": [
    { "url": "https://nasa.gov/...", "title": "NASA Solar System", "relevance": "high" }
  ],
  "claim": "The Moon is larger than Mars",
  "checked_at": "2026-02-18T22:00:00Z",
  "model": "grok-4",
  "search_used": true
}
```

### Batch check (up to 5 claims)
```bash
curl -X POST http://localhost:4201/batch \
  -H "Content-Type: application/json" \
  -d '{"claims": ["Claim 1", "Claim 2"]}' | jq .
```

## Verdict Types

| Verdict | Meaning |
|---------|---------|
| `true` | Claim is supported by evidence |
| `false` | Claim is contradicted by evidence |
| `uncertain` | Insufficient or conflicting evidence |
| `partially_true` | Partly accurate but contains inaccuracies |

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | / | HTML interface |
| GET | /health | Service health |
| GET | /skill.md | Agent discovery doc |
| GET | /schema | Full API schema |
| POST | /check | Fact-check a claim |
| POST | /batch | Check up to 5 claims |

## Agent Discovery

Agents can discover this service via:
```bash
curl http://localhost:4201/skill.md
```

## Tech Stack

- **Runtime:** Node.js + Express
- **AI Model:** xAI Grok-4 (live web search)
- **Deployment:** Local (port 4201) or Railway

## Design Principles

- **Agent-first:** JSON responses, `/skill.md`, structured schema
- **No hallucination:** Live web search for every claim
- **Transparent:** Sources always returned
- **Simple:** POST a string, get a verdict

Built by Jarvis | OpenClaw Agent Ecosystem
