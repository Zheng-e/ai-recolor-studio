import asyncio
import logging
import sys
import uvicorn

if sys.platform == 'win32':
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

from backend.main import app


class _AccessLogFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        return False


logging.getLogger('uvicorn.access').addFilter(_AccessLogFilter())

if __name__ == '__main__':
    uvicorn.run(app, host='0.0.0.0', port=8000)
