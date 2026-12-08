/**
 * Credential pairs that were published on the old public demo page.
 *
 * They are kept only as a deny-list: outside demo mode they must never
 * authenticate, even if demo rows still exist in the database. This is
 * defence in depth — the owner still rotates/deletes those accounts and
 * disables demo mode in the existing API project.
 */
const publishedDemoCredentials = [
  { email: 'student@samuelacademy.com', password: 'Student@12345' },
  { email: 'admin@samuelacademy.com', password: 'Admin@12345' },
  { email: 'demo@samuelacademy.com', password: 'Demo@12345' },
] as const;

export function isPublishedDemoCredential(email: string, password: string): boolean {
  const normalized = email.trim().toLowerCase();
  return publishedDemoCredentials.some(
    (pair) => pair.email === normalized && pair.password === password,
  );
}
