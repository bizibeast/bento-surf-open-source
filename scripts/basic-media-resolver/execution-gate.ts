type Release = () => void;

/** One compute slot and a small, cancellable queue; waiting requests are not charged. */
export class MediaExecutionGate {
  private active = false;
  private waiting: Array<() => void> = [];

  acquire(signal: AbortSignal, wait = true): Promise<Release | null> {
    if (signal.aborted) return Promise.resolve(null);
    if (!this.active) return Promise.resolve(this.claim());
    if (!wait || this.waiting.length >= 2) return Promise.resolve(null);

    return new Promise((resolve) => {
      const finish = (granted: boolean) => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
        this.waiting = this.waiting.filter((candidate) => candidate !== grant);
        resolve(granted ? this.claim() : null);
      };
      const grant = () => finish(!signal.aborted);
      const abort = () => finish(false);
      const timeout = setTimeout(abort, 10_000);
      this.waiting.push(grant);
      signal.addEventListener("abort", abort, { once: true });
    });
  }

  private claim(): Release {
    this.active = true;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = false;
      while (!this.active && this.waiting.length) this.waiting[0]();
    };
  }
}
