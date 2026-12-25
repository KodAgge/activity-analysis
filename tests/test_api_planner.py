"""The planner's routes: the only ones that write anything but run efforts."""

from __future__ import annotations

import json
import threading
from collections.abc import Iterator
from datetime import date
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from activity_analysis.api.main import create_app
from activity_analysis.api.routers.planner import Planner
from activity_analysis.config import PLAN_SNAPSHOT_DIR_ENV_VAR, Paths
from activity_analysis.plan import snapshot
from activity_analysis.plan.store import PlanStore
from activity_analysis.planner.key import KeyUnavailable
from tests.planner_fakes import FakeClient, call, reply, text
from tests.test_api_plans import CONTEXT, GOAL, NOW, _draft
from tests.test_plan_snapshot import TEMPLATE, _data
from tests.test_planner_tools import _passing_draft, _tools

TODAY = date(2027, 2, 6)


def _no_key() -> str:
    raise KeyUnavailable("no Claude API key: set ANTHROPIC_API_KEY or put the key in /k.txt")


def _client(paths: Paths, fake: FakeClient | None = None, *, key: bool = True) -> TestClient:
    planner = Planner(
        paths,
        read_key=(lambda: "sk-test") if key else _no_key,
        make_client=lambda _key: fake or FakeClient(),
        today=lambda: TODAY,
        run_command=lambda _args: (0, ""),
    )
    return TestClient(create_app(paths, planner=planner), base_url="http://localhost")


@pytest.fixture
def paths(tmp_path: Path) -> Paths:
    return Paths(tmp_path)


@pytest.fixture
def read_only(paths: Paths) -> Iterator[TestClient]:
    with TestClient(create_app(paths), base_url="http://localhost") as client:
        yield client


def _lines(body: str) -> list[dict[str, Any]]:
    return [json.loads(line) for line in body.splitlines() if line]


def test_plain_serve_mounts_no_planner_route(read_only: TestClient) -> None:
    """``test_api_efforts.py`` checks plain ``serve``'s only writes are the run efforts'."""
    app_routes = {getattr(r, "path", "") for r in read_only.app.routes}  # type: ignore[attr-defined]
    assert not any(p.startswith("/api/planner") for p in app_routes)
    assert read_only.get("/api/planner").status_code == 404
    assert read_only.post(f"/api/plans/{GOAL}/accept").status_code in (404, 405)
    assert read_only.post(f"/api/plans/{GOAL}/reject").status_code in (404, 405)


def test_status_without_a_key_says_where_one_goes(paths: Paths) -> None:
    with _client(paths, key=False) as client:
        status = client.get("/api/planner").json()
        assert status["available"] is False
        assert "ANTHROPIC_API_KEY" in status["reason"]
        assert status["model"] == "claude-opus-5-5"
        refused = client.post("/api/planner/sessions", json={})
        assert refused.status_code == 503
        assert "ANTHROPIC_API_KEY" in refused.json()["detail"]
        # Nothing else breaks: the read-only routes still answer.
        assert client.get("/api/plans").status_code == 200


def test_status_with_a_key_never_serves_it(paths: Paths) -> None:
    with _client(paths) as client:
        response = client.get("/api/planner")
        assert response.json()["available"] is True
        assert "sk-test" not in response.text


def test_a_message_streams_the_turn_and_the_session_restores(paths: Paths) -> None:
    fake = FakeClient(
        reply(text("Checking."), call("vdot", {"distance_m": 5000, "time_s": 1200})),
        reply(text("About 49.")),
    )
    with _client(paths, fake) as client:
        session = client.post("/api/planner/sessions", json={}).json()
        assert session["events"] == [] and session["busy"] is False
        sid = session["session_id"]
        streamed = client.post(f"/api/planner/sessions/{sid}/messages", json={"text": "VDOT?"})
        assert streamed.status_code == 200
        assert streamed.headers["content-type"].startswith("application/x-ndjson")
        events = _lines(streamed.text)
        assert events[0] == {"seq": 0, "type": "user", "text": "VDOT?"}
        assert events[-1]["type"] == "turn_end"
        assert any(e["type"] == "tool" and e["name"] == "vdot" for e in events)

        restored = client.get(f"/api/planner/sessions/{sid}").json()
        assert [e["type"] for e in restored["events"]][-1] == "turn_end"
        assert restored["rounds"] == 2
        assert restored["next_seq"] == len(events) - sum(e["type"] == "keepalive" for e in events)
        followed = _lines(client.get(f"/api/planner/sessions/{sid}/events?after=1").text)
        assert followed[0]["seq"] == 1


def test_an_unknown_session_is_404(paths: Paths) -> None:
    with _client(paths) as client:
        assert client.get("/api/planner/sessions/nope").status_code == 404
        sent = client.post("/api/planner/sessions/nope/messages", json={"text": "hi"})
        assert sent.status_code == 404


