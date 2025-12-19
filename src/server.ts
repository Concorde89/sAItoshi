import express, { Request, Response, NextFunction } from 'express';
import { 
    getBlockchainInfo, getBestBlockHash, getBlockHash, getBlock, getBlockHeader, 
    getChainTips, getDifficulty, decodeRawTransaction, 
    getMempoolInfo, getRawMempool, getNetworkInfo, getPeerInfo, getNetTotals, 
    estimateSmartFee, validateAddress, getMiningInfo 
} from './bitcoin';
import dotenv from 'dotenv';
import { Connection, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { basePaymentRequired } from './middleware/x402-base';
import fs from 'fs';
import path from 'path';

dotenv.config();

const app = express();
const port = process.env.PORT || 3000;

// Initialize Solana Connection
const SOLANA_RPC_URL = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const connection = new Connection(SOLANA_RPC_URL, 'confirmed');

app.use(express.json());

// Validated signatures cache (simple in-memory cache to prevent immediate replay)
const validSignatures = new Set<string>();

// Get client IP address (handles reverse proxies)
function getClientIP(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string') {
        return forwarded.split(',')[0].trim();
    }
    return req.socket.remoteAddress || req.ip || 'unknown';
}

// Logging utility
function logAction(level: 'INFO' | 'WARN' | 'ERROR', message: string, data?: any) {
    const timestamp = new Date().toISOString();
    const logEntry = {
        timestamp,
        level,
        message,
        ...data
    };
    
    const logLine = JSON.stringify(logEntry);
    console.log(`[${timestamp}] [${level}] ${message}`, data ? JSON.stringify(data, null, 2) : '');
    
    // Also write to log file
    const logFile = path.join(__dirname, '../logs', `server-${new Date().toISOString().split('T')[0]}.log`);
    const logDir = path.dirname(logFile);
    if (!fs.existsSync(logDir)) {
        fs.mkdirSync(logDir, { recursive: true });
    }
    fs.appendFileSync(logFile, logLine + '\n');
}

// Request logging middleware
app.use((req: Request, res: Response, next: NextFunction) => {
    const clientIP = getClientIP(req);
    const userAgent = req.headers['user-agent'] || 'unknown';
    const startTime = Date.now();
    
    logAction('INFO', 'Request received', {
        ip: clientIP,
        method: req.method,
        path: req.originalUrl,
        userAgent: userAgent.substring(0, 100), // Truncate long user agents
        query: Object.keys(req.query).length > 0 ? req.query : undefined,
        hasBody: !!req.body && Object.keys(req.body).length > 0
    });
    
    // Log response when it finishes
    res.on('finish', () => {
        const duration = Date.now() - startTime;
        logAction('INFO', 'Request completed', {
            ip: clientIP,
            method: req.method,
            path: req.originalUrl,
            statusCode: res.statusCode,
            duration: `${duration}ms`
        });
    });
    
    next();
});

