# AI Recolor Sidecar MCP and Skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an isolated sidecar package that exposes the existing AI recolor HTTP service through standard stdio and Streamable HTTP MCP transports, plus an Agent-readable Skill.

**Architecture:** Keep the running FastAPI service unchanged. Add a small `RecolorApiClient` adapter that maps stable MCP tools to the existing `/api/jobs` endpoints, then expose those tools through one `FastMCP` server selectable by transport. Add one `ai-recolor` Skill that explains the business workflow and calls the MCP instead of copying backend logic.

**Tech Stack:** Python 3, `requests`, MCP Python SDK `FastMCP`, `pytest`, PowerShell launch scripts, Markdown Skill format.

---

## File Structure

```text
standardization/
  mcp-server/
    .env.example              # Sidecar-only environment variable examples
    requirements.txt          # Dependencies for the independent MCP process
    recolor_api.py             # Existing FastAPI service adapter
    server.py                  # FastMCP tools and stdio/http entry point
    client-config.example.json # Local MCP client configuration example
    start_stdio.ps1            # Local AI client launcher
    start_http.ps1             # Streamable HTTP launcher
  skills/
    ai-recolor/
      SKILL.md                 # Agent workflow instructions
      agents/openai.yaml       # Skill list metadata
      references/api-guide.md  # MCP tools and color file format
  tests/
    test_recolor_api.py        # API adapter unit tests
    test_server_smoke.py       # MCP registration and transport smoke tests
```

## Task 1: API Adapter

**Files:**
- Create: `standardization/tests/test_recolor_api.py`
- Create: `standardization/mcp-server/recolor_api.py`

- [x] Write failing tests for submit, query, cancel, retry, download, missing input files, overwrite protection, and HTTP error conversion.
- [x] Run `python -m pytest standardization/tests/test_recolor_api.py -q` and confirm failure because `recolor_api.py` does not exist.
- [x] Implement `RecolorApiClient` using only HTTP requests to the existing service.
- [x] Run `python -m pytest standardization/tests/test_recolor_api.py -q` and confirm all adapter tests pass.

## Task 2: MCP Server and Launchers

**Files:**
- Create: `standardization/tests/test_server_smoke.py`
- Create: `standardization/mcp-server/server.py`
- Create: `standardization/mcp-server/requirements.txt`
- Create: `standardization/mcp-server/.env.example`
- Create: `standardization/mcp-server/client-config.example.json`
- Create: `standardization/mcp-server/start_stdio.ps1`
- Create: `standardization/mcp-server/start_http.ps1`

- [x] Write failing tests that inspect the registered MCP tool names and run a stdio client handshake.
- [x] Run `python -m pytest standardization/tests/test_server_smoke.py -q` and confirm failure because `server.py` does not exist.
- [x] Implement one `FastMCP` server with `submit_recolor_job`, `get_recolor_job`, `download_recolor_result`, `cancel_recolor_job`, and `retry_recolor_job`.
- [x] Add independent launch scripts for `stdio` and `streamable-http`.
- [x] Run `python -m pytest standardization/tests/test_server_smoke.py -q` and confirm MCP registration and stdio initialization pass.
- [x] Start HTTP MCP on a temporary port and verify a Streamable HTTP client can initialize and list tools.

## Task 3: Agent Skill

**Files:**
- Create: `standardization/skills/ai-recolor/SKILL.md`
- Create: `standardization/skills/ai-recolor/agents/openai.yaml`
- Create: `standardization/skills/ai-recolor/references/api-guide.md`

- [x] Initialize `ai-recolor` with the standard Skill scaffold.
- [x] Replace scaffold content with concise instructions for color recognition, garment protection, prompt intent, submission, polling, failure handling, and result download.
- [x] Document the five MCP tools and expected color TXT format in `references/api-guide.md`.
- [x] Run the Skill validator and confirm the Skill structure passes.

## Task 4: Full Verification

**Files:**
- Verify only: `standardization/`

- [x] Run `python -m pytest standardization/tests -q`.
- [x] Run `python -m pytest -q` for the existing project baseline.
- [x] Call `http://127.0.0.1:8000/api/health` and confirm the original service remains healthy.
- [x] Run `git diff --check`.
- [x] Run `git status --short` and confirm changes are limited to `standardization/` and this plan.
