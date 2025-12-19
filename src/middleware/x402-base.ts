/**
 * Base Network x402 Payment Middleware
 * Creates middleware that enforces USDC payments via the x402 protocol on Base network
 * Adapted from Weather implementation pattern
 */

import fs from 'fs';
import path from 'path';

// USDC contract addresses by network
const USDC_ADDRESSES = {
  'base': '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  'base-mainnet': '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  'base-sepolia': '0x036CbD53842c5426634e7929541eC2318f3dCF7e'
};

// Chain IDs
const CHAIN_IDS = {
  'base': 8453,
  'base-mainnet': 8453,
  'base-sepolia': 84532
};

// Optional: include schemas in x402 responses for validators like x402scan
let CACHED_BITCOIN_SCHEMA: any = null;
try {
  const schemaPath = path.resolve(__dirname, '../../bitcoin_api.schema.json');
  CACHED_BITCOIN_SCHEMA = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
} catch {
  CACHED_BITCOIN_SCHEMA = null;
}

/**
 * Get network configuration from environment
 */
export function getBaseNetworkConfig() {
  const networkName = (process.env.PAYMENT_NETWORK || 'base-mainnet').toLowerCase();
  const isMainnet = !networkName.includes('sepolia') && !networkName.includes('test');
  return {
    name: isMainnet ? 'base' : 'base-sepolia',
    chainId: isMainnet ? 8453 : 84532,
    usdcAddress: isMainnet ? USDC_ADDRESSES['base-mainnet'] : USDC_ADDRESSES['base-sepolia']
  };
}

/**
 * Get absolute request URL (handles reverse proxy headers)
 */
function getAbsoluteRequestUrl(req: any): string {
  const forwardedProto = (req.headers['x-forwarded-proto'] || '').toString().split(',')[0].trim();
  const forwardedHost = (req.headers['x-forwarded-host'] || '').toString().split(',')[0].trim();
  const host = forwardedHost || req.get?.('host') || req.headers.host;

  const proto =
    forwardedProto ||
    req.protocol ||
    ((req.socket && req.socket.encrypted) ? 'https' : 'http');

  if (!host) return req.originalUrl;

  try {
    return new URL(req.originalUrl, `${proto}://${host}`).toString();
  } catch {
    return req.originalUrl;
  }
}

/**
 * Creates x402-compliant payment requirement object for Base network
 */
