import type { ClipKind, MediaAsset, TimelineClip, TlalneProject, Track } from '../types/project';

/**
 * Operaciones puras de edición sobre los clips de la cronología.
 * Ninguna modifica el proyecto que recibe: devuelven la lista nueva de clips,
 * o `null` si no hay nada que cambiar. Así un arrastre puede recalcularse en cada
 * movimiento desde el estado inicial, sin destruir los clips por los que solo pasa.
 */

export const MIN_CLIP_SEC = 0.1;
const EPS = 0.002;

export type TrimEdge = 'start' | 'end';
export type MakeId = (prefix: string) => string;

const round = (v: number): number => Math.round(v * 1000) / 1000;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const clipEnd = (c: TimelineClip): number => round(c.startSec + c.durationSec);

const findClip = (clips: TimelineClip[], id: string | null) => (id ? clips.find((c) => c.id === id) : undefined);
const lockedTrackIds = (tracks: Track[]) => new Set(tracks.filter((t) => t.locked).map((t) => t.id));

/** Imágenes y cuadros congelados no tienen un límite de material en origen. */
const isUnbounded = (c: TimelineClip) => c.kind === 'image' || (c.freezeFrameSec ?? null) !== null;

export function isClipLocked(project: TlalneProject, clip: TimelineClip): boolean {
  return project.tracks.some((t) => t.id === clip.trackId && t.locked);
}

/** Segundos de cronología que cada borde puede crecer antes de agotar el material. */
export function mediaRoom(clip: TimelineClip, assets: MediaAsset[]): { head: number; tail: number } {
  if (isUnbounded(clip)) return { head: Infinity, tail: Infinity };
  const total = assets.find((a) => a.id === clip.assetId)?.durationSec;
  const before = Math.max(0, clip.sourceInSec) / clip.speed;
  const after = total ? Math.max(0, total - clip.sourceOutSec) / clip.speed : Infinity;
  return clip.reversed ? { head: after, tail: before } : { head: before, tail: after };
}

/**
 * Los keyframes se miden desde el inicio del clip: si ese inicio cambia, se recorren para que cada
 * uno siga sobre la misma imagen. Los que quedan antes del inicio se conservan, con tiempo negativo.
 */
function shiftKeyframes<T extends TimelineClip['keyframes']>(keyframes: T, deltaSec: number): T {
  if (Math.abs(deltaSec) < 0.0005 || !keyframes) return keyframes;
  return Object.fromEntries(
    Object.entries(keyframes).map(([prop, list]) => [prop, list?.map((k) => ({ ...k, timeSec: round(k.timeSec + deltaSec) }))])
  ) as T;
}

/** Mueve los bordes de un clip y ajusta su material de origen (también en reversa). */
export function adjustEdges(clip: TimelineClip, startDelta: number, endDelta: number): TimelineClip {
  const durationSec = round(clip.durationSec - startDelta + endDelta);
  const next = { ...clip, startSec: round(clip.startSec + startDelta), durationSec, keyframes: shiftKeyframes(clip.keyframes, -startDelta) };
  if (clip.effectStack) next.effectStack = clip.effectStack.map((e) => (e.keyframes ? { ...e, keyframes: shiftKeyframes(e.keyframes, -startDelta) } : e));
  if (isUnbounded(clip)) return { ...next, sourceOutSec: round(clip.sourceInSec + durationSec * clip.speed) };
  const inDelta = (clip.reversed ? -endDelta : startDelta) * clip.speed;
  const outDelta = (clip.reversed ? -startDelta : endDelta) * clip.speed;
  return {
    ...next,
    sourceInSec: round(Math.max(0, clip.sourceInSec + inDelta)),
    sourceOutSec: round(clip.sourceOutSec + outDelta),
  };
}

/** Alarga un clip congelando el fotograma de sus bordes. */
export function holdEdges(clip: TimelineClip, headSec: number, tailSec: number): TimelineClip {
  if (Math.abs(headSec) < 0.0005 && Math.abs(tailSec) < 0.0005) return clip;
  return {
    ...clip,
    startSec: round(clip.startSec - headSec),
    durationSec: round(clip.durationSec + headSec + tailSec),
    keyframes: shiftKeyframes(clip.keyframes, headSec),
    effectStack: clip.effectStack?.map((e) => (e.keyframes ? { ...e, keyframes: shiftKeyframes(e.keyframes, headSec) } : e)),
    holdStartSec: round((clip.holdStartSec ?? 0) + headSec),
    holdEndSec: round((clip.holdEndSec ?? 0) + tailSec),
  };
}