// Verify Solana Transaction
const verifySolanaTransaction = async (signature: string, recipient: string, requiredAmountSOL: number, clientIP?: string): Promise<boolean> => {
    if (validSignatures.has(signature)) {
        logAction('INFO', 'Solana payment verified (cached)', { ip: clientIP, signature: signature.substring(0, 16) + '...' });
        return true; // Already verified this session
    }

    try {
        logAction('INFO', 'Verifying Solana payment', { ip: clientIP, signature: signature.substring(0, 16) + '...', requiredAmount: `${requiredAmountSOL} SOL` });
        
        const tx = await connection.getParsedTransaction(signature, {
            maxSupportedTransactionVersion: 0,
            commitment: 'confirmed'
        });

        if (!tx || !tx.meta || tx.meta.err) {
            logAction('WARN', 'Invalid Solana transaction', { ip: clientIP, signature: signature.substring(0, 16) + '...', error: tx?.meta?.err || 'Transaction not found' });
            return false;
        }

        // Verify transfers
        const accountKeys = tx.transaction.message.accountKeys;
        const recipientIndex = accountKeys.findIndex(k => k.pubkey.toBase58() === recipient);
        
        if (recipientIndex === -1) {
             logAction('WARN', 'Recipient not found in Solana transaction', { ip: clientIP, signature: signature.substring(0, 16) + '...', expectedRecipient: recipient });
             return false;
        }

        const preBalance = tx.meta.preBalances[recipientIndex];
        const postBalance = tx.meta.postBalances[recipientIndex];
        const amountReceivedLamports = postBalance - preBalance;
        const requiredLamports = requiredAmountSOL * LAMPORTS_PER_SOL;
        const amountReceivedSOL = amountReceivedLamports / LAMPORTS_PER_SOL;

        if (amountReceivedLamports >= requiredLamports) {
            validSignatures.add(signature);
            logAction('INFO', 'Solana payment verified successfully', { 
                ip: clientIP, 
                signature: signature.substring(0, 16) + '...',
                amountReceived: `${amountReceivedSOL} SOL`,
                required: `${requiredAmountSOL} SOL`
            });
            return true;
        }

        logAction('WARN', 'Insufficient Solana payment', { 
            ip: clientIP, 
            signature: signature.substring(0, 16) + '...',
            received: `${amountReceivedSOL} SOL`,
            required: `${requiredAmountSOL} SOL`
        });
        return false;

    } catch (error: any) {
        logAction('ERROR', 'Error verifying Solana transaction', { ip: clientIP, signature: signature.substring(0, 16) + '...', error: error.message });
        return false;
    }
};

// Solana x402 Middleware
const x402MiddlewareSolana = async (req: Request, res: Response, next: NextFunction) => {
    const clientIP = getClientIP(req);
    
    try {
        const authHeader = req.headers['authorization'];

        if (authHeader && authHeader.startsWith('X402 ')) {
            const token = authHeader.split(' ')[1];
            const recipient = process.env.SOLANA_RECIPIENT_ADDRESS!;
            const price = parseFloat(process.env.X402_PRICE_AMOUNT || '0.0001');

            logAction('INFO', 'Solana payment attempt', { 
                ip: clientIP, 
                endpoint: req.originalUrl,
                signature: token.substring(0, 16) + '...'
            });

            if (!recipient) {
                logAction('ERROR', 'SOLANA_RECIPIENT_ADDRESS not configured', { ip: clientIP });
                return res.status(500).json({ 
                    error: 'Server configuration error',
                    message: 'Solana payment recipient not configured'
                });
            }

            if (token === 'valid_proof_signature') {
                 logAction('WARN', 'Mock Solana token rejected', { ip: clientIP, endpoint: req.originalUrl });
                 // Continue to return 402 instead of allowing mock
            } else {
                try {
                    const isValid = await verifySolanaTransaction(token, recipient, price, clientIP);
                    if (isValid) {
                        logAction('INFO', 'Solana payment accepted', { ip: clientIP, endpoint: req.originalUrl });
                        return next();
                    } else {
                        logAction('WARN', 'Solana payment verification failed', { ip: clientIP, endpoint: req.originalUrl });
                    }
                } catch (verifyError: any) {
                    logAction('ERROR', 'Solana verification error', { ip: clientIP, endpoint: req.originalUrl, error: verifyError.message });
                    // Return 402 instead of 500 when verification fails
                    return res.status(402).set('WWW-Authenticate', 'X402').json({
                        error: 'Payment Verification Failed',
                        paymentDetails: {
                            recipient: recipient,
                            amount: process.env.X402_PRICE_AMOUNT || '0.0001',
                            currency: 'SOL',
                            network: 'solana-mainnet-beta' 
                        },
                        message: `Payment verification failed: ${verifyError.message || 'Invalid transaction'}. Please ensure the transaction is confirmed and valid.`
                    });
                }
            }
        }

        logAction('INFO', 'Solana payment required', { ip: clientIP, endpoint: req.originalUrl });
        res.status(402).set('WWW-Authenticate', 'X402').json({
            error: 'Payment Required',
            paymentDetails: {
                recipient: process.env.SOLANA_RECIPIENT_ADDRESS || 'SolanaWalletAddress...',
                amount: process.env.X402_PRICE_AMOUNT || '0.0001',
                currency: 'SOL',
                network: 'solana-mainnet-beta' 
            },
            message: 'Please pay the required amount (SOL) and provide the transaction signature in the Authorization header: X402 <signature>'
        });
    } catch (error: any) {
        logAction('ERROR', 'Solana middleware error', { ip: clientIP, endpoint: req.originalUrl, error: error.message });
        res.status(500).json({ 
            error: 'Internal Server Error',
            message: error.message || 'An error occurred processing Solana payment'
        });
    }
};

