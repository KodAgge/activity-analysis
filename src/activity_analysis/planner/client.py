"""The one call the planner makes to Claude: a streamed Messages API request.

``ModelClient`` is the seam the tests stand on: they pass a fake that returns
scripted messages, so no test or CI run calls the API. ``AnthropicClient`` is
the real one, built from the key in ``key.py``.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Protocol

import anthropic
from anthropic.types.beta import BetaMessage

MODEL = "claude-opus-5-5"

#: The longest reply one request may write: room for a whole plan as a tool input.
MAX_TOKENS = 64000

#: Planning is judgement work over a large context, so above the model's default `medium`.
EFFORT = "high"


class ModelError(Exception):
    """A request that failed; the message is safe to show the athlete and names no key."""


class ModelClient(Protocol):
    def create(self, params: dict[str, Any], on_text: Callable[[str], None]) -> BetaMessage:
        """Send one request, calling ``on_text`` with each piece of text as it streams."""
        ...


def request_params(
    *, system: str, tools: list[dict[str, Any]], messages: list[dict[str, Any]]
) -> dict[str, Any]:
    """The request: the cached system prompt and tools, then the conversation.

    Both breakpoints are an hour long, so an athlete who takes a few minutes
    to answer does not pay to write the context into the cache again. The
    top-level ``cache_control`` moves the conversation's breakpoint to its
    newest block on every request.
    """
    return {
        "model": MODEL,
        "max_tokens": MAX_TOKENS,
        "thinking": {"type": "adaptive"},
        "output_config": {"effort": EFFORT},
        "system": [
            {"type": "text", "text": system, "cache_control": {"type": "ephemeral", "ttl": "1h"}}
        ],
        "tools": tools,
        "messages": messages,
        "cache_control": {"type": "ephemeral", "ttl": "1h"},
    }


class AnthropicClient:
    """Streams each request through the ``anthropic`` SDK."""

    def __init__(self, api_key: str, http_client: Any = None) -> None:
        # The key is passed in, so the SDK reads no other credential from the
        # environment. ``http_client`` lets a test answer from a mock transport.
        self._client = anthropic.Anthropic(api_key=api_key, http_client=http_client)

    def create(self, params: dict[str, Any], on_text: Callable[[str], None]) -> BetaMessage:
        try:
            with self._client.beta.messages.stream(**params) as stream:
                for event in stream:
                    if event.type == "text":
                        on_text(event.text)
                return stream.get_final_message()
        except anthropic.AuthenticationError:
            raise ModelError(
                "the Claude API refused the key: check it in the Claude Console"
            ) from None
        except anthropic.PermissionDeniedError:
            raise ModelError("the key may not use this model or feature") from None
        except anthropic.RateLimitError:
            raise ModelError("the Claude API is rate limiting this key; wait a minute") from None
        except anthropic.APIStatusError as error:
            raise ModelError(
                f"the Claude API answered {error.status_code}: {error.message}"
            ) from None
        except anthropic.APIConnectionError:
            raise ModelError("could not reach the Claude API: check the connection") from None
        except ValueError:
            # A tool input the SDK could not parse: the reply has no call to
            # answer, so the turn ends and the athlete sends the message again.
            raise ModelError("Claude's reply could not be read; send the message again") from None
