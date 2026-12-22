import { describe, expect, it } from 'vitest';
import { fetchApi } from '../utils.js';

// skills.sh hits an external network service. These tests are tolerant of
// transient outages — they assert the route does not 500 and returns the
// expected envelope shape when the upstream is reachable.

/**
 * The server gives the registry 10s, then aborts. That abort surfaces as a 500
 * rather than a gateway status (KNOWN_ISSUES.md #17), so accept exactly that
 * error as an outage; any other 500 still fails.
 */
async function expectOkOrOutage(res: Response, outageStatuses: number[]) {
  if (res.status === 500) {
    expect(await res.json()).toEqual({ error: 'This operation was aborted' });
    return;
  }
  expect([200, ...outageStatuses]).toContain(res.status);
}

describe('workspace skills.sh registry', () => {
  it('GET /workspaces/test-workspace/skills-sh/search returns results envelope', async () => {
    const res = await fetchApi('/api/workspaces/test-workspace/skills-sh/search?q=lint&limit=3');
    await expectOkOrOutage(res, [502, 503, 504]);
    if (res.status === 200) {
      const data: any = await res.json();
      expect(Array.isArray(data.skills)).toBe(true);
      expect(typeof data.count).toBe('number');
    }
  }, 30_000);

  it('GET /workspaces/test-workspace/skills-sh/popular returns an array', async () => {
    const res = await fetchApi('/api/workspaces/test-workspace/skills-sh/popular?limit=3');
    await expectOkOrOutage(res, [502, 503, 504]);
    if (res.status === 200) {
      const data: any = await res.json();
      // Shape varies — accept either an array or an object with `skills`.
      const skills = Array.isArray(data) ? data : data.skills;
      expect(Array.isArray(skills)).toBe(true);
    }
  }, 30_000);

  it('GET /workspaces/test-workspace/skills-sh/preview returns metadata for a known skill', async () => {
    const res = await fetchApi(
      '/api/workspaces/test-workspace/skills-sh/preview?owner=vercel-labs&repo=skills&path=find-skills',
    );
    await expectOkOrOutage(res, [400, 404, 502, 503, 504]);
    if (res.status === 200) {
      const data: any = await res.json();
      expect(typeof data.content).toBe('string');
      expect(data.content.length).toBeGreaterThan(0);
    }
  }, 30_000);
});
