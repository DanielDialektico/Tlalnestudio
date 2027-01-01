import pytest
from fastapi.testclient import TestClient

from tlalne_worker.main import app

EVIL = "https://pagina-ajena.example"
client = TestClient(app)


def test_foreign_page_cannot_import_by_path(tmp_path):
    res = client.post("/api/media/import-path", json={"path": str(tmp_path)}, headers={"Origin": EVIL})
    assert res.status_code == 403
    assert "access-control-allow-origin" not in res.headers


@pytest.mark.parametrize(
    "headers",
    [
        {"Origin": EVIL},
        {"Origin": "null"},
        {"Referer": f"{EVIL}/x"},
        {"Sec-Fetch-Site": "cross-site"},
        {"Sec-Fetch-Site": "same-site"},
        {"Host": "pagina-ajena.example"},
    ],
)
def test_dev_mode_rejects_foreign_requests(headers):
    assert client.get("/api/luts", headers=headers).status_code == 403


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Origin": "http://127.0.0.1:1420"},
        {"Origin": "http://localhost:1420"},
        {"Referer": "http://localhost:1420/", "Sec-Fetch-Site": "cross-site"},
        {"Host": "127.0.0.1:8765"},
    ],
)
def test_dev_mode_accepts_editor(headers):
    assert client.get("/api/luts", headers=headers).status_code == 200


def test_token_mode_requires_the_key(monkeypatch):
    monkeypatch.setenv("TLALNE_WORKER_TOKEN", "clave-de-prueba")
    for headers in ({}, {"Origin": "http://127.0.0.1:1420"}, {"X-Tlalne-Token": "otra"}):
        assert client.get("/api/luts", headers=headers).status_code == 403
    ok = {"X-Tlalne-Token": "clave-de-prueba"}
    assert client.get("/api/luts", headers=ok).status_code == 200
    assert client.get("/api/luts", headers={**ok, "Host": "pagina-ajena.example"}).status_code == 403
