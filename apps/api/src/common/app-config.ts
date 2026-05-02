function getFrontendUrl(): string {
  const url = process.env.FRONTEND_URL;
  if (!url) {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) {
      return 'http://localhost:3000';
    }
    throw new Error(
      'FRONTEND_URL environment variable is required. Set it to your frontend origin (e.g., https://app.tinyops.cc).',
    );
  }
  return url;
}

function getApiUrl(): string {
  return process.env.API_URL ?? getFrontendUrl().replace('://', '://api.');
}

export const appConfig = {
  get frontendUrl(): string {
    return getFrontendUrl();
  },
  get apiUrl(): string {
    return getApiUrl();
  },
};
