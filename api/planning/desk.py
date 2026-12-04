from fastapi import FastAPI

from compute50.desk_api import router

app = FastAPI(title="Compute50 dispatch planner", docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)
