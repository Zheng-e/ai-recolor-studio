from __future__ import annotations

import json
import logging
import os
from dataclasses import asdict
from pathlib import Path
from typing import List, Optional

from .config import STORAGE_DIR
from .jobs import JobRecord

logger = logging.getLogger(__name__)

JOBS_DIR = STORAGE_DIR / 'jobs'


def _ensure_dir() -> None:
    JOBS_DIR.mkdir(parents=True, exist_ok=True)


def recover_tmp_files() -> int:
    """检测并恢复因崩溃遗留的 .json.tmp 文件，返回恢复数量。"""
    _ensure_dir()
    recovered = 0
    for tmp_path in JOBS_DIR.glob('*.json.tmp'):
        json_path = tmp_path.with_suffix('')  # .json.tmp -> .json
        try:
            # 验证 .tmp 文件是否是合法 JSON
            data = json.loads(tmp_path.read_text(encoding='utf-8'))
            JobRecord(**data)
        except Exception:
            logger.warning('Removing corrupt tmp file: %s', tmp_path)
            tmp_path.unlink(missing_ok=True)
            continue

        # .tmp 合法：如果 .json 不存在或 .tmp 更新，则恢复
        if not json_path.exists() or tmp_path.stat().st_mtime >= json_path.stat().st_mtime:
            tmp_path.replace(json_path)
            recovered += 1
            logger.info('Recovered job record from %s', tmp_path.name)
        else:
            # .json 更新，丢弃旧的 .tmp
            tmp_path.unlink(missing_ok=True)
    return recovered


def save_job_record(record: JobRecord) -> None:
    _ensure_dir()
    path = JOBS_DIR / f'{record.job_id}.json'
    tmp_path = path.with_suffix('.json.tmp')
    data = asdict(record)
    # 写入 tmp 文件后 flush 到磁盘，再用 os.replace() 替换
    # os.replace() 在 Windows 上使用 MoveFileExW + MOVEFILE_REPLACE_EXISTING，比 Path.replace() 更可靠
    with tmp_path.open('w', encoding='utf-8') as f:
        f.write(json.dumps(data, ensure_ascii=False, indent=2))
        f.flush()
        os.fsync(f.fileno())
    os.replace(str(tmp_path), str(path))


def load_job_record(job_id: str) -> Optional[JobRecord]:
    path = JOBS_DIR / f'{job_id}.json'
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        return JobRecord(**data)
    except Exception:
        logger.exception('Failed to load job record %s', job_id)
        return None


def list_all_job_records() -> List[JobRecord]:
    _ensure_dir()
    records = []
    for path in JOBS_DIR.glob('*.json'):
        try:
            data = json.loads(path.read_text(encoding='utf-8'))
            records.append(JobRecord(**data))
        except Exception:
            logger.exception('Failed to load job record from %s', path)
    return records


def delete_job_record(job_id: str) -> None:
    path = JOBS_DIR / f'{job_id}.json'
    if path.exists():
        path.unlink(missing_ok=True)