function createBasePaymentRequirement(priceInUsdcUnits: string, description: string, req: any, endpointPath: string) {
  const recipientAddress = process.env.PAYMENT_RECIPIENT_ADDRESS;
  const facilitatorUrl = process.env.FACILITATOR_URL || 'https://x402.org/facilitator';
  const network = getBaseNetworkConfig();
  const absoluteResourceUrl = getAbsoluteRequestUrl(req);
  
  const response: any = {
    x402Version: 1,
    accepts: [
      {
        scheme: 'exact',
        network: network.name,
        maxAmountRequired: priceInUsdcUnits,
        resource: absoluteResourceUrl,
        description: description,
        mimeType: 'application/json',
        payTo: recipientAddress,
        maxTimeoutSeconds: 300,
        asset: network.usdcAddress,
        extra: {
          name: 'USDC',
          decimals: 6,
          chainId: network.chainId
        }
      }
    ],
    facilitator: facilitatorUrl
  };

  // Include schema metadata for x402scan compatibility
  if (CACHED_BITCOIN_SCHEMA && response.accepts?.[0]) {
    const httpMethod = req.method || 'GET';
    
    // Normalize endpoint path (remove /base/ or /solana/ prefix for matching)
    const normalizedPath = endpointPath.replace(/^\/(base|solana)/, '');
    
    // Build queryParams/bodyFields based on endpoint
    let queryParams: any = undefined;
    let bodyFields: any = undefined;

    // Define schemas for each endpoint
    // Endpoints with no parameters: /info, /blockhash, /chaintips, /difficulty, /mempool, /network, /peers, /nettotals, /mining
    // These will get the default schema (no queryParams/bodyFields)
    
    if (normalizedPath === '/info' || normalizedPath === '/chaintips' || normalizedPath === '/difficulty' || 
        normalizedPath === '/mempool' || normalizedPath === '/network' || normalizedPath === '/peers' || 
        normalizedPath === '/nettotals' || normalizedPath === '/mining') {
      // No parameters - will use default schema
    } else if (normalizedPath === '/blockhash') {
      // No parameters - best block hash
    } else if (normalizedPath.startsWith('/blockhash/')) {
      // /blockhash/:height
      queryParams = {
        height: { type: 'string', required: true, description: 'Block height (from path parameter /blockhash/:height). Can also be passed as query param or in POST body.' }
      };
    } else if (normalizedPath.startsWith('/block/')) {
      // /block/:hash with optional verbosity
      queryParams = {
        hash: { type: 'string', required: true, description: 'Block hash (from path parameter /block/:hash). Can also be passed as query param or in POST body.' },
        verbosity: { type: 'number', required: false, description: 'Verbosity level: 0=hex string, 1=json object, 2=json object with transaction details (default: 1)' }
      };
    } else if (normalizedPath.startsWith('/blockheader/')) {
      // /blockheader/:hash with optional verbose
      queryParams = {
        hash: { type: 'string', required: true, description: 'Block hash (from path parameter /blockheader/:hash). Can also be passed as query param or in POST body.' },
        verbose: { type: 'boolean', required: false, description: 'Return verbose JSON object instead of hex string (default: true)' }
      };
    } else if (normalizedPath === '/tx/decode') {
      // POST only - hex in body
      bodyFields = {
        hex: { type: 'string', required: true, description: 'Raw transaction hex string to decode' }
      };
    } else if (normalizedPath === '/mempool/raw') {
      // Optional verbose parameter
      queryParams = {
        verbose: { type: 'boolean', required: false, description: 'Return verbose output with transaction details (default: false)' }
      };
    } else if (normalizedPath.startsWith('/fee-estimate/')) {
      // /fee-estimate/:blocks
      queryParams = {
        blocks: { type: 'number', required: true, description: 'Number of blocks for fee estimate (from path parameter /fee-estimate/:blocks). Can also be passed as query param or in POST body.' }
      };
    } else if (normalizedPath.startsWith('/validate/')) {
      // /validate/:address
      queryParams = {
        address: { type: 'string', required: true, description: 'Bitcoin address to validate (from path parameter /validate/:address). Can also be passed as query param or in POST body.' }
      };
    }

    // Always include outputSchema for x402.jobs/x402scan compatibility
    // Follow Weather pattern exactly:
    // - For GET: queryParams only
    // - For POST: queryParams + bodyFields (bodyFields can be same as queryParams for path params)
    // - All endpoints include output schema (even with no input params)
    
    // Build the input schema following Weather pattern
    const inputSchema: any = {
      type: 'http',
      method: httpMethod
    };
    
    // Add bodyType for POST requests
    if (httpMethod === 'POST') {
      inputSchema.bodyType = 'json';
    }
    
    // Add queryParams if they exist
    if (queryParams && Object.keys(queryParams).length > 0) {
      inputSchema.queryParams = queryParams;
    }
    
    // Add bodyFields for POST requests
    // For POST: if specific bodyFields exist (like /tx/decode), use those
    // Otherwise, if queryParams exist, also include them as bodyFields (Weather pattern)
    if (httpMethod === 'POST') {
      if (bodyFields) {
        // Specific bodyFields (like /tx/decode with hex)
        inputSchema.bodyFields = bodyFields;
      } else if (queryParams && Object.keys(queryParams).length > 0) {
        // For POST endpoints with path params, allow them in body too (Weather pattern)
        inputSchema.bodyFields = queryParams;
      }
    }
    
    // Always include outputSchema (matches Weather pattern)
    response.accepts[0].outputSchema = {
      input: inputSchema,
      output: CACHED_BITCOIN_SCHEMA
    };
  }

  return response;
}

/**
 * Base x402 Payment Required Middleware
 * Returns HTTP 402 with payment requirements if no valid payment header is present
 */
