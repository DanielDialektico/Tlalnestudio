import { beforeEach, expect, it, vi } from 'vitest';
import { useEditorStore } from '../store/editorStore';
import { trackSelection, useTracking } from './objectTracking';
import { pollMattingJob, startObjectMask, type MattingJobStatus } from './workerClient';

vi.mock('./workerClient', () => ({ startObjectMask: vi.fn(), pollMattingJob: vi.fn() }));
const state = useEditorStore.getState;
const clip = () => state().project.clips[0];
const selection = { timeSec: 0.1, regions: [{ x:0, y:0, w:0.2, h:0.2, add:true }], invert:false, featherPx:3 };
const done = { jobId: '1', status: 'completed', matteId: 'm', alphaUrl: '/alpha' } as MattingJobStatus;

beforeEach(() => {
  vi.clearAllMocks();
  state().newProject('Objeto');
  state().importAsset({ id:'v', kind:'video', sourcePath:'v', name:'v', hasVideo:true, hasAudio:false, durationSec:5 });
  state().insertClipRange('v', { startSec:0 });
  state().setTool('object-mask');
});

it('aplica también una máscara que finaliza antes del primer sondeo', async () => {
  vi.mocked(startObjectMask).mockResolvedValueOnce(done);
  await trackSelection(clip(), selection);
  expect(clip().matting).toMatchObject({ enabled:true, alphaUrl:'/alpha', featherPx:3 });
  expect(pollMattingJob).not.toHaveBeenCalled();
  expect(state().tool).toBe('select');
  state().undo();
  expect(clip().matting.enabled).toBe(false);
});

it('mantiene un solo trabajo al reproducir o cambiar de herramienta', async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(startObjectMask).mockResolvedValueOnce({ ...done, status:'processing', progress:0.25 });
    vi.mocked(pollMattingJob).mockResolvedValueOnce(done);
    const tracking = trackSelection(clip(), selection);
    await trackSelection(clip(), selection);
    state().setTool('hand');
    state().setIsPlaying(true);
    await vi.advanceTimersByTimeAsync(500);
    await tracking;
    expect(startObjectMask).toHaveBeenCalledTimes(1);
    expect(state().tool).toBe('hand');
    expect(clip().matting.matteId).toBe('m');
    expect(useTracking.getState()).toEqual({});
  } finally {
    vi.useRealTimers();
  }
});

it('no reemplaza otra selección que se aplicó durante la espera', async () => {
  vi.mocked(startObjectMask).mockResolvedValueOnce(done);
  const pending = trackSelection(clip(), selection);
  state().updateClipMatting(clip().id, { matteId:'otra' });
  await expect(pending).rejects.toThrow('Cambió el clip');
  expect(clip().matting.matteId).toBe('otra');
  expect(useTracking.getState()).toEqual({});
});
