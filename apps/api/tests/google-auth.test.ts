import './setup';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app';

const app = createApp();

test('google sign-in reports a clear message while it is not configured', async () => {
  const response = await request(app)
    .post('/api/auth/google')
    .send({ credential: 'a'.repeat(60) });

  assert.equal(response.status, 400);
  assert.match(response.body.error.message, /جوجل/);
});

test('public auth config exposes the google client id field', async () => {
  const response = await request(app).get('/api/auth/config');

  assert.equal(response.status, 200);
  assert.equal(typeof response.body.googleClientId, 'string');
});
