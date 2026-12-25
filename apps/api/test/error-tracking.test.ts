/** Unexpected errors are reported with ids only; refusals are not reported. */
import { Controller, Get, NotFoundException } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { resetEnvForTests } from '../src/config/env';
import { startErrorTracking } from '../src/errors/error-tracking';
import { ErrorsFilter } from '../src/errors/errors.filter';

// Put together here, so the source lines Sentry attaches to a stack don't contain them.
const CLIENT = { name: ['Mona', 'Adel'].join(' '), phone: ['0100', '1234567'].join('') };
const COOKIE = ['secret', 'token'].join('-');

@Controller('t')
class Boom {
  @Get('broken')
  broken() {
    throw new Error(`Failed query: select 1\nparams: ${CLIENT.name},${CLIENT.phone}`);
  }
  @Get('missing')
  missing() {
    throw new NotFoundException('No such lead');
  }
}

let app: INestApplication;
/** Exactly what would leave for Sentry. */
const sent: string[] = [];
const errors = () => sent.filter((x) => x.includes('"exception"'));

beforeAll(async () => {
  process.env.DATABASE_URL ??= 'postgres://nova:nova@localhost:5432/nova_test';
  process.env.SENTRY_DSN = 'https://key@errors.invalid/1';
  resetEnvForTests();
  startErrorTracking('api', {
    transport: () => ({
      send: async (envelope) => {
        sent.push(JSON.stringify(envelope));
        return {};
      },
      flush: async () => true,
    }),
  });
  const m = await Test.createTestingModule({ controllers: [Boom] }).compile();
  app = m.createNestApplication({ logger: false });
  app.useGlobalFilters(new ErrorsFilter(app.get(HttpAdapterHost).httpAdapter));
  await app.init();
});
afterAll(async () => {
  await app?.close();
  await Sentry.close();
  delete process.env.SENTRY_DSN;
  resetEnvForTests();
});

it('reports a crash without the client in it', async () => {
  await request(app.getHttpServer())
    .get(`/t/broken?q=${CLIENT.phone}`)
    .set('cookie', `nova_session=${COOKIE}`)
    .expect(500);
  await Sentry.flush(1000);
  expect(errors()).toHaveLength(1);
  expect(errors()[0]).toContain('Failed query: select 1 [values removed]');
  expect(errors()[0]).toContain('"route":"/t/broken"');
  expect(errors()[0]).toContain('"service":"api"');
  for (const secret of [CLIENT.name, CLIENT.phone, COOKIE]) expect(sent.join()).not.toContain(secret);
});

it('does not report a refusal', async () => {
  await request(app.getHttpServer()).get('/t/missing').expect(404);
  await Sentry.flush(1000);
  expect(errors()).toHaveLength(1);
});
