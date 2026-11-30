import {describe, expect, it} from 'vitest';
import {FramesInFlight, type FenceContext} from './framesInFlight';

/** A GPU that finishes a frame only when told to. */
function fakeGpu(): {
  gl: FenceContext;
  /** The GPU gets through the oldest `n` frames it still has. */
  finish(n?: number): void;
  /** Fences made and not yet deleted. */
  alive(): number;
} {
  const live = new Set<{done: boolean}>();
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1,
    TIMEOUT_EXPIRED: 2,
    fenceSync: () => {
      const fence = {done: false};
      live.add(fence);
      return fence;
    },
    clientWaitSync: (fence: {done: boolean}) => (fence.done ? 3 : 2),
    deleteSync: (fence: {done: boolean}) => void live.delete(fence),
    flush: () => {},
  } as unknown as FenceContext;
  return {
    gl,
    finish(n = 1) {
      for (const fence of [...live].filter(f => !f.done).slice(0, n)) {
        fence.done = true;
      }
    },
    alive: () => live.size,
  };
}

describe('FramesInFlight', () => {
  it('lets one unfinished frame sit behind the next, and no more', () => {
    const gpu = fakeGpu();
    const frames = new FramesInFlight(gpu.gl);
    expect(frames.ready()).toBe(true);
    frames.drawn();
    // The first is still being drawn: a second may be begun.
    expect(frames.ready()).toBe(true);
    frames.drawn();
    // Two unfinished: the loop waits.
    expect(frames.ready()).toBe(false);
    gpu.finish();
    expect(frames.ready()).toBe(true);
  });

  it('keeps every refresh when each frame is found done one refresh late', () => {
    const gpu = fakeGpu();
    const frames = new FramesInFlight(gpu.gl);
    let drawn = 0;
    for (let refresh = 0; refresh < 60; refresh++) {
      // What the browser reports at this refresh is the frame before last.
      if (refresh >= 2) gpu.finish();
      if (frames.ready()) {
        frames.drawn();
        drawn++;
      }
    }
    expect(drawn).toBe(60);
  });

  it('does not wait for ever on a fence that never signals', () => {
    const gpu = fakeGpu();
    const frames = new FramesInFlight(gpu.gl);
    frames.drawn();
    frames.drawn();
    const answers = Array.from({length: 4}, () => frames.ready());
    expect(answers).toEqual([false, false, false, true]);
    expect(gpu.alive()).toBe(1);
  });

  it('holds on to no pile of fences for a caller that never asks', () => {
    const gpu = fakeGpu();
    const frames = new FramesInFlight(gpu.gl);
    for (let i = 0; i < 50; i++) frames.drawn();
    expect(gpu.alive()).toBe(2);
    frames.dispose();
    expect(gpu.alive()).toBe(0);
  });
});
