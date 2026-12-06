from fastapi import FastAPI

app = FastAPI(
    title="Fresh Inventory ML Service",
    version="0.1.0",
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/run-forecast")
def run_forecast() -> dict[str, str]:
    return {"status": "not_implemented"}


@app.post("/run-recommendation")
def run_recommendation() -> dict[str, str]:
    return {"status": "not_implemented"}
