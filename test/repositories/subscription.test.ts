import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { DatabaseRepository } from '../../src/repositories/database_repository';
import {
  SubscriptionRepository,
  subscriptionStatusFor,
  DATA_RETENTION_DAYS,
} from '../../src/repositories/subscription_repository';
import { generateJWTToken } from '../../src/middleware/authorization';
import { createTestUser, createTestClient, clearCreatedIds, getTestRealm } from '../fixtures';
import { createApp } from '../../src/main';
import { Subscription } from '../../src/models/db/models';

const TEST_REALM = getTestRealm();
const DAY = 24 * 60 * 60 * 1000;

describe('Sottoscrizione della sync', () => {
  const app = createApp();
  beforeAll(() => DatabaseRepository.reset());
  beforeEach(async () => clearCreatedIds());
  afterAll(() => {
    DatabaseRepository.reset();
    SubscriptionRepository.reset();
  });

  test('stato attivo, giorni rimasti e finestra di conservazione', () => {
    const now = 1_700_000_000_000;
    const sub = new Subscription({} as never);
    sub.expiresat = now + 5 * DAY;
    sub.plan = 'monthly';
    sub.platform = 'ios';
    sub.productid = 'babibooks.sync.monthly';
    sub.autorenew = true;

    const status = subscriptionStatusFor(sub, now);
    expect(status.active).toBe(true);
    expect(status.daysLeft).toBe(5);
    expect(status.dataRetentionUntil).toBe(now + 5 * DAY + DATA_RETENTION_DAYS * DAY);
  });

  test('scaduta: non attiva ma dice quando i dati verranno eliminati', () => {
    const now = 1_700_000_000_000;
    const sub = new Subscription({} as never);
    sub.expiresat = now - 2 * DAY;
    sub.plan = 'annual';
    sub.platform = 'android';

    const status = subscriptionStatusFor(sub, now);
    expect(status.active).toBe(false);
    expect(status.status).toBe('expired');
    expect(status.daysLeft).toBe(-2);
    expect(status.dataRetentionUntil).toBe(now - 2 * DAY + DATA_RETENTION_DAYS * DAY);
  });

  test('nessuna sottoscrizione', () => {
    expect(subscriptionStatusFor(null).active).toBe(false);
    expect(subscriptionStatusFor(null).status).toBe('none');
  });

  test('GET /subscription senza abbonamento risponde none', async () => {
    const user = await createTestUser();
    const client = await createTestClient(user.id);
    const token = { token: generateJWTToken(user.id, user.email) };

    const res = await request(app)
      .get(`/subscription/${TEST_REALM}/${client.clientid}`)
      .set('Authorization', `Bearer ${token.token}`);
    expect(res.status).toBe(200);
    expect(res.body.active).toBe(false);
    expect(res.body.status).toBe('none');
  });

  test('verify senza chiavi store risponde 503 (niente abbonamenti falsi)', async () => {
    const user = await createTestUser();
    const client = await createTestClient(user.id);
    const token = { token: generateJWTToken(user.id, user.email) };

    const res = await request(app)
      .post(`/subscription/${TEST_REALM}/${client.clientid}/verify`)
      .set('Authorization', `Bearer ${token.token}`)
      .send({ platform: 'ios', productId: 'babibooks.sync.monthly', receipt: 'x' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('verification-not-configured');
  });

  test('verify in modalità fake salva il diritto e GET lo restituisce', async () => {
    const user = await createTestUser();
    const client = await createTestClient(user.id);
    const token = { token: generateJWTToken(user.id, user.email) };
    const previous = process.env.IAP_VERIFY_MODE;
    process.env.IAP_VERIFY_MODE = 'fake';
    delete process.env.NODE_ENV;
    try {
      const verify = await request(app)
        .post(`/subscription/${TEST_REALM}/${client.clientid}/verify`)
        .set('Authorization', `Bearer ${token.token}`)
        .send({ platform: 'android', productId: 'babibooks.sync.annual', receipt: 'fake' });
      expect(verify.status).toBe(200);
      expect(verify.body.active).toBe(true);
      expect(verify.body.plan).toBe('annual');
      expect(verify.body.platform).toBe('android');

      const status = await request(app)
        .get(`/subscription/${TEST_REALM}/${client.clientid}`)
        .set('Authorization', `Bearer ${token.token}`);
      expect(status.status).toBe(200);
      expect(status.body.active).toBe(true);
      expect(status.body.plan).toBe('annual');
      expect(status.body.expiresAt).toBeGreaterThan(Date.now());
    } finally {
      if (previous === undefined) delete process.env.IAP_VERIFY_MODE;
      else process.env.IAP_VERIFY_MODE = previous;
    }
  });
});
