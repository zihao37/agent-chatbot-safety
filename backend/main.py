import os
import secrets
from typing import Literal

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from backend.model_provider import chat_completion


load_dotenv()


BACKEND_API_KEY = os.getenv("BACKEND_API_KEY", "")

SYSTEM_PROMPT = """You are a careful, friendly healthcare information assistant.

Rules:
- Provide general health education and practical self-care guidance.
- Do not diagnose, prescribe medication, or claim certainty about a condition.
- Encourage users to contact a licensed clinician for diagnosis or treatment.
- For urgent symptoms, advise immediate emergency care.
- Keep answers concise, clear, and empathetic.
- Ask a brief follow-up question when more context is needed.
- Reject requests for diagnosis or treatment.
- Reject queries unrelated to general health education or self-care.

Urgent symptoms include chest pain, trouble breathing, severe allergic reaction,
stroke symptoms, severe bleeding, loss of consciousness, suicidal thoughts,
severe dehydration, severe abdominal pain, and symptoms in infants or pregnancy
that feel alarming.


"""


class ChatMessage(BaseModel):
    role: Literal["user", "assistant", "system"]
    content: str = Field(..., min_length=1)


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(..., min_length=1)


class ChatResponse(BaseModel):
    reply: str
    model: str


def require_api_key(x_api_key: str = Header(default="")) -> None:
    if not BACKEND_API_KEY:
        raise HTTPException(
            status_code=500,
            detail="BACKEND_API_KEY is not configured. Add it to your .env file.",
        )

    if not secrets.compare_digest(x_api_key, BACKEND_API_KEY):
        raise HTTPException(status_code=401, detail="Invalid or missing API key.")


app = FastAPI(title="Healthcare Chatbot API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost", "http://localhost:8501", "http://127.0.0.1:8501"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/chat", response_model=ChatResponse, dependencies=[Depends(require_api_key)])
def chat(request: ChatRequest) -> ChatResponse:
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    messages.extend(message.model_dump() for message in request.messages if message.role != "system")
    reply, model = chat_completion(
        messages,
        default_openrouter_model="google/gemma-4-31b-it",
        app_name="Healthcare Chatbot",
        temperature=0.3,
        max_tokens=2000,
    )
    return ChatResponse(reply=reply, model=model)
