type HealthContributor = () => { mode: 'redis' | 'memory-fallback' };

class HealthRegistry {
  private contributors = new Map<string, HealthContributor>();

  register(name: string, contributor: HealthContributor): void {
    this.contributors.set(name, contributor);
  }

  get(name: string): ReturnType<HealthContributor> | null {
    const fn = this.contributors.get(name);
    return fn ? fn() : null;
  }
}

export const healthRegistry = new HealthRegistry();
