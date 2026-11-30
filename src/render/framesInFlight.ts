/**
 * How far the game loop may run ahead of the GPU.
 *
 * Left to itself the loop hands the compositor a frame every refresh whether
 * or not the last one has been drawn, and on macOS the pipeline behind it
 * will happily accept six before it starts pushing back. Everything still
 * arrives at a steady sixty — and everything the player sees is six frames
 * old. Measured on this game: 124ms from the frame beginning to the pixels
 * appearing, with the renderer's own callback taking 0.06ms of it. Nothing
 * was slow; it was queued.
 *
 * A fence is the receipt: a marker dropped in the command stream after each
 * draw, which the GPU passes when it gets there. One unfinished frame is
 * allowed behind the one about to be built, and no more. None at all halved
 * the frame rate of a machine that was keeping up: the browser only tells a
 * page a fence has passed between its tasks, so a frame drawn in half a
 * refresh was often still "unfinished" when the next one came to ask, and
 * that refresh was thrown away. Measured with a frame costing the GPU 9ms:
 * 30 to 43 frames a second allowing none, 60 allowing one, and each still
 * finished by the following refresh.
 */

/** How many refreshes in a row may be refused before the oldest fence is
 * written off as one that will never signal. Longer than any real frame and
 * short enough that a driver misbehaving costs a stutter, not a freeze. */
const STALL_FRAMES = 4;

/** Frames that may still be drawing when another is begun. */
const BEHIND_ALLOWED = 1;

export type FenceContext = Pick<
  WebGL2RenderingContext,
  | 'fenceSync'
  | 'clientWaitSync'
  | 'deleteSync'
  | 'flush'
  | 'SYNC_GPU_COMMANDS_COMPLETE'
  | 'TIMEOUT_EXPIRED'
>;

export class FramesInFlight {
  #gl: FenceContext;
  /** The receipts still outstanding, oldest first. */
  #fences: WebGLSync[] = [];
  #stalls = 0;

  constructor(gl: FenceContext) {
    this.#gl = gl;
  }

  /** May another frame be built now? Asked once a refresh. */
  ready(): boolean {
    const gl = this.#gl;
    // The GPU takes them in order, so the first one unpassed ends it.
    while (
      this.#fences.length > 0 &&
      gl.clientWaitSync(this.#fences[0]!, 0, 0) !== gl.TIMEOUT_EXPIRED
    ) {
      gl.deleteSync(this.#fences.shift()!);
    }
    if (this.#fences.length > BEHIND_ALLOWED) {
      if (++this.#stalls < STALL_FRAMES) return false;
      // Long enough. Whatever the driver is doing with that fence, the game
      // is not waiting on it any further.
      gl.deleteSync(this.#fences.shift()!);
    }
    this.#stalls = 0;
    return true;
  }

  /** A frame has just been drawn: leave its receipt, and push the commands
   * out so the GPU can start on them rather than waiting for the queue to
   * fill. */
  drawn(): void {
    const gl = this.#gl;
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence !== null) this.#fences.push(fence);
    gl.flush();
    // A caller that draws without asking first must not collect them.
    while (this.#fences.length > BEHIND_ALLOWED + 1) {
      gl.deleteSync(this.#fences.shift()!);
    }
  }

  dispose(): void {
    for (const fence of this.#fences) this.#gl.deleteSync(fence);
    this.#fences = [];
  }
}
