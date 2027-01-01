from __future__ import annotations

import gzip
import json
import uuid
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import quote, unquote, urlparse
from xml.dom import minidom

from .models import MediaAsset, ProjectSettings, TimelineClip, TlalneProject, Track

PREMIERE_TICKS_PER_SECOND = 254_016_000_000.0


def _rational_time(seconds: float, rate: float) -> dict:
    return {
        "OTIO_SCHEMA": "RationalTime.1",
        "rate": float(rate),
        "value": round(seconds * rate, 3),
    }


def _time_range(start_sec: float, duration_sec: float, rate: float) -> dict:
    return {
        "OTIO_SCHEMA": "TimeRange.1",
        "duration": _rational_time(max(0.0, duration_sec), rate),
        "start_time": _rational_time(max(0.0, start_sec), rate),
    }


def _path_to_file_url(source_path: str) -> str:
    norm = source_path.replace("\\", "/")
    if norm.startswith("file://"):
        return norm
    if len(norm) >= 2 and norm[1] == ":":
        return "file:///" + quote(norm, safe="/:")
    return "file://" + quote(norm, safe="/")


def _file_url_to_path(url: str) -> str:
    if not url:
        return ""
    if not url.startswith("file://"):
        return url
    parsed = urlparse(url)
    p = unquote(parsed.path)
    # Windows file:///C:/...
    if len(p) >= 3 and p[0] == "/" and p[2] == ":":
        p = p[1:]
    return p


