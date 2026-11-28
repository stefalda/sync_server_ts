export class Tables {
    static User = "users";
    static UserToken = "user_tokens";
    static UserClient = "user_clients";
    static Data = "data";
    static SyncData = "sync_data";
    static UserPin = "users_pin";
    static Subscription = "subscriptions";

}

/// Sottoscrizione della sync, una per utente (l'ultima verificata).
/// Il diritto è legato all'utente, non al device: un acquisto fatto su iOS vale
/// anche su Android (la verifica della ricevuta resta lato server).
export class Subscription {
    userid?: string;
    platform?: string;      // "ios" | "android"
    productid?: string;     // id prodotto dello store
    plan?: string;          // "monthly" | "annual"
    status?: string;        // "active" | "expired" | "canceled"
    startsat?: number;
    expiresat?: number;
    autorenew?: boolean;
    originaltransactionid?: string | null;
    environment?: string;   // "production" | "sandbox"
    updatedat?: number;
}

export class UserToken {
    clientid?: string;
    token?: string;
    refreshtoken?: string;
    lastrefresh?: number;
}

export class User {
    id?: string;
    name?: string;
    email?: string;
    password?: string;
    salt?: string;
    language?: string;
}

export class UserClient {
    id?: number;
    clientid?: string;
    userid?: string;
    clientdetails?: ClientDetails;
    lastsync?: number;
    syncing?: number | null;
    schemaversion?: number | null;
}

export class UserPin {
    userid?: string;
    pin?: string;
    created?: number;
}

export interface Data {
    rowguid: string;
    json: string;
}

export interface ClientDetails {
    name: string;
    systemName: string;
    systemVersion: string;
    model: string;
}