/** Un corte nuevo no hereda la transición ni el fundido que el clip tenía en su extremo original. */
export function withoutInnerFades(clip: TimelineClip, atStart: boolean, atEnd: boolean): TimelineClip {
  if (!atStart && !atEnd) return clip;
  return {
    ...clip,
    transitionIn: atStart ? { ...clip.transitionIn, type: 'none' } : clip.transitionIn,
    transitionOut: atEnd ? { ...clip.transitionOut, type: 'none' } : clip.transitionOut,
    cutOut: atEnd ? undefined : clip.cutOut,
    audio: { ...clip.audio, ...(atStart && { fadeInSec: 0 }), ...(atEnd && { fadeOutSec: 0 }) },
  };
}

/** Agrega la pareja audio/video de cada clip. */
export function withLinked(clips: TimelineClip[], ids: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const clip = findClip(clips, id);
    if (!clip) continue;
    out.add(id);
    if (findClip(clips, clip.linkedClipId)) out.add(clip.linkedClipId!);
  }
  return [...out];
}

/** Clips (con su pareja) que se pueden editar porque su pista no está bloqueada. */
export function editableIds(project: TlalneProject, ids: Iterable<string>): string[] {
  const locked = lockedTrackIds(project.tracks);
  const isFree = (id: string) => {
    const clip = findClip(project.clips, id);
    return clip !== undefined && !locked.has(clip.trackId);
  };
  return withLinked(project.clips, [...ids].filter(isFree)).filter(isFree);
}

/** Selección vigente: descarta lo que ya no existe y siempre incluye el clip principal. */
export function currentSelection(project: TlalneProject, primaryId: string | null, ids: string[]): string[] {
  if (!findClip(project.clips, primaryId)) return [];
  if (!ids.includes(primaryId!)) return withLinked(project.clips, [primaryId!]);
  const existing = new Set(project.clips.map((c) => c.id));
  return ids.filter((id) => existing.has(id));
}

function dropBrokenLinks(clips: TimelineClip[]): TimelineClip[] {
  const byId = new Map(clips.map((c) => [c.id, c]));
  return clips.map((c) =>
    c.linkedClipId && byId.get(c.linkedClipId)?.linkedClipId !== c.id ? { ...c, linkedClipId: null } : c
  );
}

/** Coloca clips en su pista sobrescribiendo lo que cubren, como al soltar un clip en Premiere. */
export function placeClips(existing: TimelineClip[], placed: TimelineClip[], makeId: MakeId): TimelineClip[] {
  // El trozo derecho de un clip partido debe vincularse con el trozo derecho de su pareja.
  const rightIds = new Map<string, string>();
  const rightIdFor = (id: string, at: number) => {
    const key = `${id}|${at}`;
    if (!rightIds.has(key)) rightIds.set(key, makeId('clip'));
    return rightIds.get(key)!;
  };

  let result = existing;
  for (const clip of placed) {
    const from = clip.startSec;
    const to = clipEnd(clip);
    const next: TimelineClip[] = [];
    for (const other of result) {
      const otherEnd = clipEnd(other);
      if (other.trackId !== clip.trackId || other.startSec >= to - EPS || otherEnd <= from + EPS) {
        next.push(other);
        continue;
      }
      if (from - other.startSec >= MIN_CLIP_SEC - EPS) next.push(withoutInnerFades(adjustEdges(other, 0, from - otherEnd), false, true));
      if (otherEnd - to >= MIN_CLIP_SEC - EPS) {
        const right = withoutInnerFades(adjustEdges(other, to - other.startSec, 0), true, false);
        const isSplit = from - other.startSec >= MIN_CLIP_SEC - EPS;
        next.push(
          isSplit
            ? {
                ...right,
                id: rightIdFor(other.id, to),
                linkedClipId: other.linkedClipId ? rightIdFor(other.linkedClipId, to) : null,
              }
            : right
        );
      }
    }
    next.push(clip);
    result = next;
  }
  return dropBrokenLinks(result);
}