// Base-only middleware (x402scan compatible)
const x402MiddlewareBase = async (req: Request, res: Response, next: NextFunction) => {
    const clientIP = getClientIP(req);
    
    // Check for Base payment (x-payment header)
    const basePaymentHeader = req.headers['x-payment'];
    if (basePaymentHeader) {
        logAction('INFO', 'Base payment attempt', { ip: clientIP, endpoint: req.originalUrl });
        const priceInUsdc = process.env.X402_PRICE_USDC || '10000';
        const baseMiddleware = basePaymentRequired(priceInUsdc, 'Bitcoin Node Data');
        return baseMiddleware(req, res, next);
    }

    // No payment header - return Base 402 response (x402scan compatible)
    logAction('INFO', 'Base payment required', { ip: clientIP, endpoint: req.originalUrl });
    const priceInUsdc = process.env.X402_PRICE_USDC || '10000';
    const baseMiddleware = basePaymentRequired(priceInUsdc, 'Bitcoin Node Data');
    return baseMiddleware(req, res, next);
};

// Public endpoint (no payment required)
app.get('/', (req, res) => {
    res.json({
        service: 'Bitcoin Core x402 Facilitator',
        networks: {
            base: {
                description: 'Base network (USDC) - x402scan compatible',
                endpoints: '/base/*',
                header: 'x-payment',
                price: '0.01 USD',
                example: '/base/info'
            },
            solana: {
                description: 'Solana network (SOL)',
                endpoints: '/solana/*',
                header: 'Authorization: X402 <signature>',
                price: '0.0001 SOL',
                example: '/solana/info'
            }
        },
        note: 'Use /base/* for Base payments or /solana/* for Solana payments'
    });
});

// Helper wrapper to handle async errors
const asyncHandler = (fn: Function) => (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
};

// Helper to extract parameters from body or query
function getParam(req: Request, name: string, defaultValue?: any): any {
    return req.body?.[name] ?? req.query[name] ?? defaultValue;
}

// Helper function to register endpoints for both Base and Solana
function registerEndpoint(method: 'get' | 'post', path: string, handler: (req: Request, res: Response) => Promise<any>, middleware: any) {
    app[method](`/base${path}`, middleware, asyncHandler(handler));
    app[method](`/solana${path}`, x402MiddlewareSolana, asyncHandler(handler));
}

// --- Blockchain & Block Data ---

// Base and Solana endpoints
registerEndpoint('get', '/info', async (req: Request, res: Response) => {
    const clientIP = getClientIP(req);
    logAction('INFO', 'Blockchain info requested', { ip: clientIP, network: req.path.startsWith('/base') ? 'base' : 'solana' });
    const data = await getBlockchainInfo();
    logAction('INFO', 'Blockchain info delivered', { ip: clientIP, blockHeight: data.blocks });
    res.json(data);
}, x402MiddlewareBase);

registerEndpoint('post', '/info', async (req: Request, res: Response) => {
    res.json(await getBlockchainInfo());
}, x402MiddlewareBase);

registerEndpoint('get', '/blockhash', async (req: Request, res: Response) => {
    const clientIP = getClientIP(req);
    logAction('INFO', 'Best block hash requested', { ip: clientIP });
    const data = await getBestBlockHash();
    logAction('INFO', 'Best block hash delivered', { ip: clientIP, hash: data.substring(0, 16) + '...' });
    res.json({ bestBlockHash: data });
}, x402MiddlewareBase);

