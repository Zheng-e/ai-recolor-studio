from __future__ import annotations

import sys
from pathlib import Path

import pytest
import requests


MCP_SERVER_DIR = Path(__file__).resolve().parents[1] / "mcp-server"
sys.path.insert(0, str(MCP_SERVER_DIR))

from recolor_api import RecolorApiClient, RecolorApiError  # noqa: E402


class FakeResponse:
    def __init__(self, *, json_data=None, content: bytes = b"", status_code: int = 200, text: str = ""):
        self._json_data = json_data
        self.content = content
        self.status_code = status_code
        self.text = text

    def json(self):
        return self._json_data

    def raise_for_status(self):
        if self.status_code >= 400:
            error = requests.HTTPError(f"{self.status_code} error")
            error.response = self
            raise error


class FakeSession:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def _respond(self, method: str, url: str, kwargs):
        self.calls.append((method, url, kwargs))
        return self.responses.pop(0)

    def post(self, url: str, **kwargs):
        return self._respond("POST", url, kwargs)

    def get(self, url: str, **kwargs):
        return self._respond("GET", url, kwargs)


def test_submit_recolor_job_posts_images_color_file_and_configuration(tmp_path: Path):
    image = tmp_path / "product.png"
    image.write_bytes(b"image")
    colors = tmp_path / "colors.txt"
    colors.write_text("GARMENT: T恤\nCOLORS\n黑色: #000000\n", encoding="utf-8")
    session = FakeSession([FakeResponse(json_data={"job_id": "job-123"})])
    client = RecolorApiClient("http://127.0.0.1:8000", session=session)

    result = client.submit_recolor_job(
        image_paths=[str(image.resolve())],
        colors_file_path=str(colors.resolve()),
        product_id="SKU-1",
        engine="api",
        api_model="gpt-image-2",
    )

    assert result == {"job_id": "job-123"}
    method, url, kwargs = session.calls[0]
    assert (method, url) == ("POST", "http://127.0.0.1:8000/api/jobs")
    assert kwargs["data"]["product_id"] == "SKU-1"
    assert kwargs["data"]["engine"] == "api"
    assert kwargs["data"]["api_model"] == "gpt-image-2"
    assert [field for field, _ in kwargs["files"]] == ["images", "colors_txt"]
    assert kwargs["files"][0][1][0] == "product.png"
    assert kwargs["files"][1][1][0] == "colors.txt"


@pytest.mark.parametrize(
    ("method_name", "expected_method", "expected_path"),
    [
        ("get_recolor_job", "GET", "/api/jobs/job-123"),
        ("cancel_recolor_job", "POST", "/api/jobs/job-123/cancel"),
        ("retry_recolor_job", "POST", "/api/jobs/job-123/retry"),
    ],
)
def test_job_operations_map_to_existing_api(method_name: str, expected_method: str, expected_path: str):
    session = FakeSession([FakeResponse(json_data={"job_id": "job-123", "status": "queued"})])
    client = RecolorApiClient("http://127.0.0.1:8000/", session=session)

    result = getattr(client, method_name)("job-123")

    assert result["job_id"] == "job-123"
    method, url, _ = session.calls[0]
    assert method == expected_method
    assert url == f"http://127.0.0.1:8000{expected_path}"


def test_download_recolor_result_saves_zip_file(tmp_path: Path):
    session = FakeSession([FakeResponse(content=b"zip-bytes")])
    client = RecolorApiClient("http://127.0.0.1:8000", session=session)
    output = (tmp_path / "nested" / "result.zip").resolve()

    result = client.download_recolor_result("job-123", str(output))

    assert result == {"job_id": "job-123", "output_path": str(output), "bytes_written": 9}
    assert output.read_bytes() == b"zip-bytes"


def test_download_recolor_result_refuses_to_overwrite_by_default(tmp_path: Path):
    output = (tmp_path / "result.zip").resolve()
    output.write_bytes(b"existing")
    client = RecolorApiClient("http://127.0.0.1:8000", session=FakeSession([]))

    with pytest.raises(RecolorApiError, match="已存在"):
        client.download_recolor_result("job-123", str(output))


def test_submit_recolor_job_requires_existing_absolute_input_files(tmp_path: Path):
    colors = tmp_path / "colors.txt"
    colors.write_text("COLORS\n黑色: #000000\n", encoding="utf-8")
    client = RecolorApiClient("http://127.0.0.1:8000", session=FakeSession([]))

    with pytest.raises(RecolorApiError, match="绝对路径"):
        client.submit_recolor_job(["relative.png"], str(colors.resolve()))


def test_http_error_is_converted_to_business_readable_error():
    session = FakeSession([FakeResponse(status_code=400, text='{"detail":"颜色文件格式错误"}')])
    client = RecolorApiClient("http://127.0.0.1:8000", session=session)

    with pytest.raises(RecolorApiError, match="颜色文件格式错误"):
        client.get_recolor_job("job-123")