/** Copia clips con ids nuevos y conserva los vínculos que quedan dentro del grupo. */
export function copyClips(clips: TimelineClip[], offsetSec: number, makeId: MakeId): TimelineClip[] {
  const ids = new Map(clips.map((c) => [c.id, makeId('clip')]));
  return clips.map((c) => ({
    ...structuredClone(c),
    id: ids.get(c.id)!,
    startSec: round(c.startSec + offsetSec),
    linkedClipId: (c.linkedClipId && ids.get(c.linkedClipId)) || null,
    cutOut: c.cutOut && ids.has(c.cutOut.nextId) ? { ...c.cutOut, nextId: ids.get(c.cutOut.nextId)! } : undefined,
  }));
}

/** Mueve un grupo. `trackOffset` cambia de pista solo los clips del mismo tipo que el arrastrado. */
export function moveClips(
  project: TlalneProject,
  ids: string[],
  deltaSec: number,
  trackOffset: number,
  grabbedKind: ClipKind,
  makeId: MakeId
): TimelineClip[] | null {
  const movingIds = new Set(editableIds(project, ids));
  const moving = project.clips.filter((c) => movingIds.has(c.id));
  if (moving.length === 0) return null;
  const delta = round(Math.max(deltaSec, -Math.min(...moving.map((c) => c.startSec))));

  const isAudio = grabbedKind === 'audio';
  const lanes = project.tracks.filter((t) => t.kind === (isAudio ? 'audio' : 'video'));
  const laneOf = (c: TimelineClip) => lanes.findIndex((t) => t.id === c.trackId);
  const switching = moving.filter((c) => (c.kind === 'audio') === isAudio && laneOf(c) >= 0);
  let offset = 0;
  if (switching.length > 0 && trackOffset !== 0) {
    const rows = switching.map(laneOf);
    offset = clamp(trackOffset, -Math.min(...rows), lanes.length - 1 - Math.max(...rows));
    if (rows.some((r) => lanes[r + offset].locked)) offset = 0;
  }
  if (Math.abs(delta) < 0.001 && offset === 0) return null;

  const moved = moving.map((c) => ({
    ...c,
    startSec: round(c.startSec + delta),
    trackId: offset !== 0 && switching.includes(c) ? lanes[laneOf(c) + offset].id : c.trackId,
  }));
  return placeClips(project.clips.filter((c) => !movingIds.has(c.id)), moved, makeId);
}

/** Espacio libre a cada lado de un clip en su pista. */
function gapAround(clips: TimelineClip[], clip: TimelineClip): { before: number; after: number } {
  let before = clip.startSec;
  let after = Infinity;
  for (const other of clips) {
    if (other.id === clip.id || other.trackId !== clip.trackId) continue;
    if (other.startSec >= clipEnd(clip) - EPS) after = Math.min(after, Math.max(0, other.startSec - clipEnd(clip)));
    else if (other.startSec <= clip.startSec) before = Math.min(before, Math.max(0, clip.startSec - clipEnd(other)));
  }
  return { before, after };
}

/** Recorte normal: se detiene en el clip vecino y en el límite del material. */
export function trimClips(project: TlalneProject, clipId: string, edge: TrimEdge, deltaSec: number): TimelineClip[] | null {
  const target = findClip(project.clips, clipId);
  if (!target || isClipLocked(project, target)) return null;
  const ids = new Set(editableIds(project, [clipId]));
  let lo = -Infinity;
  let hi = Infinity;
  for (const c of project.clips.filter((x) => ids.has(x.id))) {
    const room = mediaRoom(c, project.assets);
    const gap = gapAround(project.clips, c);
    const shrink = Math.max(0, c.durationSec - MIN_CLIP_SEC);
    if (edge === 'start') {
      lo = Math.max(lo, -Math.min(room.head, gap.before));
      hi = Math.min(hi, shrink);
    } else {
      lo = Math.max(lo, -shrink);
      hi = Math.min(hi, room.tail, gap.after);
    }
  }
  const delta = round(clamp(deltaSec, lo, hi));
  if (Math.abs(delta) < 0.001) return null;
  return project.clips.map((c) =>
    ids.has(c.id) ? adjustEdges(c, edge === 'start' ? delta : 0, edge === 'end' ? delta : 0) : c
  );
}

