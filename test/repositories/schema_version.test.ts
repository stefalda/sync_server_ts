import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { DatabaseRepository } from '../../src/repositories/database_repository';
import { SyncRepository } from '../../src/repositories/sync_repository';
import { UserRepository } from '../../src/repositories/user_repository';
import { createTestUser, createTestClient, clearCreatedIds, getTestRealm } from '../fixtures';
import { SyncDataRequest } from '../../src/models/api/sync_data';

const TEST_REALM = getTestRealm();

function pullRequest(clientId: string, schemaVersion?: number): SyncDataRequest {
  return {
    clientId,
    lastSync: 0,
    isPartial: 0,
    changes: [],
    ...(schemaVersion != null ? { schemaVersion } : {}),
  };
}

describe('Handshake di versione dello schema', () => {
  beforeAll(() => DatabaseRepository.reset());
  beforeEach(async () => clearCreatedIds());
  afterAll(() => {
    DatabaseRepository.reset();
    SyncRepository.reset();
    UserRepository.reset();
  });

  test('il pull restituisce la versione più alta tra i device', async () => {
    const user = await createTestUser();
    const clientA = await createTestClient(user.id);
    const clientB = await createTestClient(user.id);
    const repo = SyncRepository.getInstance();

    // Il device nuovo (schema 15) sincronizza per primo.
    const pullA = await repo.pull(TEST_REALM, pullRequest(clientA.clientid, 15));
    expect(pullA.maxSchemaVersion).toBe(15);

    // Il device vecchio (schema 13) vede 15 e deve fermarsi.
    const pullB = await repo.pull(TEST_REALM, pullRequest(clientB.clientid, 13));
    expect(pullB.maxSchemaVersion).toBe(15);
  });

  test('senza schemaVersion la risposta resta compatibile (0 per un utente nuovo)', async () => {
    const user = await createTestUser();
    const client = await createTestClient(user.id);
    const repo = SyncRepository.getInstance();

    const pull = await repo.pull(TEST_REALM, pullRequest(client.clientid));
    expect(pull.maxSchemaVersion).toBe(0);
  });
});
