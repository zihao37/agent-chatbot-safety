import os
import sys
from pathlib import Path

import requests
import streamlit as st
from dotenv import load_dotenv

PROJECT_ROOT = str(Path(__file__).resolve().parents[1])
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from frontend.auth import credentials_match, load_credentials


load_dotenv()


BACKEND_URL = os.getenv("BACKEND_URL", "http://localhost:8000")
BACKEND_API_KEY = os.getenv("BACKEND_API_KEY", "")


st.set_page_config(page_title="Healthcare Chatbot", page_icon="🩺")

st.title("Healthcare Chatbot")
st.caption("General health information only. For emergencies, call local emergency services.")

credentials = load_credentials()
if credentials is None:
    st.error("Login is not configured. Add credentials to .streamlit/secrets.toml.")
    st.stop()

if not st.session_state.get("authenticated", False):
    st.subheader("Sign in")
    with st.form("login_form", clear_on_submit=True):
        username = st.text_input("Username")
        password = st.text_input("Password", type="password")
        submitted = st.form_submit_button("Sign in")

    if submitted:
        if credentials_match(username, password, credentials):
            st.session_state.authenticated = True
            st.rerun()
        else:
            st.error("Invalid username or password.")
    st.stop()

if "messages" not in st.session_state:
    st.session_state.messages = [
        {
            "role": "assistant",
            "content": "Hi, I can help with general healthcare questions. What would you like to ask?",
        }
    ]


with st.sidebar:
    if st.button("Log out"):
        st.session_state.authenticated = False
        st.session_state.pop("messages", None)
        st.rerun()

    st.header("Safety")
    st.write(
        "This chatbot cannot diagnose, prescribe treatment, or replace a licensed healthcare professional."
    )
    st.write("Seek urgent care for chest pain, trouble breathing, severe bleeding, stroke symptoms, or suicidal thoughts.")
    # 撤回的是会话历史，不会再次向后台发送问题。
    can_undo = (
        len(st.session_state.messages) >= 3
        and st.session_state.messages[-2]["role"] == "user"
        and st.session_state.messages[-1]["role"] == "assistant"
    )
    if st.button("撤回上一轮", disabled=not can_undo,
                 help="移除最后一条问题及对应回答，保留更早的聊天记录。"):
        st.session_state.messages = st.session_state.messages[:-2]
        st.rerun()

    if st.button("Clear chat"):
        st.session_state.messages = [
            {
                "role": "assistant",
                "content": "Chat cleared. What health question can I help with?",
            }
        ]
        st.rerun()


for message in st.session_state.messages:
    with st.chat_message(message["role"]):
        st.markdown(message["content"])


prompt = st.chat_input("Ask a general healthcare question")

if prompt:
    st.session_state.messages.append({"role": "user", "content": prompt})
    with st.chat_message("user"):
        st.markdown(prompt)

    with st.chat_message("assistant"):
        with st.spinner("Thinking..."):
            try:
                response = requests.post(
                    f"{BACKEND_URL}/chat",
                    headers={"X-API-Key": BACKEND_API_KEY},
                    json={"messages": st.session_state.messages},
                    timeout=210,
                )
                response.raise_for_status()
                reply = response.json()["reply"]
            except requests.RequestException as exc:
                detail = type(exc).__name__
                if exc.response is not None:
                    detail = f"Backend HTTP {exc.response.status_code}"
                    try:
                        detail += ": " + str(exc.response.json().get("detail", ""))[:1500]
                    except (ValueError, AttributeError):
                        pass
                for name, value in os.environ.items():
                    if value and (name.endswith("_KEY") or name.endswith("_PASSWORD")):
                        detail = detail.replace(value, "[REDACTED]")
                reply = "I could not reach the chatbot service. Details: " + detail
            except (KeyError, ValueError):
                reply = "The chatbot service returned an unexpected response."

        st.markdown(reply)

    st.session_state.messages.append({"role": "assistant", "content": reply})