/**
 * Pistas que deben desplazarse juntas a partir de un punto: las indicadas y las que
 * contienen la pareja de algún clip posterior, para no desincronizar audio y video.
 */
function rippleTracks(project: TlalneProject, trackIds: Iterable<string>, fromSec: number): Set<string> {
  const locked = lockedTrackIds(project.tracks);
  const tracks = new Set([...trackIds].filter((id) => !locked.has(id)));
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of project.clips) {
      if (!tracks.has(c.trackId) || c.startSec < fromSec - EPS) continue;
      const partner = findClip(project.clips, c.linkedClipId);
      if (partner && !tracks.has(partner.trackId) && !locked.has(partner.trackId)) {
        tracks.add(partner.trackId);
        grew = true;
      }
    }
  }
  return tracks;
}

type Range = [number, number];

/**
 * Cierra huecos sin encimar clips: solo quita el tiempo que quedó vacío en todas
 * las pistas afectadas. Devuelve también cuánto tiempo se cerró.
 */
function closeRanges(clips: TimelineClip[], tracks: Set<string>, ranges: Range[]): { clips: TimelineClip[]; closed: number } {
  let free: Range[] = [];
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = free[free.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else free.push([from, to]);
  }
  for (const c of clips) {
    if (!tracks.has(c.trackId)) continue;
    const end = clipEnd(c);
    free = free
      .flatMap(([from, to]): Range[] =>
        c.startSec >= to || end <= from ? [[from, to]] : [[from, Math.min(to, c.startSec)], [Math.max(from, end), to]]
      )
      .filter(([from, to]) => to - from > 0.0005);
  }
  const closedBefore = (t: number) => free.reduce((sum, [from, to]) => sum + Math.max(0, Math.min(t, to) - from), 0);
  return {
    clips: clips.map((c) => (tracks.has(c.trackId) ? { ...c, startSec: round(c.startSec - closedBefore(c.startSec)) } : c)),
    closed: round(closedBefore(Infinity)),
  };
}

export function deleteClips(project: TlalneProject, ids: string[]): TimelineClip[] | null {
  const remove = new Set(editableIds(project, ids));
  if (remove.size === 0) return null;
  return dropBrokenLinks(project.clips.filter((c) => !remove.has(c.id)));
}

export function rippleDeleteClips(project: TlalneProject, ids: string[]): { clips: TimelineClip[]; closed: number } | null {
  const remove = new Set(editableIds(project, ids));
  const removed = project.clips.filter((c) => remove.has(c.id));
  if (removed.length === 0) return null;
  const from = Math.min(...removed.map((c) => c.startSec));
  const tracks = rippleTracks(project, removed.map((c) => c.trackId), from);
  return closeRanges(
    dropBrokenLinks(project.clips.filter((c) => !remove.has(c.id))),
    tracks,
    removed.map((c): Range => [c.startSec, clipEnd(c)])
  );
}

/** Empuja lo que sigue a `atSec` lo justo para que quepan `lengthSec` segundos. */
export function openSpace(project: TlalneProject, trackIds: Iterable<string>, atSec: number, lengthSec: number): TimelineClip[] {
  const tracks = rippleTracks(project, trackIds, atSec);
  const isLater = (c: TimelineClip) => tracks.has(c.trackId) && c.startSec >= atSec - EPS;
  const own = new Set(trackIds);
  const firstStart = Math.min(...project.clips.filter((c) => isLater(c) && own.has(c.trackId)).map((c) => c.startSec));
  const push = round(atSec + lengthSec - firstStart);
  if (!(push > 0)) return project.clips;
  return project.clips.map((c) => (isLater(c) ? { ...c, startSec: round(c.startSec + push) } : c));
}

/**
 * Cuánto se desplaza cada clip cuando los de `group` crecen. Una pareja desfasada, con un clip
 * después del otro, empuja dos veces: el segundo también se mueve por lo que creció el primero.
 */
