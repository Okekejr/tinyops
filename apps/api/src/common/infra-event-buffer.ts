import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { InfraEvent } from '@tinyops/shared';

@Injectable()
export class InfraEventBuffer {
  private readonly buffer: (InfraEvent | null)[];
  private writeIndex = 0;
  private count = 0;
  private static readonly MAX_EVENTS = 200;

  constructor() {
    this.buffer = new Array(InfraEventBuffer.MAX_EVENTS).fill(null);
  }

  @OnEvent('infra.pressure')
  @OnEvent('infra.transition')
  @OnEvent('infra.eviction')
  @OnEvent('infra.recovery')
  handleEvent(payload: { type: string; component: string; detail: string; severity: 'info' | 'warning' | 'danger' }): void {
    this.buffer[this.writeIndex] = {
      timestamp: new Date().toISOString(),
      type: payload.type as InfraEvent['type'],
      component: payload.component,
      detail: payload.detail,
      severity: payload.severity,
    };
    this.writeIndex = (this.writeIndex + 1) % InfraEventBuffer.MAX_EVENTS;
    if (this.count < InfraEventBuffer.MAX_EVENTS) this.count++;
  }

  getRecent(count: number): InfraEvent[] {
    const result: InfraEvent[] = [];
    const actual = Math.min(count, this.count);
    const start = (this.writeIndex - actual + InfraEventBuffer.MAX_EVENTS) % InfraEventBuffer.MAX_EVENTS;
    for (let i = 0; i < actual; i++) {
      const idx = (start + i) % InfraEventBuffer.MAX_EVENTS;
      if (this.buffer[idx]) result.push(this.buffer[idx]!);
    }
    return result;
  }
}
