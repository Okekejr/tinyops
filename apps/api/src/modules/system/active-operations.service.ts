import { Injectable } from '@nestjs/common';
import { BoundedMap } from '../../common/bounded-map';
import type { ActiveOperation } from '@tinyops/shared';

@Injectable()
export class ActiveOperationsService {
  private readonly operations = new BoundedMap<string, ActiveOperation>({
    maxSize: 50,
    ttlMs: 90_000,
    mode: 'count',
    name: 'active-operations',
  });

  start(op: Omit<ActiveOperation, 'completed' | 'failed'>): void {
    this.operations.set(op.id, { ...op, completed: 0, failed: 0 });
  }

  update(id: string, completed: number, failed: number): void {
    const op = this.operations.get(id);
    if (op) {
      op.completed = completed;
      op.failed = failed;
      this.operations.set(id, op);
    }
  }

  complete(id: string): void {
    const op = this.operations.get(id);
    if (op) {
      op.completed = op.total;
      op.completedAt = new Date().toISOString();
      this.operations.set(id, op);
    }
  }

  getAll(): ActiveOperation[] {
    const result: ActiveOperation[] = [];
    for (const key of this.operations.keys()) {
      const op = this.operations.get(key);
      if (op) result.push(op);
    }
    return result;
  }
}
