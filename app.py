import copy
import uvicorn

from backend.main import app

LOG_CONFIG = copy.deepcopy(uvicorn.config.LOGGING_CONFIG)
LOG_CONFIG['loggers']['uvicorn.access'] = {'level': 'WARNING', 'handlers': ['access'], 'propagate': False}

if __name__ == '__main__':
    uvicorn.run(app, host='0.0.0.0', port=8000, log_config=LOG_CONFIG)