def _format_edl_tc(seconds: float, fps: float) -> str:
    rate = max(1, int(round(fps)))
    total_frames = max(0, int(round(seconds * rate)))
    ff = total_frames % rate
    total_sec = total_frames // rate
    ss = total_sec % 60
    mm = (total_sec // 60) % 60
    hh = total_sec // 3600
    return f"{hh:02d}:{mm:02d}:{ss:02d}:{ff:02d}"


# --- 1. OpenTimelineIO (.otio) ---

def export_otio(project: TlalneProject) -> str:
    fps = float(project.settings.fps or 30.0)
    asset_map = {a.id: a for a in project.assets}
    nested = {a.id for a in project.assets if a.sequenceId}  # aún no se intercambian
    otio_tracks: list[dict] = []

    for track in project.tracks:
        if track.kind not in ("video", "audio"):
            continue
        kind_label = "Video" if track.kind == "video" else "Audio"
        clips = sorted(
            [c for c in project.clips if c.trackId == track.id and not c.adjustment and c.assetId not in nested],
            key=lambda c: c.startSec,
        )
        children: list[dict] = []
        cursor = 0.0
        for clip in clips:
            if clip.startSec > cursor + 0.002:
                children.append(
                    {
                        "OTIO_SCHEMA": "Gap.1",
                        "name": "",
                        "source_range": _time_range(0.0, clip.startSec - cursor, fps),
                        "effects": [],
                        "markers": [],
                        "metadata": {},
                    }
                )
            asset = asset_map.get(clip.assetId)
            ref_url = _path_to_file_url(asset.sourcePath) if asset else ""
            available_dur = asset.durationSec if asset and asset.durationSec > 0 else clip.sourceOutSec
            children.append(
                {
                    "OTIO_SCHEMA": "Clip.2",
                    "name": clip.name,
                    "source_range": _time_range(clip.sourceInSec, clip.durationSec, fps),
                    "media_reference": {
                        "OTIO_SCHEMA": "ExternalReference.1",
                        "name": asset.name if asset else clip.name,
                        "target_url": ref_url,
                        "available_range": _time_range(0.0, available_dur, fps),
                        "metadata": {
                            "tlalnestudio": {
                                "assetId": clip.assetId,
                                "kind": clip.kind,
                                "width": asset.width if asset else None,
                                "height": asset.height if asset else None,
                            }
                        },
                    },
                    "effects": [],
                    "markers": [],
                    "metadata": {
                        "tlalnestudio": {
                            "clipId": clip.id,
                            "speed": clip.speed,
                            "reversed": clip.reversed,
                        }
                    },
                }
            )
            cursor = max(cursor, clip.startSec + clip.durationSec)

        otio_tracks.append(
            {
                "OTIO_SCHEMA": "Track.1",
                "name": track.name,
                "kind": kind_label,
                "source_range": None,
                "children": children,
                "effects": [],
                "markers": [],
                "metadata": {"tlalnestudio": {"trackId": track.id, "order": track.order}},
            }
        )

    doc = {
        "OTIO_SCHEMA": "Timeline.1",
        "name": project.name,
        "global_start_time": _rational_time(0.0, fps),
        "tracks": {
            "OTIO_SCHEMA": "Stack.1",
            "name": "tracks",
            "source_range": None,
            "children": otio_tracks,
            "effects": [],
            "markers": [],
            "metadata": {},
        },
        "metadata": {
            "tlalnestudio": {
                "schemaVersion": project.schemaVersion,
                "width": project.settings.width,
                "height": project.settings.height,
                "fps": fps,
                "sampleRate": project.settings.sampleRate,
            }
        },
    }
    return json.dumps(doc, indent=2, ensure_ascii=False)


def _rt_to_sec(rt: dict | None, fallback_rate: float) -> float:
    if not rt:
        return 0.0
    rate = float(rt.get("rate") or fallback_rate or 30.0)
    val = float(rt.get("value") or 0.0)
    return round(val / rate, 3) if rate > 0 else 0.0


def import_otio(otio_text: str, fallback_name: str = "Proyecto OTIO") -> TlalneProject:
    data = json.loads(otio_text)
    meta = (data.get("metadata") or {}).get("tlalnestudio") or {}
    fps = float(meta.get("fps") or (data.get("global_start_time") or {}).get("rate") or 30.0)
    width = int(meta.get("width") or 1920)
    height = int(meta.get("height") or 1080)
    sample_rate = int(meta.get("sampleRate") or 48000)

    tracks: list[Track] = []
    clips: list[TimelineClip] = []
    assets_by_path: dict[str, MediaAsset] = {}

    otio_tracks = ((data.get("tracks") or {}).get("children")) or []
    v_order = 0
    a_order = 0

    for t in otio_tracks:
        if t.get("OTIO_SCHEMA", "").startswith("Track"):
            kind_str = str(t.get("kind", "Video")).lower()
            is_audio = kind_str == "audio"
            if is_audio:
                a_order += 1
                order = a_order
                tid = f"a{a_order}"
                t_kind = "audio"
            else:
                v_order += 1
                order = v_order
                tid = f"v{v_order}"
                t_kind = "video"

            tracks.append(
                Track(
                    id=tid,
                    name=str(t.get("name") or tid.upper()),
                    kind=t_kind,  # type: ignore[arg-type]
                    order=order,
                )
            )

            cursor = 0.0
            for item in t.get("children") or []:
                schema = str(item.get("OTIO_SCHEMA", ""))
                sr = item.get("source_range") or {}
                dur = _rt_to_sec(sr.get("duration"), fps)
                if schema.startswith("Gap"):
                    cursor += max(0.0, dur)
                    continue
                if not schema.startswith("Clip"):
                    continue
                if dur <= 0.01:
                    continue

                src_in = _rt_to_sec(sr.get("start_time"), fps)
                ref = item.get("media_reference") or {}
                raw_url = str(ref.get("target_url") or "")
                source_path = _file_url_to_path(raw_url) or str(item.get("name") or "clip.mp4")

                if source_path not in assets_by_path:
                    avail = (ref.get("available_range") or {}).get("duration")
                    avail_dur = max(_rt_to_sec(avail, fps), src_in + dur)
                    asset_id = f"imp_{uuid.uuid4().hex[:8]}"
                    assets_by_path[source_path] = MediaAsset(
                        id=asset_id,
                        name=str(ref.get("name") or Path(source_path).name or item.get("name") or "media"),
                        kind="audio" if is_audio else "video",
                        sourcePath=source_path,
                        durationSec=round(avail_dur, 3),
                        width=None if is_audio else width,
                        height=None if is_audio else height,
                        fps=None if is_audio else fps,
                        hasVideo=not is_audio,
                        hasAudio=is_audio,
                    )
                asset = assets_by_path[source_path]
                clip_meta = ((item.get("metadata") or {}).get("tlalnestudio")) or {}
                clips.append(
                    TimelineClip(
                        id=f"clip_{uuid.uuid4().hex[:8]}",
                        assetId=asset.id,
                        trackId=tid,
                        kind="audio" if is_audio else "video",
                        name=str(item.get("name") or asset.name),
                        startSec=round(cursor, 3),
                        durationSec=round(dur, 3),
                        sourceInSec=round(src_in, 3),
                        sourceOutSec=round(src_in + dur, 3),
                        speed=float(clip_meta.get("speed") or 1.0),
                        reversed=bool(clip_meta.get("reversed") or False),
                    )
                )
                cursor += dur

    # Añadir pista de subtítulos S1 si no existe
    tracks.append(Track(id="s1", name="S1", kind="subtitle", order=1))
    tracks.sort(key=lambda tr: (0 if tr.kind == "video" else 1 if tr.kind == "subtitle" else 2, -tr.order if tr.kind == "video" else tr.order))

    return TlalneProject(
        schemaVersion="1.3.0",
        id=f"proj_{uuid.uuid4().hex[:8]}",
        name=str(data.get("name") or fallback_name),
        settings=ProjectSettings(width=width, height=height, fps=fps, sampleRate=sample_rate),
        assets=list(assets_by_path.values()),
        tracks=tracks,
        clips=clips,
    )


# --- 2. Adobe Premiere Pro / Final Cut Pro 7 XML (<xmeml version="4">) ---

def _pretty_xml(elem: ET.Element) -> str:
    raw = ET.tostring(elem, encoding="utf-8")
    reparsed = minidom.parseString(raw)
    return reparsed.toprettyxml(indent="  ", encoding="utf-8").decode("utf-8")


def export_fcp7_xml(project: TlalneProject) -> str:
    fps = int(round(project.settings.fps or 30))
    asset_map = {a.id: a for a in project.assets}
    nested = {a.id for a in project.assets if a.sequenceId}  # aún no se intercambian
    total_sec = max((c.startSec + c.durationSec for c in project.clips), default=1.0)
    total_frames = int(round(total_sec * fps))

    xmeml = ET.Element("xmeml", {"version": "4"})
    seq = ET.SubElement(xmeml, "sequence", {"id": project.id})
    ET.SubElement(seq, "name").text = project.name
    ET.SubElement(seq, "duration").text = str(total_frames)
    rate_el = ET.SubElement(seq, "rate")
    ET.SubElement(rate_el, "timebase").text = str(fps)
    ET.SubElement(rate_el, "ntsc").text = "FALSE"

    media_el = ET.SubElement(seq, "media")
    video_el = ET.SubElement(media_el, "video")
    fmt_el = ET.SubElement(video_el, "format")
    sc_el = ET.SubElement(fmt_el, "samplecharacteristics")
    ET.SubElement(sc_el, "width").text = str(project.settings.width)
    ET.SubElement(sc_el, "height").text = str(project.settings.height)
    sc_rate = ET.SubElement(sc_el, "rate")
    ET.SubElement(sc_rate, "timebase").text = str(fps)
    ET.SubElement(sc_rate, "ntsc").text = "FALSE"

    audio_el = ET.SubElement(media_el, "audio")
    defined_files: set[str] = set()

    for track in project.tracks:
        if track.kind not in ("video", "audio"):
            continue
        parent = video_el if track.kind == "video" else audio_el
        tr_el = ET.SubElement(parent, "track")
        clips = sorted([c for c in project.clips if c.trackId == track.id and not c.adjustment and c.assetId not in nested], key=lambda c: c.startSec)
        for clip in clips:
            asset = asset_map.get(clip.assetId)
            ci = ET.SubElement(tr_el, "clipitem", {"id": clip.id})
            ET.SubElement(ci, "name").text = clip.name
            dur_f = max(1, int(round(clip.durationSec * fps)))
            start_f = int(round(clip.startSec * fps))
            end_f = start_f + dur_f
            in_f = int(round(clip.sourceInSec * fps))
            out_f = int(round(clip.sourceOutSec * fps))

            ET.SubElement(ci, "duration").text = str(dur_f)
            c_rate = ET.SubElement(ci, "rate")
            ET.SubElement(c_rate, "timebase").text = str(fps)
            ET.SubElement(c_rate, "ntsc").text = "FALSE"
            ET.SubElement(ci, "start").text = str(start_f)
            ET.SubElement(ci, "end").text = str(end_f)
            ET.SubElement(ci, "in").text = str(in_f)
            ET.SubElement(ci, "out").text = str(out_f)

            file_id = f"file_{clip.assetId}"
            if file_id in defined_files:
                ET.SubElement(ci, "file", {"id": file_id})
            else:
                defined_files.add(file_id)
                f_el = ET.SubElement(ci, "file", {"id": file_id})
                ET.SubElement(f_el, "name").text = asset.name if asset else clip.name
                ET.SubElement(f_el, "pathurl").text = _path_to_file_url(asset.sourcePath) if asset else ""
                f_dur = int(round((asset.durationSec if asset else clip.sourceOutSec) * fps))
                ET.SubElement(f_el, "duration").text = str(max(1, f_dur))
                f_rate = ET.SubElement(f_el, "rate")
                ET.SubElement(f_rate, "timebase").text = str(fps)
                ET.SubElement(f_rate, "ntsc").text = "FALSE"

    return _pretty_xml(xmeml)


def _xml_rate(el: ET.Element, fallback: float) -> float:
    """Fotogramas por segundo reales de un <rate>: con ntsc=TRUE, timebase 30 son 29.97 fps."""
    timebase = float(el.findtext("./rate/timebase") or 0.0)
    if timebase <= 0:
        return fallback
    is_ntsc = (el.findtext("./rate/ntsc") or "").strip().upper() == "TRUE"
    return timebase * 1000.0 / 1001.0 if is_ntsc else timebase


def _xml_transition_cut(tr: ET.Element) -> tuple[float, float, float]:
    """Devuelve (inicio, corte, fin) de un <transitionitem> en fotogramas de la secuencia."""
    start = float(tr.findtext("start") or 0.0)
    end = float(tr.findtext("end") or 0.0)
    alignment = (tr.findtext("alignment") or "center").strip().lower()
    if alignment.startswith("start"):
        cut = start
    elif alignment.startswith("end"):
        cut = end
    else:
        cut = (start + end) / 2.0
    return start, cut, end


def import_fcp7_xml(xml_text: str, fallback_name: str = "Secuencia Premiere XML") -> TlalneProject:
    root = ET.fromstring(xml_text)
    seq = root.find(".//sequence")
    if seq is None:
        raise ValueError("El XML no contiene un nodo <sequence> válido (FCP7 / Premiere Pro XML).")

    seq_name = seq.findtext("name") or fallback_name
    fps = _xml_rate(seq, 30.0)
    width = int(seq.findtext(".//media/video/format/samplecharacteristics/width") or 1920)
    height = int(seq.findtext(".//media/video/format/samplecharacteristics/height") or 1080)

    files_meta: dict[str, tuple[str, str, float]] = {}
    for f_el in seq.findall(".//file"):
        fid = f_el.attrib.get("id")
        if not fid:
            continue
        purl = f_el.findtext("pathurl")
        fname = f_el.findtext("name")
        fdur = f_el.findtext("duration")
        if purl or fname:
            dur_sec = (float(fdur) / _xml_rate(f_el, fps)) if fdur else 0.0
            files_meta[fid] = (fname or Path(_file_url_to_path(purl or "")).name or fid, _file_url_to_path(purl or ""), dur_sec)

    tracks: list[Track] = []
    clips: list[TimelineClip] = []
    assets_by_fid: dict[str, MediaAsset] = {}

    for media_kind, order_base in (("video", 1), ("audio", 1)):
        media_node = seq.find(f"./media/{media_kind}")
        if media_node is None:
            continue
        idx = 0
        for tr_el in media_node.findall("./track"):
            idx += 1
            tid = f"{'v' if media_kind == 'video' else 'a'}{idx}"
            tracks.append(Track(id=tid, name=tid.upper(), kind=media_kind, order=order_base + idx - 1))  # type: ignore[arg-type]

            items = [el for el in tr_el if el.tag in ("clipitem", "transitionitem")]
            for pos, ci in enumerate(items):
                if ci.tag != "clipitem":
                    continue
                c_name = ci.findtext("name") or "clip"
                # start/end van en fotogramas de la secuencia; in/out, en los del propio clip
                c_fps = _xml_rate(ci, fps)
                start_f = float(ci.findtext("start") or 0.0)
                end_f = float(ci.findtext("end") or 0.0)
                in_sec = max(0.0, float(ci.findtext("in") or 0.0) / c_fps)
                out_sec = max(0.0, float(ci.findtext("out") or 0.0) / c_fps)

                # -1 indica que ese borde está bajo una transición: el tiempo real es su punto
                # de corte, y el in/out incluye el material extra que cubre la transición.
                prev_el = items[pos - 1] if pos > 0 else None
                next_el = items[pos + 1] if pos + 1 < len(items) else None
                if start_f < 0 and prev_el is not None and prev_el.tag == "transitionitem":
                    t_start, start_f, _ = _xml_transition_cut(prev_el)
                    in_sec += (start_f - t_start) / fps
                if end_f < 0 and next_el is not None and next_el.tag == "transitionitem":
                    _, end_f, t_end = _xml_transition_cut(next_el)
                    out_sec -= (t_end - end_f) / fps
                if start_f < 0:
                    start_f = max(0.0, end_f - (out_sec - in_sec) * fps)

                if end_f > start_f:
                    dur_sec = (end_f - start_f) / fps
                elif out_sec > in_sec:
                    dur_sec = out_sec - in_sec
                else:
                    dur_sec = float(ci.findtext("duration") or c_fps) / c_fps
                dur_sec = max(1.0 / fps, dur_sec)

                f_ref = ci.find("./file")
                fid = f_ref.attrib.get("id") if f_ref is not None else f"auto_{c_name}"
                if fid not in assets_by_fid:
                    fname, fpath, fdur = files_meta.get(fid, (c_name, c_name, out_sec or dur_sec))
                    assets_by_fid[fid] = MediaAsset(
                        id=f"xml_{uuid.uuid4().hex[:8]}",
                        name=fname,
                        kind="audio" if media_kind == "audio" else "video",
                        sourcePath=fpath,
                        durationSec=round(max(fdur, in_sec + dur_sec), 3),
                        width=None if media_kind == "audio" else width,
                        height=None if media_kind == "audio" else height,
                        fps=None if media_kind == "audio" else round(c_fps, 3),
                        hasVideo=media_kind == "video",
                        hasAudio=media_kind == "audio",
                    )
                asset = assets_by_fid[fid]
                clips.append(
                    TimelineClip(
                        id=f"clip_{uuid.uuid4().hex[:8]}",
                        assetId=asset.id,
                        trackId=tid,
                        kind="audio" if media_kind == "audio" else "video",
                        name=c_name,
                        startSec=round(start_f / fps, 3),
                        durationSec=round(dur_sec, 3),
                        sourceInSec=round(in_sec, 3),
                        sourceOutSec=round(out_sec if out_sec > in_sec else in_sec + dur_sec, 3),
                    )
                )

    tracks.append(Track(id="s1", name="S1", kind="subtitle", order=1))
    tracks.sort(key=lambda tr: (0 if tr.kind == "video" else 1 if tr.kind == "subtitle" else 2, -tr.order if tr.kind == "video" else tr.order))

    return TlalneProject(
        schemaVersion="1.3.0",
        id=f"proj_{uuid.uuid4().hex[:8]}",
        name=seq_name,
        settings=ProjectSettings(width=width, height=height, fps=round(fps, 3), sampleRate=48000),
        assets=list(assets_by_fid.values()),
        tracks=tracks,
        clips=clips,
    )


# --- 3. CMX 3600 EDL (.edl) ---

def export_edl(project: TlalneProject) -> str:
    fps = float(project.settings.fps or 30.0)
    asset_map = {a.id: a for a in project.assets}
    nested = {a.id for a in project.assets if a.sequenceId}  # aún no se intercambian
    track_map = {t.id: t for t in project.tracks}
    lines = [
        f"TITLE: {project.name}",
        "FCM: NON-DROP FRAME",
        "",
    ]

    ordered = sorted(
        [c for c in project.clips if not c.adjustment and c.assetId not in nested and track_map.get(c.trackId) and track_map[c.trackId].kind in ("video", "audio")],
        key=lambda c: (c.startSec, 0 if c.kind != "audio" else 1),
    )

    for idx, clip in enumerate(ordered, start=1):
        tr_code = "AA/V" if clip.linkedClipId else ("A" if clip.kind == "audio" else "V")
        reel = "AX"
        src_in = _format_edl_tc(clip.sourceInSec, fps)
        src_out = _format_edl_tc(clip.sourceOutSec, fps)
        rec_in = _format_edl_tc(clip.startSec, fps)
        rec_out = _format_edl_tc(clip.startSec + clip.durationSec, fps)
        asset = asset_map.get(clip.assetId)
        lines.append(f"{idx:03d}  {reel:<8} {tr_code:<5} C        {src_in} {src_out} {rec_in} {rec_out}")
        lines.append(f"* FROM CLIP NAME: {asset.name if asset else clip.name}")
        lines.append("")

    return "\n".join(lines)


# --- 4. Adobe Premiere Pro (.prproj — gzipped XML <PremiereData>) ---

def _prproj_target(el: ET.Element, nodes_by_id: dict[str, ET.Element]) -> ET.Element:
    """Sigue ObjectRef/ObjectURef; si el nodo no es una referencia, devuelve el propio nodo."""
    ref = el.attrib.get("ObjectRef") or el.attrib.get("ObjectURef")
    return nodes_by_id.get(ref, el) if ref else el


def _prproj_sequence_tracks(
    seq: ET.Element, nodes_by_id: dict[str, ET.Element]
) -> dict[str, list[list[ET.Element]]]:
    """
    Clips de una secuencia agrupados por pista, en el orden original:
    Sequence -> Video/AudioTrackGroup -> Video/AudioClipTrack -> Video/AudioClipTrackItem.
    Las pistas vacías se conservan; la pista máster y las transiciones se ignoran.
    """
    result: dict[str, list[list[ET.Element]]] = {"video": [], "audio": []}
    for ref in seq.iter():
        group = _prproj_target(ref, nodes_by_id)
        for kind, prefix in (("video", "Video"), ("audio", "Audio")):
            if group.tag != f"{prefix}TrackGroup":
                continue
            track_refs = group.findall(".//Tracks/Track")
            track_refs.sort(key=lambda t: int(t.attrib.get("Index") or 0))
            for track_ref in track_refs:
                track = _prproj_target(track_ref, nodes_by_id)
                if track.tag != f"{prefix}ClipTrack":
                    continue
                items = [_prproj_target(i, nodes_by_id) for i in track.findall(".//ClipItems//TrackItem")]
                result[kind].append([i for i in items if i.tag == f"{prefix}ClipTrackItem"])
    return result


def import_prproj(raw_bytes: bytes, fallback_name: str = "Proyecto Premiere Pro") -> TlalneProject:
    """
    Parser inspirado en proyectos open source (py-premiere / prproj-rs):
    Un archivo .prproj de Adobe Premiere Pro es un XML comprimido con gzip
    con raíz <PremiereData>, donde tiempos internos usan ticks (254016000000 / s).
    """
    if raw_bytes[:2] == b"\x1f\x8b":
        xml_text = gzip.decompress(raw_bytes).decode("utf-8", errors="ignore")
    else:
        xml_text = raw_bytes.decode("utf-8", errors="ignore")

    root = ET.fromstring(xml_text)

    # Mapear nodos por ObjectID / ObjectUID para resolver referencias
    nodes_by_id: dict[str, ET.Element] = {}
    for el in root:
        oid = el.attrib.get("ObjectID") or el.attrib.get("ObjectUID")
        if oid:
            nodes_by_id[oid] = el

    # Extraer medios (<Media> con <FilePath>)
    assets_by_path: dict[str, MediaAsset] = {}
    media_id_to_asset: dict[str, MediaAsset] = {}
    for el in root.findall(".//Media"):
        fpath = el.findtext("FilePath") or el.findtext("ActualMediaFilePath")
        if not fpath:
            continue
        title = el.findtext("Title") or Path(fpath).name
        ext = Path(fpath).suffix.lower()
        is_img = ext in {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
        is_aud = ext in {".wav", ".mp3", ".aac", ".m4a", ".flac"}
        kind = "image" if is_img else "audio" if is_aud else "video"
        if fpath not in assets_by_path:
            assets_by_path[fpath] = MediaAsset(
                id=f"prp_{uuid.uuid4().hex[:8]}",
                name=title,
                kind=kind,  # type: ignore[arg-type]
                sourcePath=fpath,
                durationSec=5.0,
                width=None if is_aud else 1920,
                height=None if is_aud else 1080,
                fps=None if is_aud else 30.0,
                hasVideo=not is_aud,
                hasAudio=not is_img,
            )
        oid = el.attrib.get("ObjectID") or el.attrib.get("ObjectUID")
        if oid:
            media_id_to_asset[oid] = assets_by_path[fpath]

    # Un proyecto puede tener varias secuencias: se importa solo la que tiene más clips
    seq_el = root.find(".//Sequence")
    seq_tracks: dict[str, list[list[ET.Element]]] = {"video": [], "audio": []}
    best_count = 0
    for candidate in root.findall("./Sequence"):
        candidate_tracks = _prproj_sequence_tracks(candidate, nodes_by_id)
        count = sum(len(items) for group in candidate_tracks.values() for items in group)
        if count > best_count:
            seq_el, seq_tracks, best_count = candidate, candidate_tracks, count
    if best_count == 0:
        # Sin información de pistas legible: todos los clips a V1/A1, con V2/A2 vacías
        seq_tracks = {
            "video": [root.findall(".//VideoClipTrackItem"), []],
            "audio": [root.findall(".//AudioClipTrackItem"), []],
        }
    seq_name = (seq_el.findtext("Name") if seq_el is not None else None) or fallback_name

    # Extraer clips de cada pista (<VideoClipTrackItem> y <AudioClipTrackItem>)
    clips: list[TimelineClip] = []
    for track_id, kind, items in (
        (f"{kind[0]}{idx}", kind, items)
        for kind, group in seq_tracks.items()
        for idx, items in enumerate(group, start=1)
    ):
        for item in items:
            ti_node = item.find(".//TrackItem")
            ti = ti_node if ti_node is not None else item
            start_ticks = float(ti.findtext("Start") or 0.0)
            end_ticks = float(ti.findtext("End") or 0.0)
            start_sec = round(start_ticks / PREMIERE_TICKS_PER_SECOND, 3)
            end_sec = round(end_ticks / PREMIERE_TICKS_PER_SECOND, 3)
            dur_sec = round(end_sec - start_sec, 3) if end_sec > start_sec else 2.0

            # Resolver cadena real de Premiere Pro 2027: TrackItem -> SubClip(ObjectRef) -> Clip(ObjectRef) -> Source -> Media(ObjectURef)
            subclip_node = item.find(".//SubClip")
            subclip_resolved = subclip_node
            if subclip_node is not None and "ObjectRef" in subclip_node.attrib:
                subclip_resolved = nodes_by_id.get(subclip_node.attrib["ObjectRef"], subclip_node)

            clip_node = None
            if subclip_resolved is not None:
                cref = subclip_resolved.find(".//Clip")
                if cref is not None and "ObjectRef" in cref.attrib:
                    clip_node = nodes_by_id.get(cref.attrib["ObjectRef"])

            media_uid = None
            if clip_node is not None:
                sref = clip_node.find(".//Source")
                if sref is not None and "ObjectRef" in sref.attrib:
                    src_node = nodes_by_id.get(sref.attrib["ObjectRef"])
                    if src_node is not None:
                        mref = src_node.find(".//Media")
                        if mref is not None:
                            media_uid = mref.attrib.get("ObjectURef") or mref.attrib.get("ObjectRef")

            clip_name = (
                (subclip_resolved.findtext("Name") if subclip_resolved is not None else None)
                or item.findtext("Name")
                or "Premiere Clip"
            )

            # Asociar por ObjectURef exacto primero, luego por nombre
            matched_asset = media_id_to_asset.get(media_uid) if media_uid else None
            if matched_asset is None:
                matched_asset = next(
                    (a for a in assets_by_path.values() if a.name == clip_name or Path(a.name).stem == Path(clip_name).stem),
                    next(iter(assets_by_path.values()), None),
                )
            if matched_asset is None:
                matched_asset = MediaAsset(
                    id=f"prp_{uuid.uuid4().hex[:8]}",
                    name=clip_name,
                    kind=kind,  # type: ignore[arg-type]
                    sourcePath=clip_name,
                    durationSec=dur_sec,
                    hasVideo=kind == "video",
                    hasAudio=kind == "audio",
                )
                assets_by_path[clip_name] = matched_asset

            in_src = clip_node if clip_node is not None else item
            in_ticks = float(in_src.findtext(".//InPoint") or item.findtext(".//InPoint") or 0.0)
            out_ticks = float(in_src.findtext(".//OutPoint") or item.findtext(".//OutPoint") or 0.0)
            src_in = round(in_ticks / PREMIERE_TICKS_PER_SECOND, 3) if in_ticks > 0 else 0.0
            src_out = round(out_ticks / PREMIERE_TICKS_PER_SECOND, 3) if out_ticks > in_ticks else round(src_in + dur_sec, 3)
            # Evitar duraciones sintéticas gigantes de Premiere (>10h) inflando clips normales
            if src_in > 36000:
                src_in = 0.0
                src_out = round(dur_sec, 3)
            matched_asset.durationSec = max(matched_asset.durationSec, src_out)

            clips.append(
                TimelineClip(
                    id=f"clip_{uuid.uuid4().hex[:8]}",
                    assetId=matched_asset.id,
                    trackId=track_id,
                    kind=kind,  # type: ignore[arg-type]
                    name=clip_name,
                    startSec=start_sec,
                    durationSec=dur_sec,
                    sourceInSec=src_in,
                    sourceOutSec=src_out,
                )
            )

    n_video = max(1, len(seq_tracks["video"]))
    n_audio = max(1, len(seq_tracks["audio"]))
    tracks = [
        *(Track(id=f"v{n}", name=f"V{n}", kind="video", order=n) for n in range(n_video, 0, -1)),
        Track(id="s1", name="S1", kind="subtitle", order=1),
        *(Track(id=f"a{n}", name=f"A{n}", kind="audio", order=n) for n in range(1, n_audio + 1)),
    ]

    return TlalneProject(
        schemaVersion="1.3.0",
        id=f"proj_{uuid.uuid4().hex[:8]}",
        name=seq_name,
        settings=ProjectSettings(width=1920, height=1080, fps=30.0, sampleRate=48000),
        assets=list(assets_by_path.values()),
        tracks=tracks,
        clips=clips,
    )
