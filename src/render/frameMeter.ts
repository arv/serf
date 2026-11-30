/**
 * How fast the match is really being drawn.
 *
 * Counted at the draw and not at requestAnimationFrame: the loop skips a
 * refresh whenever the GPU has not finished the last frame (see
 * GameRenderer.gpuReady), so a count of refreshes would read sixty on a
 * machine putting twenty pictures on the screen.
 */

/** How long a reading covers, and so how often the meter changes. Long
 * enough that the number can be read, short enough to follow a pan. */
const WINDOW_MS = 500;

/** A silence this long is the page having been away (a hidden tab gets no
 * frames at all), not a frame that took that long to draw. */
const AWAY_MS = 2000;

export interface FrameReading {
  /** Frames drawn per second over the window. */
  fps: number;
  /** The longest wait between two of them, in whole milliseconds. An even
   * sixty and a sixty made of bursts and stalls share an average; this is
   * what tells them apart. */
  worstMs: number;
}

export class FrameMeter {
  #since = NaN;
  #last = NaN;
  #frames = 0;
  #worst = 0;

  /** Note a frame drawn at `now` (ms). Answers once per window, null the
   * rest of the time. */
  drawn(now: number): FrameReading | null {
    const gap = now - this.#last;
    this.#last = now;
    // NaN on the first frame, which fails the comparison and starts over.
    if (!(gap < AWAY_MS)) {
      this.#restart(now);
      return null;
    }
    this.#frames++;
    this.#worst = Math.max(this.#worst, gap);
    const span = now - this.#since;
    if (span < WINDOW_MS) return null;
    const reading = {
      fps: Math.round((this.#frames * 1000) / span),
      worstMs: Math.round(this.#worst),
    };
    this.#restart(now);
    return reading;
  }

  #restart(now: number): void {
    this.#since = now;
    this.#frames = 0;
    this.#worst = 0;
  }
}
