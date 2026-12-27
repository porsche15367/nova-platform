import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetInfra } from './setup';
import { createApp } from '../src/main';
import { seedDemo } from '../src/seed';
import { DB } from '../src/common/tokens';
import type { Db } from '../src/database/db';
import { resetEnvForTests } from '../src/config/env';
import { sniffFileType } from '../src/attachments/file-types';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(8)]);

describe('upload contents', () => {
  it('reads the real type from the first bytes', () => {
    expect(sniffFileType(Buffer.from('%PDF-1.7\n...'))).toBe('application/pdf');
    expect(sniffFileType(Buffer.concat([Buffer.from('\n\n'), Buffer.from('%PDF-1.4')]))).toBe(
      'application/pdf',
    );
    expect(sniffFileType(PNG)).toBe('image/png');
    expect(sniffFileType(JPEG)).toBe('image/jpeg');
    expect(sniffFileType(WEBP)).toBe('image/webp');
    expect(sniffFileType(HEIC)).toBe('image/heic');
    expect(sniffFileType(Buffer.from('<html><script>alert(1)</script>'))).toBeNull();
    expect(sniffFileType(Buffer.from('MZ\x90\x00'))).toBeNull();
    expect(sniffFileType(Buffer.alloc(0))).toBeNull();
  });
});

let app: INestApplication;
let password: string;

async function signIn(email: string) {
  const ag = request.agent(app.getHttpServer());
  expect((await ag.post('/api/auth/login').send({ email, password })).status).toBe(200);
  return ag;
}

beforeAll(async () => {
  await resetInfra();
  process.env.RATE_LIMIT_PER_MINUTE = '40';
  resetEnvForTests();
  app = await createApp();
  await app.init();
  password = 'edge-pass-1';
  await seedDemo(app.get<Db>(DB), password);
});

afterAll(async () => {
  delete process.env.RATE_LIMIT_PER_MINUTE;
  resetEnvForTests();
  await app?.close();
});

describe('the API edge', () => {
  it('refuses a file whose contents are not what it claims, and stores a real one under its real type', async () => {
    const karim = await signIn('karim@nova.test');
    const fake = await karim
      .post('/api/attachments')
      .attach('file', Buffer.from('<html><script>alert(1)</script></html>'), {
        filename: 'page.jpg',
        contentType: 'image/jpeg',
      });
    expect(fake.status).toBe(400);
    // Labelled JPEG by the phone, really a PNG: kept, as a PNG.
    const real = await karim
      .post('/api/attachments')
      .attach('file', PNG, { filename: 'page.jpg', contentType: 'image/jpeg' });
    expect(real.status, JSON.stringify(real.body)).toBe(201);
  });

  it('limits requests per sign-in, changes more tightly than reads, and never the health check', async () => {
    const mona = await signIn('mona@nova.test');
    let last = 0;
    for (let i = 0; i < 40; i++) last = (await mona.get('/api/auth/me')).status;
    expect(last).toBe(200);
    const over = await mona.get('/api/auth/me');
    expect(over.status).toBe(429);
    expect(over.body.code).toBe('TOO_MANY_REQUESTS');
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    // Another sign-in has its own count.
    expect((await (await signIn('omar@nova.test')).get('/api/auth/me')).status).toBe(200);
    // Changes: a fifth of the limit (8 a minute here).
    const tarek = await signIn('tarek@nova.test');
    const codes: number[] = [];
    for (let i = 0; i < 9; i++)
      codes.push((await tarek.put('/api/auth/preferences').send({ theme: 'dark' })).status);
    expect(codes.slice(0, 8).every((c) => c !== 429)).toBe(true);
    expect(codes[8]).toBe(429);
    for (let i = 0; i < 50; i++)
      expect((await request(app.getHttpServer()).get('/api/health')).status).toBe(200);
  });
});
