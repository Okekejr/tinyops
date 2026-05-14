export class ProviderCheckUnavailableError extends Error {
  constructor(public readonly check: string, public readonly provider: string) {
    super(`Check "${check}" is not yet available for ${provider}`);
    this.name = 'ProviderCheckUnavailableError';
  }
}
