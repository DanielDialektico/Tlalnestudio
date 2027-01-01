"""Al importar de Premiere, cada clip conserva su pista y su tiempo originales."""
from __future__ import annotations

import gzip

import pytest
from fastapi.testclient import TestClient

from tlalne_worker.main import app

TICKS = 254_016_000_000


class _Prproj:
    """Genera un .prproj mínimo con el grafo ObjectRef/ObjectURef de Premiere."""

    def __init__(self, media: list[str]) -> None:
        self.next_id = 0
        self.nodes = [
            f'<Media ObjectUID="m-{n}"><FilePath>C:/clips/{n}</FilePath><Title>{n}</Title></Media>' for n in media
        ]

    def _add(self, tag: str, body: str) -> int:
        self.next_id += 1
        self.nodes.append(f'<{tag} ObjectID="{self.next_id}">{body}</{tag}>')
        return self.next_id

    def _item(self, kind: str, name: str, start: float, end: float, src_in: float) -> int:
        source = self._add(f"{kind}MediaSource", f'<MediaSource><Media ObjectURef="m-{name}"/></MediaSource>')
        clip = self._add(
            f"{kind}Clip",
            f'<Clip><Source ObjectRef="{source}"/><InPoint>{round(src_in * TICKS)}</InPoint>'
            f"<OutPoint>{round((src_in + end - start) * TICKS)}</OutPoint></Clip>",
        )
        sub = self._add("SubClip", f'<Clip ObjectRef="{clip}"/><Name>{name}</Name>')
        start_xml = f"<Start>{round(start * TICKS)}</Start>" if start else ""  # Premiere omite Start=0
        return self._add(
            f"{kind}ClipTrackItem",
            f"<ClipTrackItem><TrackItem>{start_xml}<End>{round(end * TICKS)}</End></TrackItem>"
            f'<SubClip ObjectRef="{sub}"/></ClipTrackItem>',
        )

    def sequence(self, name: str, video: list[list[tuple]], audio: list[list[tuple]]) -> None:
        groups = ""
        for kind, tracks in (("Video", video), ("Audio", audio)):
            refs = ""
            for idx, clips in enumerate(tracks):
                items = "".join(
                    f'<TrackItem Index="{i}" ObjectRef="{self._item(kind, *c)}"/>' for i, c in enumerate(clips)
                )
                uid = f"{name}-{kind}-{idx}"
                self.nodes.append(
                    f'<{kind}ClipTrack ObjectUID="{uid}"><ClipTrack><ClipItems><TrackItems>{items}</TrackItems>'
                    f"</ClipItems></ClipTrack></{kind}ClipTrack>"
                )
                refs += f'<Track Index="{idx}" ObjectURef="{uid}"/>'
            gid = self._add(f"{kind}TrackGroup", f"<TrackGroup><Tracks>{refs}</Tracks></TrackGroup>")
            groups += f'<TrackGroup><Second ObjectRef="{gid}"/></TrackGroup>'
        self.nodes.append(
            f'<Sequence ObjectUID="{name}"><TrackGroups>{groups}</TrackGroups><Name>{name}</Name></Sequence>'
        )

    def data(self) -> bytes:
        return gzip.compress(f'<PremiereData Version="3">{"".join(self.nodes)}</PremiereData>'.encode())


def _import(filename: str, raw: bytes) -> dict:
    res = TestClient(app).post("/api/interop/import-file", files={"file": (filename, raw)})
    assert res.status_code == 200, res.text
    return res.json()


def _placed(proj: dict) -> list[tuple]:
    return sorted((c["trackId"], c["name"], c["startSec"], c["durationSec"], c["sourceInSec"]) for c in proj["clips"])


