import { DatabaseRepository } from './database_repository';
import { Subscription, Tables } from '../models/db/models';
import { logger } from '../helpers/logger';

const DAY = 24 * 60 * 60 * 1000;

/// Dopo la scadenza i dati di sync vengono conservati ancora per questo periodo
/// (solo avviso per ora: la cancellazione non è implementata).
export const DATA_RETENTION_DAYS = 31;

export interface SubscriptionStatus {
    active: boolean;
    status: 'active' | 'expired' | 'none';
    plan?: string;
    platform?: string;
    productId?: string;
    expiresAt?: number;
    daysLeft?: number;
    dataRetentionUntil?: number;
    autoRenew?: boolean;
    updatedAt?: number;
}

/// Calcola lo stato a partire dalla riga: funzione pura, testabile.
export function subscriptionStatusFor(
    sub: Subscription | null,
    now: number = Date.now()
): SubscriptionStatus {
    if (!sub || !sub.expiresat) return { active: false, status: 'none' };
    const expiresAt = Number(sub.expiresat);
    const active = expiresAt > now;
    return {
        active,
        status: active ? 'active' : 'expired',
        plan: sub.plan,
        platform: sub.platform,
        productId: sub.productid,
        expiresAt,
        daysLeft: Math.ceil((expiresAt - now) / DAY),
        dataRetentionUntil: expiresAt + DATA_RETENTION_DAYS * DAY,
        autoRenew: sub.autorenew,
        updatedAt: sub.updatedat,
    };
}

export class SubscriptionRepository {
    private static instance: SubscriptionRepository | null = null;

    static getInstance(): SubscriptionRepository {
        if (!this.instance) this.instance = new SubscriptionRepository();
        return this.instance;
    }

    static reset(): void {
        this.instance = null;
    }

    async get(realm: string, userId: string): Promise<Subscription | null> {
        const db = await DatabaseRepository.getInstance();
        const sql = `SELECT userid, platform, productid, plan, status, startsat,
                            expiresat, autorenew, originaltransactionid, environment, updatedat
                     FROM ${Tables.Subscription} WHERE userid = $1`;
        const row = await db.query(sql, [userId], { realm, singleResult: true });
        return (row as Subscription | null) ?? null;
    }

    async statusFor(realm: string, userId: string): Promise<SubscriptionStatus> {
        return subscriptionStatusFor(await this.get(realm, userId));
    }

    /// Salva l'esito di una verifica (upsert: una sottoscrizione per utente).
    async save(
        realm: string,
        userId: string,
        data: {
            platform: string;
            productId: string;
            plan: string;
            status: string;
            startAt: number;
            expiresAt: number;
            autoRenew: boolean;
            originalTransactionId?: string | null;
            environment?: string | null;
        }
    ): Promise<SubscriptionStatus> {
        const db = await DatabaseRepository.getInstance();
        const now = Date.now();
        const sql = `INSERT INTO ${Tables.Subscription}
            (userid, platform, productid, plan, status, startsat, expiresat, autorenew,
             originaltransactionid, environment, updatedat)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
            ON CONFLICT (userid) DO UPDATE SET
                platform = EXCLUDED.platform,
                productid = EXCLUDED.productid,
                plan = EXCLUDED.plan,
                status = EXCLUDED.status,
                startsat = EXCLUDED.startsat,
                expiresat = GREATEST(${Tables.Subscription}.expiresat, EXCLUDED.expiresat),
                autorenew = EXCLUDED.autorenew,
                originaltransactionid = EXCLUDED.originaltransactionid,
                environment = EXCLUDED.environment,
                updatedat = EXCLUDED.updatedat`;
        await db.query(
            sql,
            [
                userId,
                data.platform,
                data.productId,
                data.plan,
                data.status,
                data.startAt,
                data.expiresAt,
                data.autoRenew,
                data.originalTransactionId ?? null,
                data.environment ?? null,
                now,
            ],
            { realm }
        );
        logger.info(
            `Subscription salvata per ${userId}: ${data.platform}/${data.plan} fino a ${new Date(data.expiresAt).toISOString()}`
        );
        return this.statusFor(realm, userId);
    }
}
