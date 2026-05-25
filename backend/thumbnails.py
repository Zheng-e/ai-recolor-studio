from __future__ import annotations

import functools
from io import BytesIO
from pathlib import Path

from PIL import Image


def _get_mtime(source_path: Path) -> float:
    try:
        return source_path.stat().st_mtime
    except OSError:
        return 0.0


@functools.lru_cache(maxsize=256)
def _generate_thumbnail(path_str: str, mtime: float, max_size: int) -> bytes:
    img = Image.open(path_str)
    if img.mode in ('RGBA', 'LA', 'PA'):
        img = img.convert('RGB')
    elif img.mode != 'RGB':
        img = img.convert('RGB')
    img.thumbnail((max_size, max_size), Image.LANCZOS)
    buf = BytesIO()
    img.save(buf, format='WEBP', quality=80)
    return buf.getvalue()


def get_thumbnail(source_path: Path, max_size: int = 512) -> bytes:
    mtime = _get_mtime(source_path)
    return _generate_thumbnail(str(source_path), mtime, max_size)
