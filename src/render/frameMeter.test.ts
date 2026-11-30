import {describe, expect, it} from 'vitest';
import {FrameMeter, type FrameReading} from './frameMeter';

/** Draw a frame at each of the times and collect what the meter says. */
function readings(meter: FrameMeter, times: number[]): FrameReading[] {
  return times.flatMap(t => meter.drawn(t) ?? []);
}

/** `count` frames, `gap` ms apart, from `start`. */
function every(gap: number, count: number, start = 0): number[] {
  return Array.from({length: count}, (_, i) => start + i * gap);
}

describe('FrameMeter', () => {
  it('reads an even sixty as sixty', () => {
    const [first] = readings(new FrameMeter(), every(1000 / 60, 40));
    expect(first).toEqual({fps: 60, worstMs: 17});
  });

  it('counts the frames drawn, however many refreshes they took', () => {
    const [first] = readings(new FrameMeter(), every(50, 12));
    expect(first).toEqual({fps: 20, worstMs: 50});
  });

  it('shows a stall that the average hides', () => {
    const times = [...every(10, 30), 500, 510];
    const [first] = readings(new FrameMeter(), times);
    expect(first!.worstMs).toBe(210);
  });

  it('starts over after the page has been away', () => {
    const meter = new FrameMeter();
    readings(meter, every(20, 10));
    const after = readings(meter, every(20, 40, 60_000));
    expect(after[0]).toEqual({fps: 50, worstMs: 20});
  });

  it('answers once per window', () => {
    expect(readings(new FrameMeter(), every(20, 101))).toHaveLength(4);
  });
});
