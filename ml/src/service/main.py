"""Entrypoint re-exporting the FastAPI serving application."""

from src.serving.app import app, create_app

__all__ = ["app", "create_app"]
