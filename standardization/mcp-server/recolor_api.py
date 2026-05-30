from __future__ import annotations

import json
from contextlib import ExitStack
from pathlib import Path
from typing import Any, Sequence

import requests


class RecolorApiError(RuntimeError):
    """Readable error raised when the existing recolor service cannot complete a request."""


class RecolorApiClient:
    def __init__(
        self,
        base_url: str,
        *,
        session: requests.Session | None = None,
        timeout: float = 120.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.session = session or requests.Session()
        self.timeout = timeout

    def submit_recolor_job(
        self,
        image_paths: Sequence[str],
        colors_file_path: str,
        *,
        product_id: str = "",
        garment_name: str = "",
        engine: str = "comfyui",
        api_model: str = "",
        moderation: str = "",
    ) -> dict[str, Any]:
        images = [self._existing_absolute_file(path, "商品图片") for path in image_paths]
        if not images:
            raise RecolorApiError("请至少提供一张商品图片")
        colors_file = self._existing_absolute_file(colors_file_path, "颜色文件")

        data = {
            "product_id": product_id,
            "garment_name": garment_name,
            "engine": engine,
            "api_model": api_model,
            "moderation": moderation,
        }
        with ExitStack() as stack:
            files = [
                ("images", (path.name, stack.enter_context(path.open("rb")), "application/octet-stream"))
                for path in images
            ]
            files.append(("colors_txt", (colors_file.name, stack.enter_context(colors_file.open("rb")), "text/plain")))
            return self._json_response("post", "/api/jobs", data=data, files=files)

    def get_recolor_job(self, job_id: str) -> dict[str, Any]:
        return self._json_response("get", f"/api/jobs/{self._require_job_id(job_id)}")

    def cancel_recolor_job(self, job_id: str) -> dict[str, Any]:
        return self._json_response("post", f"/api/jobs/{self._require_job_id(job_id)}/cancel")

    def retry_recolor_job(self, job_id: str) -> dict[str, Any]:
        return self._json_response("post", f"/api/jobs/{self._require_job_id(job_id)}/retry")

    def download_recolor_result(self, job_id: str, output_path: str, *, overwrite: bool = False) -> dict[str, Any]:
        target = self._absolute_path(output_path, "下载目标")
        if target.exists() and not overwrite:
            raise RecolorApiError(f"下载目标已存在，请更换路径或允许覆盖: {target}")

        response = self._request("get", f"/api/jobs/{self._require_job_id(job_id)}/download")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(response.content)
        return {
            "job_id": job_id,
            "output_path": str(target),
            "bytes_written": len(response.content),
        }

    def _json_response(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        response = self._request(method, path, **kwargs)
        try:
            payload = response.json()
        except ValueError as exc:
            raise RecolorApiError(f"AI 改色服务返回了无法识别的数据: {response.text[:300]}") from exc
        if not isinstance(payload, dict):
            raise RecolorApiError("AI 改色服务返回格式错误")
        return payload

    def _request(self, method: str, path: str, **kwargs: Any):
        try:
            response = getattr(self.session, method)(
                f"{self.base_url}{path}",
                timeout=self.timeout,
                **kwargs,
            )
            response.raise_for_status()
            return response
        except requests.RequestException as exc:
            detail = self._error_detail(getattr(exc, "response", None))
            raise RecolorApiError(f"AI 改色服务请求失败: {detail or exc}") from exc

    @staticmethod
    def _error_detail(response) -> str:
        if response is None:
            return ""
        text = response.text[:500]
        try:
            payload = json.loads(text)
        except ValueError:
            return text
        if isinstance(payload, dict) and payload.get("detail"):
            return str(payload["detail"])
        return text

    @staticmethod
    def _absolute_path(value: str, label: str) -> Path:
        path = Path(value).expanduser()
        if not path.is_absolute():
            raise RecolorApiError(f"{label}必须使用绝对路径: {value}")
        return path.resolve()

    @classmethod
    def _existing_absolute_file(cls, value: str, label: str) -> Path:
        path = cls._absolute_path(value, label)
        if not path.is_file():
            raise RecolorApiError(f"{label}不存在: {path}")
        return path

    @staticmethod
    def _require_job_id(job_id: str) -> str:
        value = job_id.strip()
        if not value:
            raise RecolorApiError("任务编号不能为空")
        return value
