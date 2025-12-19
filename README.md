# Bitcoin Core x402 Facilitator

A monetized API gateway for Bitcoin Core full node data using the [x402 protocol](https://x402.org/) for HTTP-native micropayments. This service allows you to charge for access to your Bitcoin Core node's data via payments on **Base Network (USDC)** or **Solana (SOL)**.

## Features

- 🔐 **Dual Payment Networks**: Support for both Base Network (USDC) and Solana (SOL) payments
- 📊 **Bitcoin Core Integration**: Direct access to Bitcoin Core JSON-RPC methods
- 💰 **x402 Protocol**: HTTP 402 "Payment Required" status code for micropayments
- 🔍 **x402scan/x402.jobs Compatible**: Full schema support for listing on x402 directories
- 📝 **Comprehensive Logging**: Request tracking with IP addresses and payment verification
- 🚀 **Production Ready**: Error handling, retry logic, and multiple RPC endpoint fallbacks

## Installation

### Prerequisites

- Node.js 20+ and npm
- Bitcoin Core full node (v28.0.1+ recommended)
- Access to Base Mainnet and/or Solana Mainnet for payment verification

### Setup

1. **Clone the repository**
   ```bash
   git clone <your-repo-url>
   cd bitcoin-x402-facilitator
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure environment variables**
   ```bash
   cp env.config .env
   ```

   Edit `.env` with your configuration:
   ```env
   # Bitcoin Core RPC Configuration
   BTC_RPC_USER=your_rpc_user
   BTC_RPC_PASSWORD=your_rpc_password
   BTC_RPC_HOST=127.0.0.1
   BTC_RPC_PORT=8332
   PORT=3000

   # Solana Payment Configuration
   SOLANA_RECIPIENT_ADDRESS=your_solana_wallet_address
   SOLANA_RPC_URL=https://api.mainnet-beta.solana.com
   X402_PRICE_AMOUNT=0.0001

   # Base Network Payment Configuration (x402scan compatible)
   PAYMENT_RECIPIENT_ADDRESS=your_base_wallet_address
   PAYMENT_NETWORK=base-mainnet
   X402_PRICE_USDC=10000
   FACILITATOR_URL=https://x402.org/facilitator

   # Optional: Custom Base RPC endpoint
   BASE_RPC_URL=https://mainnet.base.org
   ```

4. **Configure Bitcoin Core**

   Ensure your `bitcoin.conf` includes:
   ```conf
   server=1
   rpcuser=your_rpc_user
   rpcpassword=your_rpc_password
   rpcallowip=127.0.0.1
   rpcport=8332
   ```

5. **Build and start**
   ```bash
   npm run build
   npm start
   ```

   Or for development:
   ```bash
   npm run dev
   ```

## API Endpoints

### Base Network Endpoints (USDC on Base)

All Base endpoints are prefixed with `/base/` and use the `x-payment` header:

- `GET/POST /base/info` - Blockchain information
- `GET/POST /base/blockhash` - Best block hash
- `GET/POST /base/blockhash/:height` - Block hash by height
- `GET/POST /base/block/:hash` - Block data
- `GET/POST /base/blockheader/:hash` - Block header
- `GET/POST /base/chaintips` - Chain tips
- `GET/POST /base/difficulty` - Network difficulty
- `POST /base/tx/decode` - Decode raw transaction
- `GET/POST /base/mempool` - Mempool information
- `GET/POST /base/mempool/raw` - Raw mempool
- `GET/POST /base/network` - Network information
- `GET/POST /base/peers` - Peer information
- `GET/POST /base/nettotals` - Network totals
- `GET/POST /base/fee-estimate/:blocks` - Fee estimate
- `GET/POST /base/validate/:address` - Validate address
- `GET/POST /base/mining` - Mining information

### Solana Network Endpoints (SOL)

All Solana endpoints are prefixed with `/solana/` and use the `Authorization: X402 <signature>` header:

Same endpoints as Base, but with `/solana/` prefix instead of `/base/`.

## Payment Methods

### Base Network (USDC)

**Price:** 0.01 USD (10,000 smallest USDC units)

**Payment Flow:**
1. Make request to endpoint (e.g., `GET /base/info`)
2. Receive 402 Payment Required response
3. Send USDC payment on Base Mainnet to recipient address
4. Retry request with `x-payment` header containing transaction hash:
   ```json
   {
     "txHash": "0x..."
   }
   ```

**Example:**
```bash
curl -X GET https://bitcoin.concorde.ro/base/info \
  -H "x-payment: {\"txHash\":\"0x1676eaf9f1616edd321a60ed319b8f5b777abe5f043b77dd39250a80becb7de4\"}"
```

### Solana Network (SOL)

**Price:** 0.0001 SOL

**Payment Flow:**
1. Make request to endpoint (e.g., `GET /solana/info`)
2. Receive 402 Payment Required response
3. Send SOL payment on Solana Mainnet to recipient address
4. Retry request with `Authorization` header:
   ```
   Authorization: X402 <transaction_signature>
   ```

**Example:**
```bash
curl -X GET https://bitcoin.concorde.ro/solana/info \
  -H "Authorization: X402 5j7s8K9mN2pQ3rT4vW5xY6zA7bC8dE9fG0hI1jK2lM3nO4pQ5rS6tU7vW8xY9zA0bC1dE2fG"
```

## Deployment

### Exposing to the Internet (Cloudflare Tunnel)

To make your API available on the internet:

1. **Install Cloudflare Tunnel**
   ```bash
   # Windows
   winget install --id Cloudflare.cloudflared

   # Or download from https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/
   ```

2. **Run Tunnel**
   ```bash
   cloudflared tunnel run --token YOUR_TUNNEL_TOKEN
   ```

3. **Configure Route**
   - Service Type: `HTTP`
   - URL: `localhost:3000` (or your configured PORT)

This directs traffic from your public domain to your local API server.

## Development

### Project Structure

```
bitcoin-x402-facilitator/
├── src/
│   ├── server.ts              # Main Express server
│   ├── bitcoin.ts              # Bitcoin Core RPC wrapper
│   ├── client.ts               # Example client implementation
│   ├── middleware/
│   │   └── x402-base.ts        # Base network x402 middleware
│   └── services/
│       └── payment-verifier-base.ts  # Base payment verification
├── bitcoin_api.schema.json     # JSON Schema for API responses
├── package.json
├── tsconfig.json
└── .env                        # Environment configuration
```

### Scripts

- `npm run build` - Compile TypeScript
- `npm start` - Run compiled server
- `npm run dev` - Run server in development mode
- `npm run client` - Run example client

## Logging

The server logs all requests, payments, and errors to:
- Console output
- Log files in `logs/` directory (daily rotation)

Log format includes:
- Timestamp
- Log level (INFO, WARN, ERROR)
- Client IP address
- Endpoint accessed
- Payment verification status
- Request duration

## Security Considerations

- **RPC Credentials**: Never commit `.env` file with real credentials
- **Rate Limiting**: Consider adding rate limiting middleware for production
- **CORS**: Configure CORS appropriately for your use case
- **HTTPS**: Always use HTTPS in production (via Cloudflare Tunnel or reverse proxy)

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

MIT License - see LICENSE file for details

## Acknowledgments

- [x402 Protocol](https://x402.org/) - HTTP-native micropayments
- [Bitcoin Core](https://bitcoincore.org/) - Bitcoin full node
- [Base Network](https://base.org/) - Layer 2 blockchain
- [Solana](https://solana.com/) - High-performance blockchain

## Support

For issues and questions, please open an issue on GitHub.
