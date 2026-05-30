from __future__ import annotations

import argparse
import os
from typing import Any

from mcp.server.fastmcp import FastMCP

from recolor_api import RecolorApiClient


API_BASE_URL = os.getenv("RECOLOR_API_BASE_URL", "http://127.0.0.1:8000")
MCP_HOST = os.getenv("RECOLOR_MCP_HOST", "127.0.0.1")
MCP_PORT = int(os.getenv("RECOLOR_MCP_PORT", "8765"))

api = RecolorApiClient(API_BASE_URL)
mcp = FastMCP(
    "AI Recolor Task MCP",
    instructions=(
        "Use these tools to submit AI garment recolor jobs to the existing service, "
        "track progress, retry or cancel jobs, and download completed results."
    ),
    host=MCP_HOST,
    port=MCP_PORT,
    streamable_http_path="/mcp",
    stateless_http=True,
    json_response=True,
)


@mcp.tool()
def submit_recolor_job(
    image_paths: list[str],
    colors_file_path: str,
    product_id: str = "",
    garment_name: str = "",
    engine: str = "comfyui",
    api_model: str = "",
    moderation: str = "",
) -> dict[str, Any]:
    """Submit one recolor job using absolute paths for product images and the color TXT file."""
    return api.submit_recolor_job(
        image_paths=image_paths,
        colors_file_path=colors_file_path,
        product_id=product_id,
        garment_name=garment_name,
        engine=engine,
        api_model=api_model,
        moderation=moderation,
    )


@mcp.tool()
def get_recolor_job(job_id: str) -> dict[str, Any]:
    """Get current progress, result details, and errors for a recolor job."""
    return api.get_recolor_job(job_id)


@mcp.tool()
def download_recolor_result(job_id: str, output_path: str, overwrite: bool = False) -> dict[str, Any]:
    """Download a completed recolor job as a ZIP file to an absolute local or shared path."""
    return api.download_recolor_result(job_id, output_path, overwrite=overwrite)


@mcp.tool()
def cancel_recolor_job(job_id: str) -> dict[str, Any]:
    """Cancel a queued or running recolor job."""
    return api.cancel_recolor_job(job_id)


@mcp.tool()
def retry_recolor_job(job_id: str) -> dict[str, Any]:
    """Retry a failed, paused, or cancelled recolor job."""
    return api.retry_recolor_job(job_id)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the AI recolor sidecar MCP server.")
    parser.add_argument(
        "transport",
        nargs="?",
        choices=("stdio", "http", "streamable-http"),
        default="stdio",
        help="Use stdio for local AI clients or http for Streamable HTTP.",
    )
    args = parser.parse_args()
    transport = "streamable-http" if args.transport == "http" else args.transport
    mcp.run(transport=transport)


if __name__ == "__main__":
    main()