def test_an_empty_message_is_refused(paths: Paths) -> None:
    with _client(paths) as client:
        sid = client.post("/api/planner/sessions", json={}).json()["session_id"]
        assert (
            client.post(f"/api/planner/sessions/{sid}/messages", json={"text": ""}).status_code
            == 422
        )


def test_accept_and_reject_buttons_write_the_index(paths: Paths) -> None:
    store = PlanStore(paths)
    store.propose(_draft(), CONTEXT, now=NOW)
    with _client(paths) as client:
        accepted = client.post(f"/api/plans/{GOAL}/accept", json={"version": 1})
        assert accepted.status_code == 200
        assert accepted.json() == {
            "goal_id": GOAL,
            "number": 1,
            "status": "accepted",
            "snapshot": None,
        }
        assert store.index(GOAL).status == "active"

        again = client.post(f"/api/plans/{GOAL}/accept", json={"version": 1})
        assert again.status_code == 409
        assert "nothing pending" in again.json()["detail"]

        store.propose(_draft(target_time_s=1450.0), CONTEXT, now=NOW)
        rejected = client.post(f"/api/plans/{GOAL}/reject", json={"version": 2})
        assert rejected.json()["status"] == "rejected"
        assert [e.status for e in store.index(GOAL).versions] == ["accepted", "rejected"]


