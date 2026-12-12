/**
 * The login and consent pages name the blyg and its address (Venkat, session 97):
 * an owner of several blygs, sent by a client asking for access, must be able to
 * tell which one is asking. The title is the owner's own setting, but it is still
 * escaped. Driver: the real Worker at a /blyg mount.
 */
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { makeApp } from '../src/index.ts';

const base = 'https://blyg-identity.example.test';
const navigation = { accept: 'text/html,application/xhtml+xml', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

async function fixture() {
  const app = makeApp('/blyg');
  const ip = 'fd00:' + crypto.randomUUID().replaceAll('-', '').match(/.{4}/g)!.slice(0, 7).join(':');
  const request = async (path: string, init: RequestInit = {}) => {
    const req = new Request(new URL(path, base), { redirect: 'manual', ...init });
    req.headers.set('CF-Connecting-IP', ip);
    const ctx = createExecutionContext(), response = await app.fetch(req, env, ctx);
    await waitOnExecutionContext(ctx); return response;
  };
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('site_title', 'Cross-Site Test Blyg') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  const loggedIn = await request('/blyg/studio/login', { method: 'POST', body: new URLSearchParams({ password: env.OWNER_PASSWORD }) });
  expect(loggedIn.status).toBe(302);
  const cookie = loggedIn.headers.get('set-cookie')!.split(';')[0];
  const registered = await request('/blyg/studio/auth/oauth2/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    client_name: 'coauthor', redirect_uris: ['https://agent.example.test/callback'], grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'], token_endpoint_auth_method: 'client_secret_basic', scope: 'offline_access owner:read owner:draft',
  }) });
  expect(registered.status).toBe(201);
  const { client_id } = await registered.json() as { client_id: string };
  const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('v'.repeat(43)))))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const authorize = '/blyg/studio/auth/oauth2/authorize?' + new URLSearchParams({
    response_type: 'code', client_id, redirect_uri: 'https://agent.example.test/callback', scope: 'offline_access owner:read owner:draft',
    state: 'st', code_challenge: challenge, code_challenge_method: 'S256', resource: base + '/blyg/api',
  });
  return { request, cookie, authorize };
}

it('the login and consent pages name the blyg and its address', async () => {
  const f = await fixture();
  const signedOut = await f.request('/blyg/studio/login', { headers: navigation });
  const login = await signedOut.text();
  expect(login).toContain('<h1>Cross-Site Test Blyg</h1>');
  expect(login).toContain('blyg-identity.example.test/blyg/');
  expect(login).toContain('<title>blyg studio — Cross-Site Test Blyg — login</title>');

  const consent = await (await f.request(f.authorize, { headers: { cookie: f.cookie, ...navigation, 'sec-fetch-site': 'same-origin' } })).text();
  expect(consent).toContain('<strong>Cross-Site Test Blyg</strong> (blyg-identity.example.test/blyg/)');
});

it('a blyg title is escaped on both pages', async () => {
  const f = await fixture();
  await env.DB.prepare("UPDATE settings SET value = '<img src=x onerror=alert(1)>' WHERE key = 'site_title'").run();
  const login = await (await f.request('/blyg/studio/login', { headers: navigation })).text();
  const consent = await (await f.request(f.authorize, { headers: { cookie: f.cookie, ...navigation, 'sec-fetch-site': 'same-origin' } })).text();
  for (const html of [login, consent]) {
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  }
});
