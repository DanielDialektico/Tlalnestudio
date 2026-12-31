from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field


EasingType = Literal["linear", "hold", "ease-in", "ease-out", "ease-in-out", "cubic-bezier"]
KeyframeableProp = Literal["x", "y", "scale", "rotation", "opacity", "volumeDb"]
VideoTransitionType = Literal[
    "none",
    "cross-dissolve",
    "dip-to-black",
    "wipe-left",
    "wipe-right",
    "slide-left",
    "zoom-in",
    "pixelize",
    "glitch",
]
AudioFadeCurve = Literal["qsin", "exp", "tri"]
BlendMode = Literal["normal", "screen", "multiply", "overlay"]


class Keyframe(BaseModel):
    id: str
    timeSec: float = Field(ge=0.0)
    value: float
    easing: EasingType = "linear"
    bezier: Optional[list[float]] = None


class ClipTransition(BaseModel):
    type: VideoTransitionType = "none"
    durationSec: float = Field(default=0.5, ge=0.05, le=5.0)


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
    fadeInSec: float = Field(default=0.0, ge=0.0, le=10.0)
    fadeOutSec: float = Field(default=0.0, ge=0.0, le=10.0)
    fadeCurve: AudioFadeCurve = "qsin"
    eqLowDb: float = Field(default=0.0, ge=-12.0, le=12.0)
    eqMidDb: float = Field(default=0.0, ge=-12.0, le=12.0)
    eqHighDb: float = Field(default=0.0, ge=-12.0, le=12.0)
    compressor: bool = False
    denoise: bool = False
    denoiseStrength: float = Field(default=12.0, ge=0.0, le=30.0)


class AudioMasterSettings(BaseModel):
    volumeDb: float = Field(default=0.0, ge=-36.0, le=12.0)
    normalizeLufs: bool = False
    targetLufs: float = Field(default=-14.0, ge=-24.0, le=-8.0)


class ClipColor(BaseModel):
    exposure: float = Field(default=0.0, ge=-1.0, le=1.0)
    contrast: float = Field(default=1.0, ge=0.0, le=2.0)
    saturation: float = Field(default=1.0, ge=0.0, le=2.0)
    temperature: float = Field(default=0.0, ge=-1.0, le=1.0)
    tint: float = Field(default=0.0, ge=-1.0, le=1.0)
    highlights: float = Field(default=0.0, ge=-1.0, le=1.0)
    shadows: float = Field(default=0.0, ge=-1.0, le=1.0)
    lutId: Optional[str] = None
    lutIntensity: float = Field(default=1.0, ge=0.0, le=1.0)


class ChromaKeyEffect(BaseModel):
    enabled: bool = False
    color: str = "#00FF00"
    similarity: float = Field(default=0.18, ge=0.01, le=0.6)
    blend: float = Field(default=0.08, ge=0.0, le=0.5)


class PixelArtEffect(BaseModel):
    enabled: bool = False
    targetWidth: int = Field(default=360, ge=180, le=720)
    colorLevels: int = Field(default=12, ge=4, le=32)


class CropEffect(BaseModel):
    top: float = Field(default=0.0, ge=0.0, le=45.0)
    right: float = Field(default=0.0, ge=0.0, le=45.0)
    bottom: float = Field(default=0.0, ge=0.0, le=45.0)
    left: float = Field(default=0.0, ge=0.0, le=45.0)


class ClipEffects(BaseModel):
    blurPx: float = Field(default=0.0, ge=0.0, le=30.0)
    sharpen: float = Field(default=0.0, ge=0.0, le=2.0)
    vignette: float = Field(default=0.0, ge=0.0, le=1.0)
    chromaticAberration: float = Field(default=0.0, ge=0.0, le=20.0)
    glow: float = Field(default=0.0, ge=0.0, le=1.0)
    chromaKey: ChromaKeyEffect = Field(default_factory=ChromaKeyEffect)
    pixelArt: PixelArtEffect = Field(default_factory=PixelArtEffect)
    crop: CropEffect = Field(default_factory=CropEffect)
    blendMode: BlendMode = "normal"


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
    reversed: bool = False
    freezeFrameSec: Optional[float] = None
    transform: ClipTransform = Field(default_factory=ClipTransform)
    audio: ClipAudio = Field(default_factory=ClipAudio)
    color: ClipColor = Field(default_factory=ClipColor)
    effects: ClipEffects = Field(default_factory=ClipEffects)
    matting: ClipMatting = Field(default_factory=ClipMatting)
    transitionIn: ClipTransition = Field(default_factory=ClipTransition)
    transitionOut: ClipTransition = Field(default_factory=ClipTransition)
    keyframes: dict[str, list[Keyframe]] = Field(default_factory=dict)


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


GraphicOverlayKind = Literal["lower-third", "title-card", "rpg-dialog", "chapter-badge", "outro-dialektico"]
GraphicCharacter = Literal["none", "mmerf", "dialektico", "aelacor", "kagnadi"]


class GraphicOverlay(BaseModel):
    id: str
    kind: GraphicOverlayKind = "lower-third"
    title: str = "Título"
    subtitle: str = ""
    character: GraphicCharacter = "none"
    accentColor: str = "#730303"
    startSec: float = Field(default=0.0, ge=0.0)
    durationSec: float = Field(default=3.0, gt=0.0)
    x: float = 0.0
    y: float = 0.0
    scale: float = Field(default=1.0, gt=0.1, le=3.0)


class TlalneProject(BaseModel):
    schemaVersion: str = "1.3.0"
    id: str
    name: str
    settings: ProjectSettings = Field(default_factory=ProjectSettings)
    assets: list[MediaAsset] = Field(default_factory=list)
    tracks: list[Track] = Field(default_factory=list)
    clips: list[TimelineClip] = Field(default_factory=list)
    subtitleCues: list[SubtitleCue] = Field(default_factory=list)
    subtitleStyle: SubtitleStyle = Field(default_factory=SubtitleStyle)
    audioMaster: AudioMasterSettings = Field(default_factory=AudioMasterSettings)
    overlays: list[GraphicOverlay] = Field(default_factory=list)


class InteropExportRequest(BaseModel):
    project: TlalneProject
    format: Literal["otio", "xml", "edl"] = "otio"


class InteropImportRequest(BaseModel):
    format: Literal["otio", "xml"] = "otio"
    content: str
    projectName: Optional[str] = None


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
