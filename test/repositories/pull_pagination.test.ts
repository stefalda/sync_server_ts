import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { DatabaseRepository } from '../../src/repositories/database_repository';
import { SyncRepository } from '../../src/repositories/sync_repository';
import { UserRepository } from '../../src/repositories/user_repository';
import {
  createTestUser, createTestClient, createTestSyncData, createTestData,
  clearCreatedIds, getTestRealm,
} from '../fixtures';
import { SyncDataRequest } from '../../src/models/api/sync_data';

const TEST_REALM = getTestRealm();

function pullRequest(
  clientId: string,
  extra: Partial<SyncDataRequest> = {},
): SyncDataRequest {
  return {
    clientId,
    lastSync: 0,
    isPartial: 0,
    changes: [],
    ...extra,
  };
}

describe('Pull paginato (librerie grandi)', () => {
  beforeAll(() => {
    DatabaseRepository.reset();
  });

  beforeEach(async () => {
    await clearCreatedIds();
  });

  afterAll(() => {
    DatabaseRepository.reset();
    SyncRepository.reset();
    UserRepository.reset();
  });

  /** Crea `count` modifiche (sync_data + data) e restituisce i rowguid. */
  async function seedChanges(
    userId: string,
    clientId: string,
    count: number,
    payloadSize = 10,
  ): Promise<string[]> {
    const guids: string[] = [];
    for (let i = 0; i < count; i++) {
      const { rowguid } = await createTestSyncData(userId, clientId, {
        tablename: 'notes',
        operation: 'U',
      });
      await createTestData(rowguid, { text: 'x'.repeat(payloadSize), index: i });
      guids.push(rowguid);
    }
    return guids;
  }

  test('senza limit restituisce tutto (compatibilità con le app installate)', async () => {
    const user = await createTestUser();
    const client = await createTestClient(user.id);
    const guids = await seedChanges(user.id, client.clientid, 5);

    const result = await SyncRepository.getInstance().pull(
      TEST_REALM,
      pullRequest(client.clientid),
    );

    expect(result.data.length).toBe(5);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBe(0);
    expect(result.data.map((d) => d.rowguid).sort()).toEqual(guids.sort());
  });

  test('pagine da 2: nessuna riga persa o duplicata e lock non auto-bloccante', async () => {
    const user = await createTestUser();
    const client = await createTestClient(user.id);
    const guids = await seedChanges(user.id, client.clientid, 5);
    const repo = SyncRepository.getInstance();

    // Pagina 1: acquisisce il lock.
    const page1 = await repo.pull(TEST_REALM, pullRequest(client.clientid, { limit: 2 }));
    expect(page1.data.length).toBe(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeGreaterThan(0);

    // Pagina 2: il lock è già di questo client, non deve lanciare
    // "The user is already syncing from this client".
    const page2 = await repo.pull(
      TEST_REALM,
      pullRequest(client.clientid, { limit: 2, cursor: page1.nextCursor }),
    );
    expect(page2.data.length).toBe(2);
    expect(page2.hasMore).toBe(true);
    expect(page2.nextCursor).toBeGreaterThan(page1.nextCursor);

    // Pagina 3: ultima.
    const page3 = await repo.pull(
      TEST_REALM,
      pullRequest(client.clientid, { limit: 2, cursor: page2.nextCursor }),
    );
    expect(page3.data.length).toBe(1);
    expect(page3.hasMore).toBe(false);

    const seen = [...page1.data, ...page2.data, ...page3.data].map((d) => d.rowguid);
    expect(seen.length).toBe(5);
    expect(new Set(seen).size).toBe(5);
    expect(seen.sort()).toEqual(guids.sort());

    // I rowData arrivano solo nelle pagine che li contengono.
    for (const change of [...page1.data, ...page2.data, ...page3.data]) {
      expect(change.rowData).toBeTruthy();
    }
  });

  test('la pagina si ferma anche per dimensione (maxBytes)', async () => {
    const user = await createTestUser();
    const client = await createTestClient(user.id);
    // 3 modifiche da ~2 KB ciascuna
    await seedChanges(user.id, client.clientid, 3, 2000);
    const repo = SyncRepository.getInstance();

    const page = await repo.pull(
      TEST_REALM,
      pullRequest(client.clientid, { limit: 10, maxBytes: 2500 }),
    );

    expect(page.data.length).toBe(1);
    expect(page.hasMore).toBe(true);
  });

  test('una singola riga più grande di maxBytes viaggia da sola', async () => {
    const user = await createTestUser();
    const client = await createTestClient(user.id);
    await seedChanges(user.id, client.clientid, 1, 5000);
    const repo = SyncRepository.getInstance();

    const page = await repo.pull(
      TEST_REALM,
      pullRequest(client.clientid, { limit: 10, maxBytes: 100 }),
    );

    expect(page.data.length).toBe(1);
    expect(page.hasMore).toBe(false);
  });

  test('outdatedRowsGuid resta corretto anche con le pagine', async () => {
    const user = await createTestUser();
    const client = await createTestClient(user.id);
    const guids = await seedChanges(user.id, client.clientid, 3);
    const repo = SyncRepository.getInstance();

    // Il client dichiara una modifica più VECCHIA di quella del server per
    // `guids[0]`: il server risponde che la riga del client è outdated.
    const page = await repo.pull(
      TEST_REALM,
      pullRequest(client.clientid, {
        limit: 1,
        changes: [
          {
            operation: 'U',
            rowguid: guids[0],
            tablename: 'notes',
            clientdate: Date.now() - 60_000,
            rowData: {},
          },
        ],
      }),
    );

    expect(page.outdatedRowsGuid).toContain(guids[0]);
    // La modifica del server resta nella pagina (il client la importerà).
    expect(page.data.map((d) => d.rowguid)).toContain(guids[0]);
  });

  test('una modifica del client più recente vince e non torna indietro', async () => {
    const user = await createTestUser();
    const client = await createTestClient(user.id);
    const guids = await seedChanges(user.id, client.clientid, 2);
    const repo = SyncRepository.getInstance();

    const page = await repo.pull(
      TEST_REALM,
      pullRequest(client.clientid, {
        limit: 10,
        changes: [
          {
            operation: 'U',
            rowguid: guids[0],
            tablename: 'notes',
            clientdate: Date.now() + 60_000,
            rowData: {},
          },
        ],
      }),
    );

    expect(page.outdatedRowsGuid).not.toContain(guids[0]);
    // Il server rimuove la propria versione: la push del client prevarrà.
    expect(page.data.map((d) => d.rowguid)).not.toContain(guids[0]);
  });
});