registerEndpoint('post', '/blockhash', async (req: Request, res: Response) => {
    res.json({ bestBlockHash: await getBestBlockHash() });
}, x402MiddlewareBase);

registerEndpoint('get', '/blockhash/:height', async (req: Request, res: Response) => {
    const height = parseInt(req.params.height) || parseInt(getParam(req, 'height') as string);
    res.json({ blockHash: await getBlockHash(height) });
}, x402MiddlewareBase);

registerEndpoint('post', '/blockhash/:height', async (req: Request, res: Response) => {
    const height = parseInt(req.params.height) || parseInt(getParam(req, 'height') as string);
    res.json({ blockHash: await getBlockHash(height) });
}, x402MiddlewareBase);

registerEndpoint('get', '/block/:hash', async (req: Request, res: Response) => {
    const clientIP = getClientIP(req);
    const hash = req.params.hash || getParam(req, 'hash');
    const verbosity = parseInt(getParam(req, 'verbosity', '1') as string);
    logAction('INFO', 'Block data requested', { ip: clientIP, blockHash: hash.substring(0, 16) + '...', verbosity });
    const data = await getBlock(hash, verbosity);
    logAction('INFO', 'Block data delivered', { ip: clientIP, blockHash: hash.substring(0, 16) + '...' });
    res.json(data);
}, x402MiddlewareBase);

registerEndpoint('post', '/block/:hash', async (req: Request, res: Response) => {
    const hash = req.params.hash || getParam(req, 'hash');
    const verbosity = parseInt(getParam(req, 'verbosity', '1') as string);
    res.json(await getBlock(hash, verbosity));
}, x402MiddlewareBase);

registerEndpoint('get', '/blockheader/:hash', async (req: Request, res: Response) => {
    const hash = req.params.hash || getParam(req, 'hash');
    const verbose = getParam(req, 'verbose', 'true') !== 'false';
    res.json(await getBlockHeader(hash, verbose));
}, x402MiddlewareBase);

registerEndpoint('post', '/blockheader/:hash', async (req: Request, res: Response) => {
    const hash = req.params.hash || getParam(req, 'hash');
    const verbose = getParam(req, 'verbose', 'true') !== 'false';
    res.json(await getBlockHeader(hash, verbose));
}, x402MiddlewareBase);

registerEndpoint('get', '/chaintips', async (req: Request, res: Response) => {
    res.json(await getChainTips());
}, x402MiddlewareBase);

registerEndpoint('post', '/chaintips', async (req: Request, res: Response) => {
    res.json(await getChainTips());
}, x402MiddlewareBase);

registerEndpoint('get', '/difficulty', async (req: Request, res: Response) => {
    res.json({ difficulty: await getDifficulty() });
}, x402MiddlewareBase);

registerEndpoint('post', '/difficulty', async (req: Request, res: Response) => {
    res.json({ difficulty: await getDifficulty() });
}, x402MiddlewareBase);

// --- Transactions ---

app.post('/base/tx/decode', x402MiddlewareBase, asyncHandler(async (req: Request, res: Response) => {
    const clientIP = getClientIP(req);
    const hex = getParam(req, 'hex');
    if (!hex) {
        logAction('WARN', 'Transaction decode failed - missing hex', { ip: clientIP });
        return res.status(400).json({ error: 'Hex is required' });
    }
    logAction('INFO', 'Transaction decode requested', { ip: clientIP, hexLength: hex.length });
    const data = await decodeRawTransaction(hex);
    logAction('INFO', 'Transaction decoded', { ip: clientIP, txid: data.txid || 'unknown' });
    res.json(data);
}));

app.post('/solana/tx/decode', x402MiddlewareSolana, asyncHandler(async (req: Request, res: Response) => {
    const clientIP = getClientIP(req);
    const hex = getParam(req, 'hex');
    if (!hex) {
        logAction('WARN', 'Transaction decode failed - missing hex', { ip: clientIP });
        return res.status(400).json({ error: 'Hex is required' });
    }
    logAction('INFO', 'Transaction decode requested', { ip: clientIP, hexLength: hex.length });
    const data = await decodeRawTransaction(hex);
    logAction('INFO', 'Transaction decoded', { ip: clientIP, txid: data.txid || 'unknown' });
    res.json(data);
}));

