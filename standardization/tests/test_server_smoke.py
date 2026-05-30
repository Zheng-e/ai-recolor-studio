from __future__ import annotations

import sys
from pathlib import Path

import anyio
from mcp import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client


MCP_SERVER_DIR = Path(__file__).resolve().parents[1] / "mcp-server"
SERVER_FILE = MCP_SERVER_DIR / "server.py"
sys.path.insert(0, str(MCP_SERVER_DIR))

import server  # noqa: E402


EXPECTED_TOOLS = {
    "submit_recolor_job",
    "get_recolor_job",
    "download_recolor_result",
    "cancel_recolor_job",
    "retry_recolor_job",
}


def test_server_registers_expected_tools():
    async def list_registered_tools():
        return {tool.name for tool in await server.mcp.list_tools()}

    assert anyio.run(list_registered_tools) == EXPECTED_TOOLS


def test_stdio_transport_initializes_and_lists_tools():
    async def list_stdio_tools():
        params = StdioServerParameters(
            command=sys.executable,
            args=[str(SERVER_FILE), "stdio"],
            cwd=str(MCP_SERVER_DIR),
        )
        async with stdio_client(params) as (read_stream, write_stream):
            async with ClientSession(read_stream, write_stream) as session:
                await session.initialize()
                result = await session.list_tools()
                return {tool.name for tool in result.tools}

    assert anyio.run(list_stdio_tools) == EXPECTED_TOOLS
