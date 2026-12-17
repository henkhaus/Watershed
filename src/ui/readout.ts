/** Frame-time readout, toggled with the backtick key. Reports real numbers from this machine. */
export class PerfReadout {
  private frame = 16.7;
  private worst = 0;
  private sim = 0;
  private shown = 0;
  constructor(
    private readonly el: HTMLElement,
    private readonly info: () => string,
  ) {}

  toggle(): void {
    this.el.hidden = !this.el.hidden;
  }

  /** Record one frame: total frame interval and time spent in sim ticks, in milliseconds. */
  record(frameMs: number, simMs: number, now: number): void {
    this.frame += (frameMs - this.frame) * 0.1;
    this.sim = Math.max(simMs, this.sim * 0.95);
    this.worst = Math.max(this.worst, frameMs);
    if (this.el.hidden || now - this.shown < 500) return;
    this.shown = now;
    this.el.textContent = `frame ${this.frame.toFixed(1)} ms · ${Math.round(1000 / this.frame)} fps · worst ${this.worst.toFixed(0)} ms · sim tick ${this.sim.toFixed(1)} ms · ${this.info()}`;
    this.worst = 0;
  }
}