registerEndpoint('get', '/mempool', async (req: Request, res: Response) => {
    res.json(await getMempoolInfo());
}, x402MiddlewareBase);

registerEndpoint('post', '/mempool', async (req: Request, res: Response) => {
    res.json(await getMempoolInfo());
}, x402MiddlewareBase);

registerEndpoint('get', '/mempool/raw', async (req: Request, res: Response) => {
    const verbose = getParam(req, 'verbose', 'false') === 'true';
    res.json(await getRawMempool(verbose));
}, x402MiddlewareBase);

registerEndpoint('post', '/mempool/raw', async (req: Request, res: Response) => {
    const verbose = getParam(req, 'verbose', 'false') === 'true';
    res.json(await getRawMempool(verbose));
}, x402MiddlewareBase);

// --- Network ---

registerEndpoint('get', '/network', async (req: Request, res: Response) => {
    res.json(await getNetworkInfo());
}, x402MiddlewareBase);

registerEndpoint('post', '/network', async (req: Request, res: Response) => {
    res.json(await getNetworkInfo());
}, x402MiddlewareBase);

registerEndpoint('get', '/peers', async (req: Request, res: Response) => {
    res.json(await getPeerInfo());
}, x402MiddlewareBase);

registerEndpoint('post', '/peers', async (req: Request, res: Response) => {
    res.json(await getPeerInfo());
}, x402MiddlewareBase);

registerEndpoint('get', '/nettotals', async (req: Request, res: Response) => {
    res.json(await getNetTotals());
}, x402MiddlewareBase);

registerEndpoint('post', '/nettotals', async (req: Request, res: Response) => {
    res.json(await getNetTotals());
}, x402MiddlewareBase);

// --- Utilities & Mining ---

registerEndpoint('get', '/fee-estimate/:blocks', async (req: Request, res: Response) => {
    const blocks = parseInt(req.params.blocks) || parseInt(getParam(req, 'blocks') as string);
    res.json(await estimateSmartFee(blocks));
}, x402MiddlewareBase);

registerEndpoint('post', '/fee-estimate/:blocks', async (req: Request, res: Response) => {
    const blocks = parseInt(req.params.blocks) || parseInt(getParam(req, 'blocks') as string);
    res.json(await estimateSmartFee(blocks));
}, x402MiddlewareBase);

registerEndpoint('get', '/validate/:address', async (req: Request, res: Response) => {
    const address = req.params.address || getParam(req, 'address');
    res.json(await validateAddress(address));
}, x402MiddlewareBase);

registerEndpoint('post', '/validate/:address', async (req: Request, res: Response) => {
    const address = req.params.address || getParam(req, 'address');
    res.json(await validateAddress(address));
}, x402MiddlewareBase);

registerEndpoint('get', '/mining', async (req: Request, res: Response) => {
    res.json(await getMiningInfo());
}, x402MiddlewareBase);

registerEndpoint('post', '/mining', async (req: Request, res: Response) => {
    res.json(await getMiningInfo());
}, x402MiddlewareBase);

// Error handling middleware
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    const clientIP = getClientIP(req);
    logAction('ERROR', 'API Error', { 
        ip: clientIP, 
        endpoint: req.originalUrl,
        method: req.method,
        error: err.message,
        stack: err.stack
    });
    res.status(500).json({ error: err.message || 'Internal Server Error' });
});

app.listen(port, () => {
    logAction('INFO', 'Server started', { 
        port, 
        solanaEnabled: !!process.env.SOLANA_RECIPIENT_ADDRESS,
        baseEnabled: !!process.env.PAYMENT_RECIPIENT_ADDRESS
    });
    console.log(`Server running at http://localhost:${port}`);
    console.log('Base endpoints: /base/* (x402scan compatible)');
    console.log('Solana endpoints: /solana/*');
    console.log(`Logs are being written to: ${path.join(__dirname, '../logs')}`);
});
