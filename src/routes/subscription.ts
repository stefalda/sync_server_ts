import { Request, Response, Router } from 'express';
import { logger } from '../helpers/logger';
import { checkToken } from '../middleware/authorization';
import { UserRepository } from '../repositories/user_repository';
import { SubscriptionRepository } from '../repositories/subscription_repository';
import {
    VerificationFailedError,
    VerificationNotConfiguredError,
    verifyPurchase,
} from '../subscription/verifier';

const router = Router();

async function userIdForClient(realm: string, clientid: string): Promise<string | null> {
    const userClient = await UserRepository.getInstance().getUserClient(realm, clientid);
    return userClient?.userid ?? null;
}

/**
 * Stato della sottoscrizione per l'utente del client.
 * Il diritto è per utente: vale su iOS come su Android.
 */
router.get('/subscription/:realm/:clientid', checkToken, async (req: Request, res: Response) => {
    try {
        const { realm, clientid } = req.params;
        const userid = await userIdForClient(realm, clientid);
        if (!userid) return res.status(404).json({ error: 'Client id not found' });
        const status = await SubscriptionRepository.getInstance().statusFor(realm, userid);
        res.json(status);
    } catch (err) {
        logger.error(err);
        res.status(500).json({ error: (err as Error).message });
    }
});

/**
 * Verifica una ricevuta di acquisto (StoreKit / Play Billing) e salva il
 * diritto. Senza chiavi dello store configurate risponde 503: meglio nessun
 * abbonamento che abbonamenti falsi.
 */
router.post(
    '/subscription/:realm/:clientid/verify',
    checkToken,
    async (req: Request, res: Response) => {
        try {
            const { realm, clientid } = req.params;
            const { platform, productId, receipt } = (req.body ?? {}) as {
                platform?: string;
                productId?: string;
                receipt?: string;
            };
            if (!platform || !productId || !receipt) {
                return res.status(400).json({ error: 'platform, productId e receipt sono obbligatori' });
            }
            const userid = await userIdForClient(realm, clientid);
            if (!userid) return res.status(404).json({ error: 'Client id not found' });

            const verified = await verifyPurchase(platform, productId, receipt);
            const status = await SubscriptionRepository.getInstance().save(realm, userid, {
                platform: verified.platform,
                productId: verified.productId,
                plan: verified.plan,
                status: 'active',
                startAt: verified.startAt,
                expiresAt: verified.expiresAt,
                autoRenew: verified.autoRenew,
                originalTransactionId: verified.originalTransactionId ?? null,
                environment: verified.environment ?? null,
            });
            res.json(status);
        } catch (err) {
            if (err instanceof VerificationNotConfiguredError) {
                logger.warn(`[IAP] ${err.message}`);
                return res.status(503).json({ error: err.message, code: 'verification-not-configured' });
            }
            if (err instanceof VerificationFailedError) {
                return res.status(400).json({ error: err.message, code: 'verification-failed' });
            }
            logger.error(err);
            res.status(500).json({ error: (err as Error).message });
        }
    }
);

export default router;