VIDEO = [
    [("a.mp4", 0, 4, 1), ("b.mp4", 4, 4.04, 0)],  # el segundo dura un fotograma a 25 fps
    [],
    [("c.mp4", 2, 5, 0.5)],
]
AUDIO = [[("a.mp4", 0, 4, 1)], [("m.wav", 0.5, 5, 0)], [], [("a.mp4", 6, 7, 2)]]
MEDIA = ["a.mp4", "b.mp4", "c.mp4", "m.wav"]
EXPECTED = sorted(
    [
        ("v1", "a.mp4", 0.0, 4.0, 1.0),
        ("v1", "b.mp4", 4.0, 0.04, 0.0),
        ("v3", "c.mp4", 2.0, 3.0, 0.5),
        ("a1", "a.mp4", 0.0, 4.0, 1.0),
        ("a2", "m.wav", 0.5, 4.5, 0.0),
        ("a4", "a.mp4", 6.0, 1.0, 2.0),
    ]
)


def test_prproj_keeps_tracks_and_times():
    src = _Prproj(MEDIA)
    src.sequence("Principal", VIDEO, AUDIO)
    proj = _import("multi.prproj", src.data())

    assert [t["id"] for t in proj["tracks"]] == ["v3", "v2", "v1", "s1", "a1", "a2", "a3", "a4"]
    assert _placed(proj) == EXPECTED
    names = {a["id"]: a["name"] for a in proj["assets"]}
    assert all(names[c["assetId"]] == c["name"] for c in proj["clips"])


def test_prproj_does_not_mix_sequences():
    src = _Prproj(MEDIA)
    src.sequence("Prueba corta", [[("b.mp4", 0, 9, 0)]], [])
    src.sequence("Principal", VIDEO, AUDIO)
    proj = _import("varias.prproj", src.data())

    assert proj["name"] == "Principal"
    assert _placed(proj) == EXPECTED


def _clipitem(name: str, start: int, end: int, src_in: int, src_out: int) -> str:
    return (
        f"<clipitem><name>{name}</name><rate><timebase>30</timebase><ntsc>TRUE</ntsc></rate>"
        f"<start>{start}</start><end>{end}</end><in>{src_in}</in><out>{src_out}</out>"
        f'<file id="f-{name}"><name>{name}</name></file></clipitem>'
    )


def _xml(video: str, audio: str = "") -> bytes:
    return (
        '<xmeml version="4"><sequence><name>Sec</name><rate><timebase>30</timebase><ntsc>TRUE</ntsc></rate>'
        f"<media><video>{video}</video><audio>{audio}</audio></media></sequence></xmeml>"
    ).encode()


def test_xml_keeps_tracks_and_ntsc_times():
    proj = _import(
        "ntsc.xml",
        _xml(
            f"<track>{_clipitem('a', 0, 30, 0, 30)}</track><track/><track>{_clipitem('b', 1800, 1860, 0, 60)}</track>",
            f"<track>{_clipitem('a', 0, 30, 0, 30)}</track><track>{_clipitem('m', 1800, 1830, 0, 30)}</track>",
        ),
    )
    assert proj["settings"]["fps"] == 29.97
    # 1800 fotogramas a 29.97 fps son 60.06 s, no 60 s
    assert _placed(proj) == [
        ("a1", "a", 0.0, 1.001, 0.0),
        ("a2", "m", 60.06, 1.001, 0.0),
        ("v1", "a", 0.0, 1.001, 0.0),
        ("v3", "b", 60.06, 2.002, 0.0),
    ]


@pytest.mark.parametrize(
    ("alignment", "cut"), [("center", 90), ("start", 80), ("end", 100), ("start-black", 80), ("end-black", 100)]
)
def test_xml_transition_between_clips(alignment: str, cut: int):
    transition = f"<transitionitem><start>80</start><end>100</end><alignment>{alignment}</alignment></transitionitem>"
    track = f"<track>{_clipitem('a', 0, -1, 0, 100)}{transition}{_clipitem('b', -1, 200, 50, 170)}</track>"
    a, b = sorted(_import("trans.xml", _xml(track))["clips"], key=lambda c: c["name"])

    def sec(frames: int) -> float:
        return pytest.approx(frames * 1001 / 30000, abs=0.002)

    assert (a["startSec"], a["durationSec"], a["sourceOutSec"]) == (sec(0), sec(cut), sec(cut))
    assert (b["startSec"], b["durationSec"]) == (sec(cut), sec(200 - cut))
    assert (b["sourceInSec"], b["sourceOutSec"]) == (sec(50 + cut - 80), sec(170))
