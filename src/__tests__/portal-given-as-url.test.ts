/**
 * A portal given as a URL, and the link of a fetched record (#129).
 *
 * `domain` is documented as a host. A caller that pastes the portal's address instead used to get
 * `getaddrinfo ENOTFOUND https`; the host is now read out of it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleFetchTool, handleSocrataTool } from '../tools/socrata-tools.js';
import { ErrorCode } from '../utils/mcp-errors.js';
import { loopbackPortals, type LoopbackPortals } from './loopback-portals.js';
import { misclassifyingWordsIn } from './misclassifying-words.js';

const HOST = 'data.portal.example';
const ROW = 'row-ab12.cd34~ef56';

let portals: LoopbackPortals;
beforeAll(async () => {
  portals = await loopbackPortals();
});
afterAll(() => portals.close());
beforeEach(() => {
  portals.reset();
  portals.answer = (url) => ({ body: url.includes('/api/views/') ? { name: 'A dataset', columns: [] } : [{ ':id': ROW, count: '1' }] });
  vi.stubEnv('DATA_PORTAL_URL', 'https://data.default.example');
});
afterEach(() => vi.unstubAllEnvs());

const hostsCalled = () => [...new Set(portals.seen.map(({ url }) => new URL(url).host))];
const bodyOf = (reply: { content: { text: string }[] }) => JSON.parse(reply.content[0].text);

describe('domain given as a URL', () => {
  const given = [
    HOST,
    `https://${HOST}`,
    `http://${HOST}`,
    `HTTPS://${HOST}/`,
    `${HOST}/`,
    ` ${HOST} `,
    'Data.Portal.Example',
    `https://${HOST}/Transportation/A-dataset/abcd-1234/about_data`,
    `https://${HOST}?q=x#top`
  ];
  for (const domain of given) {
    it(`"${domain}" reaches the portal it names, over https`, async () => {
      for (const type of ['metadata', 'metrics', 'query'] as const) {
        await handleSocrataTool({ type, domain, dataset_id: 'abcd-1234', limit: 1 });
      }
      expect(hostsCalled()).toEqual([HOST]);
      expect(portals.seen.every(({ url }) => url.startsWith(`https://${HOST}/`) && !url.slice(8).includes('//'))).toBe(true);
    });
  }

  it('the alias "portal" is read the same way', async () => {
    await handleSocrataTool({ type: 'metadata', portal: `https://${HOST}/`, dataset_id: 'abcd-1234' });
    expect(hostsCalled()).toEqual([HOST]);
  });

  it('a port is kept', async () => {
    await handleSocrataTool({ type: 'metadata', domain: `https://${HOST}:8443/x`, dataset_id: 'abcd-1234' });
    expect(hostsCalled()).toEqual([`${HOST}:8443`]);
  });

  it.each(['https://', '/', 'New York City', 'https://New York City/'])(
    'text that holds no host is refused, and the default portal is not called in its place: "%s"',
    async (domain) => {
      const refusal = await handleSocrataTool({ type: 'metadata', domain, dataset_id: 'abcd-1234' }).catch((e) => e);
      expect(refusal).toMatchObject({ code: ErrorCode.InvalidParams });
      expect(refusal.message).toContain('Pass "domain" with the host');
      expect(misclassifyingWordsIn(refusal.message)).toEqual([]);
      expect(portals.seen).toEqual([]);
    }
  );
});

describe('fetch', () => {
  it.each([
    [`dataset:https://${HOST}:abcd-1234`, 'metadata'],
    [`record:https://${HOST}:abcd-1234:${ROW}`, 'a row']
  ])('an identifier whose portal carries a scheme is read: %s', async (id) => {
    await handleFetchTool({ id });
    expect(hostsCalled()).toEqual([HOST]);
  });

  it('a record carries a full link to its dataset, which fetch reads back as the same record', async () => {
    const first = bodyOf(await handleFetchTool({ id: `record:${HOST}:abcd-1234:${ROW}` }));
    expect(first.url).toBe(`https://${HOST}/dataset/abcd-1234?row_id=${encodeURIComponent(ROW)}`);

    const again = bodyOf(await handleFetchTool({ id: first.url }));
    expect(again.text).toBe(first.text);
    expect(again.url).toBe(first.url);
  });

  it('a row id with a reserved character survives the link', async () => {
    const { url } = bodyOf(await handleFetchTool({ id: `record:${HOST}:abcd-1234:a&b=c` }));
    expect(new URL(url).searchParams.get('row_id')).toBe('a&b=c');
  });
});