def test_accept_names_the_snapshot_it_wrote_or_could_not(
    paths: Paths, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ACTIVITY_ANALYSIS_PLAN_SNAPSHOT_DIR", str(tmp_path / "missing"))
    PlanStore(paths).propose(_draft(), CONTEXT, now=NOW)
    with _client(paths) as client:
        body = client.post(f"/api/plans/{GOAL}/accept", json={"version": 1}).json()
    assert body["status"] == "accepted"
    assert body["snapshot"].startswith("plan snapshot not written")


def test_accept_writes_the_snapshot_into_the_folder_it_is_given(
    paths: Paths, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The phone's copy of the plan is rewritten when the button accepts, as by ``plan accept``."""
    template = tmp_path / "plan-snapshot.html"
    template.write_text(TEMPLATE, encoding="utf-8")
    monkeypatch.setattr(snapshot, "find_template", lambda: template)
    folder = tmp_path / "drive"
    folder.mkdir()
    monkeypatch.setenv(PLAN_SNAPSHOT_DIR_ENV_VAR, str(folder))
    PlanStore(paths).propose(_draft(), CONTEXT, now=NOW)
    with _client(paths) as client:
        body = client.post(f"/api/plans/{GOAL}/accept", json={"version": 1}).json()
    written = folder / snapshot.FILE_NAME
    assert body["snapshot"] == f"plan snapshot written to {written}"
    assert _data(written.read_text(encoding="utf-8"))["goal_id"] == GOAL


@pytest.mark.parametrize("goal_id", ["no-such-goal", "Bad..Id"])
def test_a_decision_on_an_unknown_goal_is_404(paths: Paths, goal_id: str) -> None:
    with _client(paths) as client:
        assert client.post(f"/api/plans/{goal_id}/reject", json={"version": 1}).status_code == 404


def test_a_decision_on_a_version_no_longer_pending_is_refused(paths: Paths) -> None:
    """The page showed v1, then the chat proposed v2: Accept on v1 must not accept v2."""
    store = PlanStore(paths)
    store.propose(_draft(), CONTEXT, now=NOW)
    store.propose(_draft(target_time_s=1450.0), CONTEXT, now=NOW)
    with _client(paths) as client:
        stale = client.post(f"/api/plans/{GOAL}/accept", json={"version": 1})
        assert stale.status_code == 409
        assert "v2 is" in stale.json()["detail"]
        assert [e.status for e in store.index(GOAL).versions] == ["withdrawn", "proposed"]
        assert client.post(f"/api/plans/{GOAL}/accept", json={"version": 2}).status_code == 200


def test_a_decision_waits_for_a_proposal_the_chat_is_writing(
    ingested_store: Paths, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Accept on v1 while a chat turn writes v2: it waits, then refuses, and both writes stay.

    Without one lock over both writers, the route accepted v1 and the chat's
    write of v2 then overwrote the index with its own earlier read of it.
    """
    tools = _tools(ingested_store)
    tools.run("write_draft", {"draft": _passing_draft(ingested_store, tmp_path)})
    assert not tools.run("propose_draft", {}).is_error

    prepared = threading.Event()
    release = threading.Event()
    original = PlanStore.prepare

    def slow_prepare(self: PlanStore, *args: Any, **kwargs: Any) -> Any:
        result = original(self, *args, **kwargs)
        prepared.set()
        release.wait(5)
        return result

    monkeypatch.setattr(PlanStore, "prepare", slow_prepare)
    proposing = threading.Thread(target=tools.run, args=("propose_draft", {}))
    proposing.start()
    assert prepared.wait(5)
    answers: list[Any] = []
    with _client(ingested_store) as client:
        deciding = threading.Thread(
            target=lambda: answers.append(
                client.post(f"/api/plans/{GOAL}/accept", json={"version": 1})
            )
        )
        deciding.start()
        deciding.join(0.3)
        release.set()
        proposing.join(5)
        deciding.join(5)
    assert answers[0].status_code == 409
    assert "v2 is" in answers[0].json()["detail"]
    versions = PlanStore(ingested_store).index(GOAL).versions
    assert [e.status for e in versions] == ["withdrawn", "proposed"]


@pytest.mark.parametrize(
    "send",
    [
        lambda client: client.post("/api/planner/sessions", json={}),
        lambda client: client.post(f"/api/plans/{GOAL}/accept", json={"version": 1}),
    ],
)
def test_a_request_naming_another_host_is_refused(paths: Paths, send: Any) -> None:
    """A page that rebinds its hostname to 127.0.0.1 sends that hostname as Host."""
    PlanStore(paths).propose(_draft(), CONTEXT, now=NOW)
    with _client(paths) as client:
        client.headers["host"] = "attacker.example"
        refused = send(client)
        assert refused.status_code == 400
        client.headers["host"] = "attacker.example:8000"
        assert send(client).status_code == 400
    assert PlanStore(paths).pending(GOAL) is not None
    with _client(paths) as client:
        assert client.post("/api/planner/sessions", json={}).status_code == 200


@pytest.mark.parametrize("host", ["localhost:5173", "127.0.0.1:8000", "[::1]:8000", "[::1]"])
def test_a_loopback_host_is_answered_on_any_port(paths: Paths, host: str) -> None:
    PlanStore(paths).propose(_draft(), CONTEXT, now=NOW)
    with _client(paths) as client:
        client.headers["host"] = host
        assert client.post("/api/planner/sessions", json={}).status_code == 200
        assert client.post(f"/api/plans/{GOAL}/accept", json={"version": 1}).status_code == 200


@pytest.mark.parametrize(
    "path", [f"/api/plans/{GOAL}/accept", f"/api/plans/{GOAL}/reject", "/api/planner/sessions"]
)
def test_a_body_another_site_could_send_without_asking_is_refused(paths: Paths, path: str) -> None:
    """A browser sends a text/plain POST across sites unasked; a JSON one it asks about first."""
    PlanStore(paths).propose(_draft(), CONTEXT, now=NOW)
    with _client(paths) as client:
        sent = client.post(path, content='{"version": 1}', headers={"content-type": "text/plain"})
        assert sent.status_code == 422
        assert client.post(path, content=b"").status_code == 422
    assert PlanStore(paths).pending(GOAL) is not None


def test_a_message_while_a_turn_runs_is_409(paths: Paths) -> None:
    release = threading.Event()

    def slow(params: dict[str, Any]) -> Any:
        release.wait(5)
        return reply(text("Done."))

    with _client(paths, FakeClient(slow)) as client:
        sid = client.post("/api/planner/sessions", json={}).json()["session_id"]
        session = client.app.state.planner.sessions.get(sid)  # type: ignore[attr-defined]
        session.start_turn("One")
        busy = client.post(f"/api/planner/sessions/{sid}/messages", json={"text": "Two"})
        assert busy.status_code == 409
        assert client.get(f"/api/planner/sessions/{sid}").json()["busy"] is True
        release.set()
        events = _lines(client.get(f"/api/planner/sessions/{sid}/events?after=0").text)
        assert events[-1]["type"] == "turn_end"


def test_a_message_over_the_limit_is_refused(paths: Paths) -> None:
    with _client(paths) as client:
        sid = client.post("/api/planner/sessions", json={}).json()["session_id"]
        sent = client.post(f"/api/planner/sessions/{sid}/messages", json={"text": "x" * 20001})
        assert sent.status_code == 422


def test_a_key_added_while_the_server_runs_is_used_from_the_next_request(paths: Paths) -> None:
    keys: list[str] = []

    def read() -> str:
        if not keys:
            raise KeyUnavailable("no Claude API key")
        return keys[0]

    planner = Planner(
        paths, read_key=read, make_client=lambda _key: FakeClient(), today=lambda: TODAY
    )
    with TestClient(create_app(paths, planner=planner), base_url="http://localhost") as client:
        assert client.get("/api/planner").json()["available"] is False
        keys.append("sk-later")
        assert client.get("/api/planner").json()["available"] is True
        assert client.post("/api/planner/sessions", json={}).status_code == 200
