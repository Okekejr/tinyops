const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

export function getEmailError(email: string): string | null {
  if (!email.trim()) return 'Email is required';
  if (!validateEmail(email)) return 'Enter a valid email address';
  return null;
}
