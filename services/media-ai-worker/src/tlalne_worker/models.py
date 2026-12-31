from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field


class ClipTransform(BaseModel):
    x: float = 0.0
    y: float = 0.0
    scale: float = 1.0
    rotation: float = 0.0
    opacity: float = Field(default=1.0, ge=0.0, le=1.0)


class ClipAudio(BaseModel):
    volumeDb: float = Field(default=0.0, ge=-60.0, le=12.0)
    pan: float = Field(default=0.0, ge=-1.0, le=1.0)
    muted: bool = False


class ClipColor(BaseModel):
    exposure: float = Field(default=0.0, ge=-1.0, le=1.0)
    contrast: float = Field(default=1.0, ge=0.0, le=2.0)
    saturation: float = Field(default=1.0, ge=0.0, le=2.0)


class ClipMatting(BaseModel):
    enabled: bool = False
    mode: Literal["fast_rvm", "quality_birefnet"] = "fast_rvm"
    featherPx: int = Field(default=2, ge=0, le=20)
    choke: float = Field(default=0.0, ge=-1.0, le=1.0)
    backgroundMode: Literal["transparent", "blur", "color"] = "transparent"
    blurStrength: int = Field(default=18, ge=1, le=50)
    backgroundColor: str = "#0F0912"
    matteId: Optional[str] = None
    alphaUrl: Optional[str] = None
    previewUrl: Optional[str] = None


class SubtitleWord(BaseModel):
    word: str
    startSec: float
    endSec: float
    probability: float = 1.0


class SubtitleStyle(BaseModel):
    preset: Literal["dialektico-classic", "dialektico-karaoke", "dialektico-pixel"] = "dialektico-classic"
    fontSize: int = Field(default=44, ge=16, le=96)
    position: Literal["bottom", "center", "top"] = "bottom"
    highlightColor: Literal["#3FE0D0", "#E8B04B", "#FF66CC", "#5CCB5F"] = "#3FE0D0"


class MediaAsset(BaseModel):
    id: str
    name: str
    kind: Literal["video", "audio", "image"]
    sourcePath: str
    durationSec: float = 0.0
    width: Optional[int] = None
    height: Optional[int] = None
    fps: Optional[float] = None
    hasVideo: bool = False
    hasAudio: bool = False
    codecVideo: Optional[str] = None
    codecAudio: Optional[str] = None
    thumbnailUrl: Optional[str] = None
    waveformUrl: Optional[str] = None
    streamUrl: Optional[str] = None


class Track(BaseModel):
    id: str
    name: str
    kind: Literal["video", "audio", "subtitle"]
    order: int
    muted: bool = False
    solo: bool = False
    locked: bool = False
    visible: bool = True


class TimelineClip(BaseModel):
    id: str
    assetId: str
    trackId: str
    kind: Literal["video", "audio", "image"]
    name: str
    startSec: float = Field(ge=0.0)
    durationSec: float = Field(gt=0.0)
    sourceInSec: float = Field(default=0.0, ge=0.0)
    sourceOutSec: float = Field(gt=0.0)
    linkedClipId: Optional[str] = None
    speed: float = Field(default=1.0, gt=0.1, le=8.0)
    transform: ClipTransform = Field(default_factory=ClipTransform)
    audio: ClipAudio = Field(default_factory=ClipAudio)
    color: ClipColor = Field(default_factory=ClipColor)
    matting: ClipMatting = Field(default_factory=ClipMatting)


class SubtitleCue(BaseModel):
    id: str
    trackId: str
    startSec: float
    endSec: float
    text: str
    words: list[SubtitleWord] = Field(default_factory=list)


class ProjectSettings(BaseModel):
    width: int = 1920
    height: int = 1080
    fps: float = 30.0
    sampleRate: int = 48000


class TlalneProject(BaseModel):
    schemaVersion: str = "1.1.0"
    id: str
    name: str
    settings: ProjectSettings = Field(default_factory=ProjectSettings)
    assets: list[MediaAsset] = Field(default_factory=list)
    tracks: list[Track] = Field(default_factory=list)
    clips: list[TimelineClip] = Field(default_factory=list)
    subtitleCues: list[SubtitleCue] = Field(default_factory=list)
    subtitleStyle: SubtitleStyle = Field(default_factory=SubtitleStyle)


class ImportPathRequest(BaseModel):
    path: str


class ExportRequest(BaseModel):
    project: TlalneProject
    outputName: Optional[str] = None
    codec: Literal["auto", "h264_nvenc", "hevc_nvenc", "libx264"] = "auto"
    width: Optional[int] = None
    height: Optional[int] = None
    fps: Optional[float] = None
    crf: int = Field(default=20, ge=10, le=35)
    burnSubtitles: bool = True


class SubtitleRequest(BaseModel):
    assetId: str
    trackId: str = "s1"
    language: str = "es"
    modelSize: Literal["tiny", "base", "small", "medium", "large-v3-turbo"] = "large-v3-turbo"
    wordTimestamps: bool = True
    vadFilter: bool = True
    maxWordsPerCue: int = Field(default=6, ge=1, le=20)
    sourceInSec: Optional[float] = Field(default=None, ge=0.0)
    sourceOutSec: Optional[float] = Field(default=None, gt=0.0)
    timelineOffsetSec: float = Field(default=0.0, ge=0.0)


class SilenceDetectRequest(BaseModel):
    assetId: str
    noiseDb: float = Field(default=-35.0, ge=-80.0, le=-5.0)
    minDurationSec: float = Field(default=0.45, ge=0.1, le=10.0)


class SubtitleExportRequest(BaseModel):
    format: Literal["srt", "ass"] = "srt"
    cues: list[SubtitleCue] = Field(default_factory=list)
    style: SubtitleStyle = Field(default_factory=SubtitleStyle)
    width: int = 1920
    height: int = 1080


class MattingRequest(BaseModel):
    assetId: str
    mode: Literal["fast_rvm", "quality_birefnet"] = "fast_rvm"
    featherPx: int = Field(default=2, ge=0, le=20)
    choke: float = Field(default=0.0, ge=-1.0, le=1.0)
    backgroundMode: Literal["transparent", "blur", "color"] = "transparent"
    blurStrength: int = Field(default=18, ge=1, le=50)
    backgroundColor: str = "#0F0912"
    sourceInSec: Optional[float] = Field(default=None, ge=0.0)
    sourceOutSec: Optional[float] = Field(default=None, gt=0.0)


class MattingPreviewFrameRequest(BaseModel):
    assetId: str
    timeSec: float = Field(default=0.0, ge=0.0)
    mode: Literal["fast_rvm", "quality_birefnet"] = "fast_rvm"
    featherPx: int = Field(default=2, ge=0, le=20)
    choke: float = Field(default=0.0, ge=-1.0, le=1.0)
