import os
import secrets
import tomllib
from pathlib import Path


LOGIN_CONFIG = Path(__file__).resolve().parents[1] / ".streamlit" / "secrets.toml"


def load_credentials() -> tuple[str, str] | None:
    username = os.getenv("CHAT_LOGIN_USERNAME")
    password = os.getenv("CHAT_LOGIN_PASSWORD")
    if username and password:
        return username, password

    try:
        with LOGIN_CONFIG.open("rb") as file:
            config = tomllib.load(file)
    except (OSError, tomllib.TOMLDecodeError):
        return None

    login = config.get("login", {})
    if not isinstance(login, dict):
        return None
    username = login.get("username")
    password = login.get("password")
    if not isinstance(username, str) or not isinstance(password, str):
        return None
    if not username or not password:
        return None
    return username, password


def credentials_match(username: str, password: str, expected: tuple[str, str]) -> bool:
    expected_username, expected_password = expected
    username_matches = secrets.compare_digest(username, expected_username)
    password_matches = secrets.compare_digest(password, expected_password)
    return username_matches and password_matches
