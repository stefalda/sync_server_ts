import { logger } from '../helpers/logger';

/// Esito di una verifica di acquisto in-app, normalizzato tra iOS e Android.
export interface VerifiedPurchase {
    platform: 'ios' | 'android';
    productId: string;
    plan: 'monthly' | 'annual';
    startAt: number;
    expiresAt: number;
    autoRenew: boolean;
    originalTransactionId?: string | null;
    environment?: string | null;
}

export class VerificationNotConfiguredError extends Error { }
export class VerificationFailedError extends Error { }

const MONTH = 30 * 24 * 60 * 60 * 1000;
const YEAR = 365 * 24 * 60 * 60 * 1000;

export function planForProduct(productId: string): 'monthly' | 'annual' {
    return /annual|yearly|year/i.test(productId) ? 'annual' : 'monthly';
}

/**
 * Verifica server-side della ricevuta.
 *
 * Il diritto non si fida del client: qui si chiede allo store se l'acquisto è
 * valido e se ne ricava la scadenza. Configurazione richiesta in produzione:
 *
 *  - iOS: `APPSTORE_ISSUER_ID`, `APPSTORE_KEY_ID`, `APPSTORE_PRIVATE_KEY` (contenuto
 *    del .p8). Si chiama l'App Store Server API
 *    (GET https://api.storekit.itunes.apple.com/inApps/v1/subscriptions/{originalTransactionId})
 *    con un JWT ES256 firmato con la chiave.
 *  - Android: `PLAY_SERVICE_ACCOUNT_JSON` (service account con accesso Play Console)
 *    e si chiama purchases.subscriptionsv2.get sul purchaseToken.
 *
 * Finché le chiavi non ci sono la verifica risponde "non configurata" (503): è
 * voluto, meglio nessun abbonamento che abbonamenti falsi.
 */
export async function verifyPurchase(
    platform: string,
    productId: string,
    payload: string
): Promise<VerifiedPurchase> {
    const mode = process.env.IAP_VERIFY_MODE ?? '';
    const allowFake =
        process.env.NODE_ENV !== 'production' || process.env.IAP_ALLOW_FAKE === '1';

    // Modalità di sviluppo/test: non produce diritti reali, ma permette di
    // verificare tutto il flusso (DB, gating, avvisi, pagina admin).
    if (mode === 'fake' && allowFake) {
        const now = Date.now();
        const plan = planForProduct(productId);
        logger.info(`[IAP] verifica FAKE per ${platform}/${productId}`);
        return {
            platform: platform === 'ios' ? 'ios' : 'android',
            productId,
            plan,
            startAt: now,
            expiresAt: now + (plan === 'annual' ? YEAR : MONTH),
            autoRenew: true,
            originalTransactionId: null,
            environment: 'fake',
        };
    }

    if (platform === 'ios') {
        if (!process.env.APPSTORE_ISSUER_ID || !process.env.APPSTORE_KEY_ID || !process.env.APPSTORE_PRIVATE_KEY) {
            throw new VerificationNotConfiguredError(
                'App Store Server API non configurata (APPSTORE_ISSUER_ID/KEY_ID/PRIVATE_KEY)'
            );
        }
        // TODO(IAP): chiamare l'App Store Server API e mappare la risposta.
        throw new VerificationNotConfiguredError('Verifica App Store non ancora implementata');
    }
    if (platform === 'android') {
        if (!process.env.PLAY_SERVICE_ACCOUNT_JSON) {
            throw new VerificationNotConfiguredError(
                'Google Play Developer API non configurata (PLAY_SERVICE_ACCOUNT_JSON)'
            );
        }
        // TODO(IAP): purchases.subscriptionsv2.get con il purchaseToken.
        throw new VerificationNotConfiguredError('Verifica Google Play non ancora implementata');
    }
    throw new VerificationFailedError(`Piattaforma non supportata: ${platform} (${payload.length} byte)`);
}
