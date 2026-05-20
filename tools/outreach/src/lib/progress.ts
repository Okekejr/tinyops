import chalk from "chalk";

const isTTY = process.stdout.isTTY ?? false;
const supportsColor = isTTY && !process.env.NO_COLOR;

export class ProgressTracker {
  private total: number;
  private succeeded = 0;
  private failed = 0;
  private cached = 0;
  private costSoFar = 0;
  private startTime = Date.now();
  private label: string;
  private verbose: boolean;

  constructor(label: string, total: number, options?: { verbose?: boolean }) {
    this.label = label;
    this.total = total;
    this.verbose = options?.verbose ?? false;
  }

  success(cost?: number): void {
    this.succeeded++;
    if (cost) this.costSoFar += cost;
    this.maybePrint();
  }

  fail(): void {
    this.failed++;
    this.maybePrint();
  }

  cache(): void {
    this.cached++;
    this.maybePrint();
  }

  get processed(): number {
    return this.succeeded + this.failed + this.cached;
  }

  private maybePrint(): void {
    const shouldPrint =
      this.processed === this.total ||
      (isTTY ? this.processed % 5 === 0 : this.processed % 10 === 0);
    if (!shouldPrint && !this.verbose) return;

    const elapsed = Math.max((Date.now() - this.startTime) / 1000, 0.1);
    const rate = this.processed / elapsed;
    const remaining = rate > 0 ? Math.ceil((this.total - this.processed) / rate) : 0;
    const eta = this.processed < this.total ? `~${remaining}s remaining` : "done";

    const ok = supportsColor ? chalk.green(`${this.succeeded} ok`) : `${this.succeeded} ok`;
    const failStr = this.failed > 0
      ? supportsColor ? chalk.red(` ${this.failed} failed`) : ` ${this.failed} failed`
      : "";
    const cachedStr = this.cached > 0
      ? supportsColor ? chalk.cyan(` ${this.cached} cached`) : ` ${this.cached} cached`
      : "";
    const costStr = this.costSoFar > 0 ? ` | $${this.costSoFar.toFixed(2)}` : "";
    const line = `[${this.processed}/${this.total}] ${ok}${failStr}${cachedStr} | ${eta}${costStr}`;

    if (isTTY) {
      process.stdout.write(`\r${line}${" ".repeat(20)}`);
      if (this.processed === this.total) process.stdout.write("\n");
    } else {
      console.log(line);
    }
  }

  summary(): { succeeded: number; failed: number; cached: number; elapsedSec: number } {
    if (isTTY) process.stdout.write("\n");
    return {
      succeeded: this.succeeded,
      failed: this.failed,
      cached: this.cached,
      elapsedSec: Math.round((Date.now() - this.startTime) / 1000),
    };
  }
}
