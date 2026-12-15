import os

import requests
from fastapi import HTTPException


def describe_request_error(exc):
    """Report transport failures without logging keys, proxy URLs or response bodies."""
    chain = []
    visited = set()

    def visit(value):
        if not isinstance(value, BaseException) or id(value) in visited or len(visited) >= 12:
            return
        visited.add(id(value))
        name = type(value).__name__
        if name not in chain:
            chain.append(name)
        for item in (value.__cause__, value.__context__, getattr(value, "reason", None)):
            visit(item)
        for item in value.args:
            visit(item)

    visit(exc)
    code = None if exc.response is None else exc.response.status_code
    if code is not None:
        hint = {
            400: "请求参数不被接受，请核对模型名和思考参数；不等于密钥错误。",
            401: "认证失败，请检查聊天后台的 OLLAMA_API_KEY 或 OPENROUTER_API_KEY。",
            403: "请求被拒绝，请核对账户权限和服务访问限制。",
            404: "接口或模型未找到，请核对聊天后台的网址和模型名。",
            429: "请求受到限制，请检查账户用量并稍后再试。",
        }.get(code, "服务或中间网关返回错误，请结合状态码检查。")
        prefix = f"上游 HTTP {code}"
    elif isinstance(exc, requests.exceptions.ProxyError):
        prefix, hint = "代理连接失败", "检查运行 Python 的代理配置，以及代理程序是否正在运行。"
    elif isinstance(exc, requests.exceptions.SSLError):
        prefix, hint = "TLS 证书或握手失败", "检查系统时间、证书和代理；不要关闭证书验证。"
    elif isinstance(exc, requests.exceptions.ConnectTimeout):
        prefix, hint = "建立连接超时", "检查网络、代理和服务地址。"
    elif isinstance(exc, requests.exceptions.ReadTimeout):
        prefix, hint = "等待响应超时", "已连接但未及时得到回答，请检查网络或服务状态。"
    elif isinstance(exc, requests.exceptions.ConnectionError):
        prefix, hint = "连接失败", "可能是域名解析、连接被拒绝或连接中断；异常类型见后方。"
    else:
        prefix, hint = "请求未完成", "请检查服务地址和本机网络配置。"
    return f"{prefix}；{hint} 异常类型：{' -> '.join(chain)}"


def selected_model(default_openrouter_model: str) -> str:
    provider = os.getenv("MODEL_PROVIDER", "openrouter").strip().lower()
    if provider == "ollama":
        return os.getenv("OLLAMA_MODEL", "llama3.2")
    if provider == "ollama_cloud":
        return os.getenv("OLLAMA_CLOUD_MODEL", "deepseek-v4.1-flash")
    if provider == "openrouter":
        return os.getenv("OPENROUTER_MODEL", default_openrouter_model)
    raise HTTPException(
        status_code=500,
        detail="MODEL_PROVIDER must be 'openrouter', 'ollama', or 'ollama_cloud'.",
    )


def chat_completion(
    messages: list[dict[str, str]],
    *,
    default_openrouter_model: str,
    app_name: str,
    temperature: float,
    max_tokens: int,
) -> tuple[str, str]:
    provider = os.getenv("MODEL_PROVIDER", "openrouter").strip().lower()
    model = selected_model(default_openrouter_model)

    if provider in {"ollama", "ollama_cloud"}:
        headers = {"Content-Type": "application/json"}
        if provider == "ollama_cloud":
            api_key = os.getenv("OLLAMA_API_KEY", "").strip()
            if not api_key:
                raise HTTPException(
                    status_code=500,
                    detail="OLLAMA_API_KEY is not configured. Add it to your .env file.",
                )
            base_url = os.getenv("OLLAMA_CLOUD_BASE_URL", "https://ollama.com").rstrip("/")
            headers["Authorization"] = f"Bearer {api_key}"
        else:
            base_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")
        url = f"{base_url}/api/chat"
        payload = {
            "model": model,
            "messages": messages,
            "stream": False,
            "options": {"temperature": temperature, "num_predict": max_tokens},
        }
        if provider == "ollama":
            payload["think"] = False
        else:
            # Cloud models can expose different thinking controls. "auto" omits
            # the option; booleans and model-specific named levels are supported.
            thinking = os.getenv("OLLAMA_CLOUD_THINK", "false").strip().lower()
            if thinking not in {"", "auto"}:
                payload["think"] = {"true": True, "false": False}.get(thinking, thinking)
        timeout = 180
    else:
        api_key = os.getenv("OPENROUTER_API_KEY", "")
        if not api_key:
            raise HTTPException(
                status_code=500,
                detail="OPENROUTER_API_KEY is not configured. Add it to your .env file.",
            )
        base_url = os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/")
        url = f"{base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": os.getenv("OPENROUTER_SITE_URL", "http://localhost"),
            "X-Title": os.getenv("OPENROUTER_APP_NAME", app_name),
        }
        payload = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        timeout = 60

    try:
        response = requests.post(url, headers=headers, json=payload, timeout=timeout)
        response.raise_for_status()
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=describe_request_error(exc)) from exc

    try:
        data = response.json()
        reply = (
            data["message"]["content"]
            if provider in {"ollama", "ollama_cloud"}
            else data["choices"][0]["message"]["content"]
        )
        if not isinstance(reply, str) or not reply.strip():
            raise ValueError("Empty model reply")
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Unexpected {provider.capitalize()} response format.",
        ) from exc

    return reply, model