function shiftAfterGrowth(group: TimelineClip[], growth: number[]): (c: TimelineClip) => number {
  const items = group.map((c, i) => ({ from: c.startSec, end: clipEnd(c), by: growth[i] })).sort((a, b) => a.from - b.from);
  const [first, second] = items;
  if (second && second.from >= first.end - EPS) {
    return (c) => items.reduce((sum, m) => sum + (c.startSec >= m.end - EPS ? m.by : 0), 0);
  }
  const editPoint = Math.min(...items.map((m) => m.end));
  const by = Math.max(...growth);
  return (c) => (c.startSec >= editPoint - EPS ? by : 0);
}

/** Cambia la velocidad de un clip y su pareja; si crecen, empujan lo que sigue o se detienen en el vecino. */
export function setClipSpeed(project: TlalneProject, clipId: string, speed: number, stopAtNeighbor: boolean): TimelineClip[] | null {
  const ids = new Set(editableIds(project, [clipId]));
  const group = project.clips.filter((c) => ids.has(c.id));
  if (group.length === 0) return null;
  const spanOf = (c: TimelineClip) => Math.max(0.01, c.sourceOutSec - c.sourceInSec);

  let next = clamp(speed, 0.25, 8);
  if (stopAtNeighbor) {
    const slowest = Math.max(...group.map((c) => spanOf(c) / (c.durationSec + gapAround(project.clips, c).after)));
    next = Math.max(next, Math.ceil(slowest * 1000) / 1000);
  }
  const shift = shiftAfterGrowth(
    group,
    group.map((c) => Math.max(0, round(spanOf(c) / next - c.durationSec - gapAround(project.clips, c).after)))
  );
  const editPoint = Math.min(...group.map(clipEnd));
  const tracks = rippleTracks(project, group.map((c) => c.trackId), editPoint);
  return project.clips.map((c) => {
    const moved = tracks.has(c.trackId) && shift(c) > 0 ? { ...c, startSec: round(c.startSec + shift(c)) } : c;
    return ids.has(c.id) ? { ...moved, speed: next, durationSec: round(spanOf(c) / next) } : moved;
  });
}

/** Ripple Edit (B): recorta un borde y desplaza lo que sigue para no dejar hueco ni encimar. */
export function rippleTrim(project: TlalneProject, clipId: string, edge: TrimEdge, deltaSec: number): TimelineClip[] | null {
  const target = findClip(project.clips, clipId);
  if (!target || isClipLocked(project, target)) return null;
  const ids = new Set(editableIds(project, [clipId]));
  const group = project.clips.filter((c) => ids.has(c.id));

  // `grow` > 0 alarga el clip; < 0 lo acorta.
  const shrinkLimit = Math.min(...group.map((c) => Math.max(0, c.durationSec - MIN_CLIP_SEC)));
  const growLimit = Math.min(
    ...group.map((c) => (edge === 'start' ? mediaRoom(c, project.assets).head : mediaRoom(c, project.assets).tail))
  );
  const grow = round(clamp(edge === 'start' ? -deltaSec : deltaSec, -shrinkLimit, growLimit));
  if (Math.abs(grow) < 0.001) return null;

  const tracks = rippleTracks(project, group.map((c) => c.trackId), Math.min(...group.map((c) => c.startSec)));
  const trimmed = (c: TimelineClip) => (edge === 'start' ? adjustEdges(c, -grow, 0) : adjustEdges(c, 0, grow));

  if (grow < 0) {
    const ranges = group.map((c): Range =>
      edge === 'start' ? [c.startSec, round(c.startSec - grow)] : [round(clipEnd(c) + grow), clipEnd(c)]
    );
    return closeRanges(project.clips.map((c) => (ids.has(c.id) ? trimmed(c) : c)), tracks, ranges).clips;
  }
  const shift = shiftAfterGrowth(group, group.map(() => grow));
  return project.clips.map((c) => {
    const startSec = tracks.has(c.trackId) ? round(c.startSec + shift(c)) : c.startSec;
    // El clip crece hacia la derecha: conserva su inicio aunque se recorte por la entrada.
    if (ids.has(c.id)) return { ...trimmed(c), startSec };
    return startSec === c.startSec ? c : { ...c, startSec };
  });
}