export function basePaymentRequired(priceInUsdcUnits: string, description: string) {
  return async (req: any, res: any, next: any) => {
    const recipientAddress = process.env.PAYMENT_RECIPIENT_ADDRESS;
    const facilitatorUrl = process.env.FACILITATOR_URL || 'https://x402.org/facilitator';
    const network = getBaseNetworkConfig();
    
    if (!recipientAddress || recipientAddress === '0xYourEVMWalletAddress') {
      return res.status(500).json({ 
        error: 'Payment configuration error',
        message: 'Server payment recipient not configured. Set PAYMENT_RECIPIENT_ADDRESS in .env'
      });
    }

    // Check for x402 payment header (Base uses x-payment header like Weather)
    const paymentHeader = req.headers['x-payment'];
    
    if (!paymentHeader) {
      const forwarded = req.headers['x-forwarded-for'];
      const clientIP = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : (req.socket?.remoteAddress || req.ip || 'unknown');
      console.log(`[${new Date().toISOString()}] 💰 Base payment required [IP: ${clientIP}] [Endpoint: ${req.originalUrl}] [Amount: ${priceInUsdcUnits} smallest USDC units]`);
      
      const paymentRequirement = createBasePaymentRequirement(priceInUsdcUnits, description, req, req.originalUrl);
      const absoluteResourceUrl = paymentRequirement?.accepts?.[0]?.resource || getAbsoluteRequestUrl(req);
      
      res.setHeader('X-Payment-Network', network.name);
      res.setHeader('X-Payment-Currency', 'USDC');
      res.setHeader('X-Payment-Amount', priceInUsdcUnits);
      res.setHeader('X-Payment-Recipient', recipientAddress);
      res.setHeader('X-Payment-Facilitator', facilitatorUrl);
      res.setHeader('Content-Location', absoluteResourceUrl);
      
      return res.status(402).json(paymentRequirement);
    }

    // Get client IP for logging (declare before try block so it's available in catch)
    const forwarded = req.headers['x-forwarded-for'];
    const clientIP = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : (req.socket?.remoteAddress || req.ip || 'unknown');
    
    // Payment header present - verify on-chain transaction
    try {
      let paymentPayload: any;
      try {
        paymentPayload = JSON.parse(Buffer.from(paymentHeader, 'base64').toString('utf-8'));
      } catch {
        try {
          paymentPayload = JSON.parse(paymentHeader);
        } catch {
          paymentPayload = { raw: paymentHeader };
        }
      }
      
      const txHash = paymentPayload.txHash || paymentPayload.transactionHash || paymentPayload.hash;
      
      if (txHash) {
        console.log(`[${new Date().toISOString()}] 🔍 Verifying Base payment [IP: ${clientIP}] [Endpoint: ${req.originalUrl}] [TxHash: ${txHash.substring(0, 16)}...]`);
        // Import payment verifier dynamically
        const { paymentVerifier } = await import('../services/payment-verifier-base');
        const verification = await paymentVerifier.verifyPayment(
          txHash,
          priceInUsdcUnits,
          recipientAddress
        );

        if (!verification.verified) {
          console.error(`[${new Date().toISOString()}] ❌ Base payment verification failed [IP: ${clientIP}] [Endpoint: ${req.originalUrl}]:`, verification.error);
          const paymentRequirement = createBasePaymentRequirement(priceInUsdcUnits, description, req, req.originalUrl);
          return res.status(402).json({
            ...paymentRequirement,
            error: {
              code: 'PAYMENT_VERIFICATION_FAILED',
              message: verification.error || 'Payment verification failed',
              txHash: txHash
            }
          });
        }

        console.log(`[${new Date().toISOString()}] ✅ Base payment verified [IP: ${clientIP}] [Endpoint: ${req.originalUrl}]:`, {
          txHash: txHash.substring(0, 16) + '...',
          amount: verification.transaction.amountUSDC + ' USDC',
          blockNumber: verification.transaction.blockNumber,
          from: verification.transaction.from,
          to: verification.transaction.to
        });

        req.x402Payment = {
          txHash: txHash,
          verified: true,
          verification: verification.transaction,
          priceCharged: priceInUsdcUnits,
          network: network.name,
          recipient: recipientAddress,
          timestamp: new Date().toISOString()
        };
      } else {
        console.log(`[${new Date().toISOString()}] ⚠️  Base test payment (no txHash) [IP: ${clientIP}] [Endpoint: ${req.originalUrl}]`);
        req.x402Payment = {
          payload: paymentPayload,
          priceCharged: priceInUsdcUnits,
          network: network.name,
          recipient: recipientAddress,
          timestamp: new Date().toISOString(),
          test: true
        };
      }

      next();
    } catch (error: any) {
      console.error(`[${new Date().toISOString()}] ❌ Base payment processing error [IP: ${clientIP}] [Endpoint: ${req.originalUrl}]:`, error.message);
      const paymentRequirement = createBasePaymentRequirement(priceInUsdcUnits, description, req, req.originalUrl);
      return res.status(402).json({
        ...paymentRequirement,
        error: {
          code: 'PAYMENT_PROCESSING_ERROR',
          message: error.message
        }
      });
    }
  };
}

export default {
  basePaymentRequired,
  getBaseNetworkConfig,
  createBasePaymentRequirement
};

