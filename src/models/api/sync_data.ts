export interface SyncDataRequest {
    clientId: string;
    lastSync: number,
    isPartial: number,
    changes: Array<SyncData>,
    // Paginazione del pull, tutte opzionali: senza `limit` la risposta è quella
    // storica (tutte le modifiche in un colpo), così le app già installate
    // continuano a funzionare.
    limit?: number,
    maxBytes?: number,
    cursor?: number
}

export interface SyncData {
    operation: string;
    rowguid: string;
    tablename: string;
    clientdate: number;
    serverdate?: number;
    clientid?: string;
    rowData: any;
}

export class SyncDataPullResponse {
    lastSync = 0;
    outdatedRowsGuid: Array<string> = [];
    data: Array<SyncData> = [];
    // Paginazione: `hasMore` true significa che il client deve richiedere la
    // pagina successiva passando `cursor = nextCursor`.
    hasMore = false;
    nextCursor = 0;

    constructor(public clientId: string) { }
}


export class SyncDataPushResponse {
    constructor(public lastSync: number) { }
}