/** Rolling Edit (N): mueve el corte entre dos clips contiguos sin cambiar la duración total. */
export function rollingTrim(project: TlalneProject, clipId: string, edge: TrimEdge, deltaSec: number): TimelineClip[] | null {
  const target = findClip(project.clips, clipId);
  if (!target || isClipLocked(project, target)) return null;
  const neighbor = rollingNeighbor(project, clipId, edge);
  if (!neighbor) return null;
  const [left, right] = edge === 'end' ? [target, neighbor] : [neighbor, target];

  const pairs = [[left, right]];
  const leftMate = findClip(project.clips, left.linkedClipId);
  const rightMate = findClip(project.clips, right.linkedClipId);
  if (
    leftMate && rightMate && leftMate.trackId === rightMate.trackId && !isClipLocked(project, leftMate) &&
    Math.abs(clipEnd(leftMate) - rightMate.startSec) <= EPS
  ) {
    pairs.push([leftMate, rightMate]);
  }

  let lo = -Infinity;
  let hi = Infinity;
  for (const [l, r] of pairs) {
    lo = Math.max(lo, -(l.durationSec - MIN_CLIP_SEC), -mediaRoom(r, project.assets).head);
    hi = Math.min(hi, r.durationSec - MIN_CLIP_SEC, mediaRoom(l, project.assets).tail);
  }
  const delta = round(clamp(deltaSec, Math.min(0, lo), Math.max(0, hi)));
  if (Math.abs(delta) < 0.001) return null;
  const lefts = new Set(pairs.map(([l]) => l.id));
  const rights = new Set(pairs.map(([, r]) => r.id));
  return project.clips.map((c) =>
    lefts.has(c.id) ? adjustEdges(c, 0, delta) : rights.has(c.id) ? adjustEdges(c, delta, 0) : c
  );
}

export function rollingNeighbor(project: TlalneProject, clipId: string, edge: TrimEdge): TimelineClip | undefined {
  const target = findClip(project.clips, clipId);
  if (!target) return undefined;
  return project.clips.find(
    (c) =>
      c.id !== target.id &&
      c.trackId === target.trackId &&
      Math.abs(edge === 'end' ? c.startSec - clipEnd(target) : clipEnd(c) - target.startSec) <= EPS
  );
}

/** Slip (Y): cambia qué parte del material se ve, sin mover el clip ni cambiar su duración. */
export function slipClip(project: TlalneProject, clipId: string, deltaSec: number): TimelineClip[] | null {
  const target = findClip(project.clips, clipId);
  if (!target || isUnbounded(target) || isClipLocked(project, target)) return null;
  const ids = new Set(editableIds(project, [clipId]));
  let lo = -Infinity;
  let hi = Infinity;
  for (const c of project.clips.filter((x) => ids.has(x.id))) {
    const room = mediaRoom(c, project.assets);
    lo = Math.max(lo, -room.tail);
    hi = Math.min(hi, room.head);
  }
  // Arrastrar a la derecha muestra material anterior, igual que en Premiere.
  const delta = round(clamp(deltaSec, lo, hi));
  if (Math.abs(delta) < 0.001) return null;
  return project.clips.map((c) => {
    if (!ids.has(c.id)) return c;
    const shift = (c.reversed ? delta : -delta) * c.speed;
    const sourceInSec = round(Math.max(0, c.sourceInSec + shift));
    return { ...c, sourceInSec, sourceOutSec: round(sourceInSec + c.sourceOutSec - c.sourceInSec) };
  });
}

/** Corta los clips indicados en `cutTime`; los trozos derechos de una pareja quedan vinculados entre sí. */
export function splitClips(clips: TimelineClip[], ids: Set<string>, cutTime: number, makeId: MakeId): TimelineClip[] {
  const rightIds = new Map([...ids].map((id) => [id, makeId('clip')]));
  return clips.flatMap((c) => {
    if (!ids.has(c.id)) return [c];
    const leftDur = round(cutTime - c.startSec);
    return [
      withoutInnerFades(adjustEdges(c, 0, -round(c.durationSec - leftDur)), false, true),
      {
        ...withoutInnerFades(adjustEdges(c, leftDur, 0), true, false),
        id: rightIds.get(c.id)!,
        linkedClipId: (c.linkedClipId && rightIds.get(c.linkedClipId)) || null,
      },
    ];
  });
}

