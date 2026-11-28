import * as configJson from '../config.json';
import { logger } from './helpers/logger';
import { useJWT } from './middleware/authorization';
import base from './routes/base';
import login from './routes/login';
import sync from './routes/sync';
import subscription from './routes/subscription';

const express = require('express');
const cors = require('cors');
const compression = require('compression')
const morgan = require('morgan');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// Wraps async route handlers so rejected promises reach the Express error handler
// instead of causing unhandled rejections (Node 15+ crashes on unhandled rejections).
function wrapAsync(fn: Function) {
    return (req: any, res: any, next: any) => {
        fn(req, res, next).catch(next);
    };
}

// Rate limiters. Set RATE_LIMIT_DISABLE=1 to bypass limits (e.g. for stress tests).
const rateLimitEnabled = process.env.RATE_LIMIT_DISABLE !== '1';

const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: rateLimitEnabled ? 10 : 0,
    message: { error: 'Too many requests, please try again later' },
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => !rateLimitEnabled,
});

const syncLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: rateLimitEnabled ? 30 : 0,
    message: { error: 'Too many requests, please try again later' },
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => !rateLimitEnabled,
});

// Factory function for testability: returns the configured Express app without starting it.
// Tests import createApp() and use supertest to make HTTP assertions without a real port.
// Previously app.listen() was at module top-level, so importing main.ts in tests would
// start a server on port 3000 as a side effect.
export function createApp() {
    const app = express();
    // Dietro Traefik + Cloudflare Tunnel: senza questo, express-rate-limit non riesce a
    // identificare il client (X-Forwarded-For) e lancia ERR_ERL_UNEXPECTED_X_FORWARDED_FOR,
    // lasciando di fatto i limiti non applicati. 1 = primo proxy fidato.
    app.set('trust proxy', 1);
    app.use(cors());

    // Security headers (X-Content-Type-Options, X-Frame-Options, etc.)
    app.use(helmet());

    // Limite del body JSON/urlencoded.
    // I blob (copertine, foto autori) viaggiano in base64 dentro /push e
    // `sync_client` impacchetta 100 righe per richiesta senza guardare la
    // dimensione: con copertine da ~300 KB un singolo push arriva a ~45 MB.
    // Configurabile con BODY_LIMIT (default 50mb); Cloudflare Tunnel accetta
    // fino a 100 MB per richiesta, quindi restare sotto quella soglia.
    const bodyLimit = process.env.BODY_LIMIT || '50mb';
    app.use(express.json({ limit: bodyLimit }));
    app.use(express.urlencoded({ limit: bodyLimit, extended: true }));
    app.use(compression());
    app.use("/", base);

    // Apply rate limiters
    app.use("/login", authLimiter);
    app.use("/register", authLimiter);
    app.use("/password", authLimiter);
    app.use("/pull", syncLimiter);
    app.use("/push", syncLimiter);
    app.use("/cancelSync", syncLimiter);

    app.use("/", login);
    app.use("/", sync);
    app.use("/", subscription);

    // Global error handler: catches errors from async route handlers.
    // Rispetta `err.status`: il body parser di Express segnala i payload troppo
    // grandi con status 413 (`entity.too.large`), che va restituito al client
    // così com'è invece di mascherarlo come 500.
    app.use((err: any, _req: any, res: any, _next: any) => {
        const status = err.status || err.statusCode || 500;
        if (status >= 500) {
            logger.error(err);
        } else {
            logger.warn(`${status} - ${err.message}`);
        }
        res.status(status).json({ error: err.message || 'Internal server error' });
    });

    return app;
}

const app = createApp();

// Guard: only start the server when run directly (node src/main.ts), not when imported by tests
if (require.main === module) {
    const port = process.env.PORT || 3000;
    app.listen(port, function () {
        logger.info(`Sync Server listening on port ${port}!`);
        logger.info('Realm configured:');
        const realms = configJson.db.realms as any;
        for (const realm of Object.keys(configJson.db.realms)) {
            logger.info(` -  ${realm} : ${realms[realm]}`);
        }
        logger.info("Authentication type: " + (useJWT ? 'JWT' : 'Token'));
    });
}

// Required by client connections (Dart VM, etc.) — masks MaxListenersExceededWarning
// for legitimate concurrent connections. Not indicative of a leak in this context.
process.setMaxListeners(50);

