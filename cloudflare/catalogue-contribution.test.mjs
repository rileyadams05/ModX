import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './src/index.js';

const env = { MODX_BRIDGE_TOKEN: 'bridge-test', GITHUB_TOKEN: 'github-test', GITHUB_OWNER: 'example', GITHUB_REPO: 'ModX', GITHUB_BRANCH: 'main' };
const examples = [
  { category: 'official_pc_port', gameName: 'Official Game', services: ['Steam'] },
  { category: 'unofficial_pc_port', gameName: 'Fan Port', services: [], unofficialPortSource: 'Fan project' },
  { category: 'nxe', gameName: 'NXE Game', nxeTargets: ['Series X/S'], nxeEmulators: ['Example emulator'] },
  { category: 'ps5', gameName: 'PS5 Game', ps5ContentType: 'cheats_and_mods', ps5GameVersion: '1.00' },
];

for (const example of examples) {
  test(`creates a review request for ${example.category}`, async () => {
    const originalFetch = globalThis.fetch;
    let saved;
    globalThis.fetch = async (url, options = {}) => {
      const path = String(url);
      if (path.endsWith('/git/ref/heads/main')) return Response.json({ object: { sha: 'base-sha' } });
      if (path.endsWith('/git/refs')) return Response.json({});
      if (path.includes('/contents/')) {
        saved = JSON.parse(atob(JSON.parse(options.body).content));
        return Response.json({});
      }
      if (path.endsWith('/pulls')) return Response.json({ html_url: 'https://github.com/example/ModX/pull/1', number: 1 });
      throw new Error(`Unexpected GitHub request: ${path}`);
    };
    try {
      const response = await worker.fetch(new Request('https://modx.example/community/catalogue/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ModX-Bridge': env.MODX_BRIDGE_TOKEN },
        body: JSON.stringify({ ...example, contributor: { login: 'tester', id: 1 } }),
      }), env);
      assert.equal(response.status, 201);
      assert.equal(saved.category, example.category);
      assert.equal(saved.gameName, example.gameName);
      assert.equal(saved.reviewStatus, 'pending');
      if (example.category === 'ps5') assert.equal(saved.ps5GameVersion, '1.00');
      if (example.category === 'unofficial_pc_port') assert.equal(saved.unofficialPortSource, 'Fan project');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}
