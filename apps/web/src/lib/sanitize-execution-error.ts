export function sanitizeExecutionError(raw: string): string {
  if (raw.includes('Integration') && raw.includes('not connected')) return 'Integration is not connected. Check your integrations in Settings.';
  if (raw.includes('Unknown provider')) return 'Rule references a provider that is not available. Edit the rule to fix the condition or action.';
  if (raw.includes('Token requires')) return 'Authentication token lacks required permissions. Reconnect the integration with the correct scopes.';
  if (raw.includes('ENCRYPTION_KEY') || raw.includes('STRIPE_SECRET_KEY')) return 'Server configuration error. Contact support.';
  if (raw.includes('Rate limit') || raw.includes('429')) return 'External API rate limit reached. The rule will retry on the next schedule.';
  if (raw.includes('timed out') || raw.includes('timeout')) return 'This rule took too long to complete. It will run again at its next scheduled time. If this keeps happening, check that your connected services are responding normally.';
  if (raw.includes('configuration is corrupted') || raw.includes('Invalid') && raw.includes('Config')) return 'Rule configuration is corrupted. Edit and re-save the rule to fix it.';
  if (raw.includes('API response validation failed')) return 'Could not read data from the integration. The external service may have changed. Try reconnecting the integration in Settings.';
  return 'Unexpected error during execution. Contact support if this persists.';
}
