$ErrorActionPreference = "Stop"

if (-not $env:RECOLOR_MCP_HOST) {
    $env:RECOLOR_MCP_HOST = "127.0.0.1"
}

if (-not $env:RECOLOR_MCP_PORT) {
    $env:RECOLOR_MCP_PORT = "8765"
}

python "$PSScriptRoot\server.py" http
