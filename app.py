import logging

from backend.main import app

logging.getLogger('uvicorn.access').setLevel(logging.WARNING)

if __name__ == '__main__':
    import uvicorn

    uvicorn.run(app, host='0.0.0.0', port=8000)
