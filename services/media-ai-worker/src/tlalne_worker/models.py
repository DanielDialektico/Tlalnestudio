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
BlendMode = Literal[
    "normal", "darken", "multiply", "color-burn", "lighten", "screen", "color-dodge", "plus-lighter",
    "overlay", "soft-light", "hard-light", "difference", "exclusion",
]


class Keyframe(BaseModel):
    id: str
    # Negativo: quedó antes del inicio al recortar el clip, pero su curva sigue contando.
    timeSec: float
    value: float
    easing: EasingType = "linear"
    bezier: Optional[list[float]] = None


class ClipTransition(BaseModel):
    """Las ocho primeras se calculan por clip; las demás son sombreadores de `shaders/transitions.glsl`."""

    type: VideoTransitionType | str = "none"
    durationSec: float = Field(default=25 / 30, gt=0, le=5.0)
    params: dict[str, bool | float | str] = Field(default_factory=dict)
    # Clip que sale, si la transición cruza un corte.
    fromClipId: Optional[str] = None


class ClipTransform(BaseModel):
    x: float = 0.0
    y: float = 0.0
    scale: float = 1.0
    scaleY: Optional[float] = None  # sin valor, el alto sigue a `scale`
    rotation: float = 0.0
    opacity: float = Field(default=1.0, ge=0.0, le=1.0)
    # Punto fijo de escala y giro: px del proyecto a escala 1, desde el centro de la imagen.
    anchorX: float = 0.0
    anchorY: float = 0.0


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
    whites: float = Field(default=0.0, ge=-1.0, le=1.0)
    blacks: float = Field(default=0.0, ge=-1.0, le=1.0)
    vibrance: float = Field(default=0.0, ge=-1.0, le=1.0)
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
    top: float = Field(default=0.0, ge=0.0, le=100.0)
    right: float = Field(default=0.0, ge=0.0, le=100.0)
    bottom: float = Field(default=0.0, ge=0.0, le=100.0)
    left: float = Field(default=0.0, ge=0.0, le=100.0)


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
    sequenceId: Optional[str] = None  # el medio es una secuencia del proyecto


class Track(BaseModel):
    id: str
    name: str
    kind: Literal["video", "graphic", "audio", "subtitle"]
    order: int
    muted: bool = False
    solo: bool = False
    locked: bool = False
    visible: bool = True
    volumeDb: float = Field(default=0.0, ge=-60.0, le=12.0)
    pan: float = Field(default=0.0, ge=-1.0, le=1.0)


class EffectEntry(BaseModel):
    """Un efecto de la pila del clip. Los tipos y sus parámetros están en `effect_ops.EFFECT_DEFAULTS`."""

    id: str
    type: str
    enabled: bool = True
    params: dict[str, bool | float | str] = Field(default_factory=dict)
    keyframes: dict[str, list[Keyframe]] = Field(default_factory=dict)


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
    # Capa de ajuste: sus efectos se aplican a todo lo que tiene debajo.
    adjustment: bool = False
    transitionIn: ClipTransition = Field(default_factory=ClipTransition)
    transitionOut: ClipTransition = Field(default_factory=ClipTransition)
    # Fotograma del borde congelado, donde a una transición le falta material.
    holdStartSec: float = Field(default=0.0, ge=0.0)
    holdEndSec: float = Field(default=0.0, ge=0.0)
    keyframes: dict[str, list[Keyframe]] = Field(default_factory=dict)
    # Sin pila, los efectos se deducen de `color` y `effects`.
    effectStack: Optional[list[EffectEntry]] = None
    # Solo para exportar por partes (gl_streams.py): un trozo del clip recuerda en qué instante del original empieza,
    # cuánto dura el original, entre qué instantes se ve y desde dónde conviene leer el archivo.
    localOffsetSec: float = 0.0
    fullDurationSec: Optional[float] = None
    visibleFromSec: Optional[float] = None
    visibleToSec: Optional[float] = None
    seekSec: float = 0.0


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


GraphicOverlayKind = Literal["lower-third", "title-card", "rpg-dialog", "chapter-badge", "outro-dialektico", "text", "shape"]
GraphicCharacter = Literal["none", "mmerf", "dialektico", "aelacor", "kagnadi"]


class TextStyle(BaseModel):
    font: str = "Rubik"
    size: float = Field(default=100.0, gt=0.0, le=2000.0)
    bold: bool = True
    italic: bool = False
    color: str = "#FFFFFF"
    align: Literal["left", "center", "right"] = "center"
    lineHeight: float = Field(default=1.2, gt=0.0, le=10.0)
    strokeColor: str = "#000000"
    strokeWidth: float = Field(default=0.0, ge=0.0, le=200.0)
    shadowColor: str = "#000000"
    shadowOpacity: float = Field(default=0.0, ge=0.0, le=1.0)
    shadowDistance: float = 6.0
    shadowAngle: float = 135.0
    backgroundColor: str = "#000000"
    backgroundOpacity: float = Field(default=0.0, ge=0.0, le=1.0)


class ShapeStyle(BaseModel):
    """Medidas en píxeles del proyecto."""

    type: Literal["rect", "ellipse", "polygon"] = "rect"
    width: float = Field(default=400.0, gt=0.0, le=20000.0)
    height: float = Field(default=240.0, gt=0.0, le=20000.0)
    rotation: float = 0.0
    radius: float = 0.0
    sides: float = 6
    fill: str = "#3FE0D0"
    fillOpacity: float = Field(default=1.0, ge=0.0, le=1.0)
    strokeColor: str = "#FFFFFF"
    strokeWidth: float = Field(default=0.0, ge=0.0, le=500.0)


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
    trackId: Optional[str] = None
    textStyle: Optional[TextStyle] = None
    shape: Optional[ShapeStyle] = None


class SequenceData(BaseModel):
    """Una secuencia que no está abierta; se anida como el medio con su `sequenceId`."""

    id: str
    tracks: list[Track] = Field(default_factory=list)
    clips: list[TimelineClip] = Field(default_factory=list)
    subtitleCues: list[SubtitleCue] = Field(default_factory=list)
    overlays: list[GraphicOverlay] = Field(default_factory=list)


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
    sequences: list[SequenceData] = Field(default_factory=list)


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
    format: Literal["mp4", "mov", "gif", "wav", "mp3"] = "mp4"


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


class AudioEffectsRequest(BaseModel):
    """Tramo de un archivo que se procesa con los efectos de audio de un clip."""

    assetId: str
    sourcePath: str = ""
    startSec: float = Field(ge=0.0)
    endSec: float
    effects: list[EffectEntry]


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


class ObjectRegion(BaseModel):
    """Recuadro en fracciones de la imagen; `add=False` quita lo que encierra."""

    x: float
    y: float
    w: float
    h: float
    add: bool = True


class ObjectMaskRequest(BaseModel):
    assetId: str
    regions: list[ObjectRegion] = Field(min_length=1, max_length=32)
    timeSec: float = Field(default=0.0, ge=0.0)
    sourceInSec: float = Field(default=0.0, ge=0.0)
    sourceOutSec: Optional[float] = Field(default=None, gt=0.0)
    invert: bool = False
    featherPx: int = Field(default=0, ge=0, le=20)
    choke: float = Field(default=0.0, ge=-1.0, le=1.0)


class MattingPreviewFrameRequest(BaseModel):
    assetId: str
    timeSec: float = Field(default=0.0, ge=0.0)
    mode: Literal["fast_rvm", "quality_birefnet"] = "fast_rvm"
    featherPx: int = Field(default=2, ge=0, le=20)
    choke: float = Field(default=0.0, ge=-1.0, le=1.0)
