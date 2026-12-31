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


class SubtitleCue(BaseModel):
    id: str
    trackId: str
    startSec: float
    endSec: float
    text: str


class ProjectSettings(BaseModel):
    width: int = 1920
    height: int = 1080
    fps: float = 30.0
    sampleRate: int = 48000


class TlalneProject(BaseModel):
    schemaVersion: str = "1.0.0"
    id: str
    name: str
    settings: ProjectSettings = Field(default_factory=ProjectSettings)
    assets: list[MediaAsset] = Field(default_factory=list)
    tracks: list[Track] = Field(default_factory=list)
    clips: list[TimelineClip] = Field(default_factory=list)
    subtitleCues: list[SubtitleCue] = Field(default_factory=list)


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


class SubtitleRequest(BaseModel):
    assetId: str
    language: str = "es"
    modelSize: str = "large-v3-turbo"
    wordTimestamps: bool = True


class MattingRequest(BaseModel):
    assetId: str
    mode: Literal["fast_rvm", "quality_birefnet"] = "fast_rvm"
    featherPx: int = Field(default=2, ge=0, le=20)
    choke: float = Field(default=0.0, ge=-1.0, le=1.0)