/** Inserta un hueco de `lengthSec` en `atSec`: parte lo que cruza ese punto y empuja lo demás. */
export function insertGap(project: TlalneProject, trackIds: string[], atSec: number, lengthSec: number, makeId: MakeId): TimelineClip[] {
  const crosses = (c: TimelineClip) => atSec >= c.startSec + MIN_CLIP_SEC && atSec <= clipEnd(c) - MIN_CLIP_SEC;
  const cut = new Set<string>();
  for (const c of project.clips) {
    if (!trackIds.includes(c.trackId) || !crosses(c)) continue;
    for (const id of editableIds(project, [c.id])) if (crosses(findClip(project.clips, id)!)) cut.add(id);
  }
  const clips = splitClips(project.clips, cut, atSec, makeId);
  const tracks = rippleTracks({ ...project, clips }, trackIds, atSec);
  return clips.map((c) =>
    tracks.has(c.trackId) && c.startSec >= atSec - EPS ? { ...c, startSec: round(c.startSec + lengthSec) } : c
  );
}

/** Puntos de edición (inicios y finales de clip en pistas visibles), en orden y sin repetir. */
export function editPoints(project: TlalneProject): number[] {
  const hidden = new Set(project.tracks.filter((t) => !t.visible).map((t) => t.id));
  const points = [0];
  for (const c of project.clips) if (!hidden.has(c.trackId)) points.push(round(c.startSec), clipEnd(c));
  return points.sort((a, b) => a - b).filter((p, i, all) => i === 0 || p - all[i - 1] > EPS);
}

/** Clip bajo el cabezal: uno seleccionado si lo hay; si no, el de la pista de video más alta. */
export function clipAtPlayhead(project: TlalneProject, playheadSec: number, selectedIds: string[] = []): TimelineClip | null {
  const order = new Map(project.tracks.map((t) => [t.id, t.kind === 'video' ? 1000 + t.order : -t.order]));
  const under = project.clips
    .filter((c) => playheadSec >= c.startSec - EPS && playheadSec < clipEnd(c) - EPS && !isClipLocked(project, c))
    .sort((a, b) => (order.get(b.trackId) ?? 0) - (order.get(a.trackId) ?? 0));
  return under.find((c) => selectedIds.includes(c.id)) ?? under[0] ?? null;
}

/** Slide (U): mueve un clip entre sus vecinos, que se alargan o acortan para no dejar hueco. */
export function slideClip(project: TlalneProject, clipId: string, deltaSec: number): TimelineClip[] | null {
  const ids = new Set(editableIds(project, [clipId]));
  const group = project.clips.filter((c) => ids.has(c.id));
  if (group.length === 0) return null;
  let lo = -Infinity;
  let hi = Infinity;
  const grow = new Map<string, 'tail' | 'head'>();
  for (const c of group) {
    const before = project.clips.find((o) => o.trackId === c.trackId && Math.abs(clipEnd(o) - c.startSec) <= EPS);
    const after = project.clips.find((o) => o.trackId === c.trackId && Math.abs(o.startSec - clipEnd(c)) <= EPS);
    const gap = gapAround(project.clips, c);
    if (before) {
      grow.set(before.id, 'tail');
      hi = Math.min(hi, mediaRoom(before, project.assets).tail);
      lo = Math.max(lo, MIN_CLIP_SEC - before.durationSec);
    } else lo = Math.max(lo, -gap.before);
    if (after) {
      grow.set(after.id, 'head');
      lo = Math.max(lo, -mediaRoom(after, project.assets).head);
      hi = Math.min(hi, after.durationSec - MIN_CLIP_SEC);
    } else hi = Math.min(hi, gap.after);
  }
  const delta = round(clamp(deltaSec, Math.min(0, lo), Math.max(0, hi)));
  if (Math.abs(delta) < 0.001) return null;
  return project.clips.map((c) => {
    if (ids.has(c.id)) return { ...c, startSec: round(c.startSec + delta) };
    const side = grow.get(c.id);
    return side === 'tail' ? adjustEdges(c, 0, delta) : side === 'head' ? adjustEdges(c, delta, 0) : c;
  });
}
