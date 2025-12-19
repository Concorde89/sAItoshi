import { ethers } from 'ethers';

// Base Mainnet RPC endpoints (fallback chain)
const BASE_RPC_ENDPOINTS = [
  process.env.BASE_RPC_URL || 'https://mainnet.base.org',
  'https://base.llamarpc.com', // LlamaRPC public endpoint (fallback)
  'https://base-mainnet.public.blastapi.io', // BlastAPI public endpoint (fallback)
];
// USDC contract on Base Mainnet
const USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
// USDC has 6 decimals
const USDC_DECIMALS = 6;
// Retry configuration
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000; // Start with 1 second

/**
 * Payment Verification Service for Base Network
 * Verifies USDC payments on Base mainnet
 */
class PaymentVerifierBase {
  private providers: ethers.JsonRpcProvider[];
  private usdcAddress: string;
  private recipientAddress: string;

  constructor() {
    // Create providers for all RPC endpoints
    this.providers = BASE_RPC_ENDPOINTS.map(url => new ethers.JsonRpcProvider(url));
    this.usdcAddress = USDC_ADDRESS;
    this.recipientAddress = process.env.PAYMENT_RECIPIENT_ADDRESS || '';
  }

  /**
   * Try to get transaction receipt with retries across multiple RPC endpoints
   */
  private async getTransactionReceiptWithRetry(txHash: string, retries = MAX_RETRIES): Promise<ethers.TransactionReceipt | null> {
    let lastError: Error | null = null;
    
    for (const provider of this.providers) {
      for (let attempt = 0; attempt < retries; attempt++) {
        try {
          const receipt = await provider.getTransactionReceipt(txHash);
          if (receipt) {
            return receipt;
          }
          // If receipt is null, wait and retry
          if (attempt < retries - 1) {
            await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS * (attempt + 1)));
          }
        } catch (error: any) {
          lastError = error;
          console.log(`⚠️ RPC attempt ${attempt + 1} failed: ${error.message}`);
          if (attempt < retries - 1) {
            await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS * (attempt + 1)));
          }
        }
      }
    }
    
    if (lastError) {
      throw lastError;
    }
    return null;
  }

  /**
   * Try to get transaction with retries across multiple RPC endpoints
   */
  private async getTransactionWithRetry(txHash: string, retries = MAX_RETRIES): Promise<ethers.TransactionResponse | null> {
    let lastError: Error | null = null;
    
    for (const provider of this.providers) {
      for (let attempt = 0; attempt < retries; attempt++) {
        try {
          const tx = await provider.getTransaction(txHash);
          if (tx) {
            return tx;
          }
          if (attempt < retries - 1) {
            await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS * (attempt + 1)));
          }
        } catch (error: any) {
          lastError = error;
          if (attempt < retries - 1) {
            await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS * (attempt + 1)));
          }
        }
      }
    }
    
    if (lastError) {
      throw lastError;
    }
    return null;
  }

  /**
   * Try to get block with retries across multiple RPC endpoints
   */
  private async getBlockWithRetry(blockNumber: number, retries = MAX_RETRIES): Promise<ethers.Block | null> {
    let lastError: Error | null = null;
    
    for (const provider of this.providers) {
      for (let attempt = 0; attempt < retries; attempt++) {
        try {
          const block = await provider.getBlock(blockNumber);
          if (block) {
            return block;
          }
          if (attempt < retries - 1) {
            await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS * (attempt + 1)));
          }
        } catch (error: any) {
          lastError = error;
          if (attempt < retries - 1) {
            await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS * (attempt + 1)));
          }
        }
      }
    }
    
    if (lastError) {
      throw lastError;
    }
    return null;
  }

  /**
   * Verify a payment transaction on Base mainnet
   */
  async verifyPayment(txHash: string, expectedAmount: string, expectedRecipient?: string): Promise<{
    verified: boolean;
    transaction?: any;
    error?: string;
  }> {
    try {
      console.log(`🔍 Verifying payment transaction: ${txHash}`);
      
      // Try to get receipt with retries across multiple RPC endpoints
      const receipt = await this.getTransactionReceiptWithRetry(txHash);
      
      if (!receipt) {
        return {
          verified: false,
          error: 'Transaction not found or not yet confirmed. Please wait a few seconds and try again, or ensure the transaction hash is correct.'
        };
      }

      if (receipt.status !== 1) {
        return {
          verified: false,
          error: 'Transaction failed',
          transaction: {
            hash: txHash,
            status: receipt.status,
            blockNumber: receipt.blockNumber
          }
        };
      }

      console.log(`✅ Transaction confirmed in block ${receipt.blockNumber}`);

      const tx = await this.getTransactionWithRetry(txHash);
      
      if (!tx) {
        return {
          verified: false,
          error: 'Transaction not found',
          transaction: {
            hash: txHash,
            blockNumber: receipt.blockNumber
          }
        };
      }
      
      // TypeScript now knows tx is non-null
      const txFrom = tx.from;
      const txTo = tx.to;
      
      const usdcInterface = new ethers.Interface([
        'function transfer(address to, uint256 amount)',
        'event Transfer(address indexed from, address indexed to, uint256 value)'
      ]);

      const transferEvents = receipt.logs
        .map(log => {
          try {
            return usdcInterface.parseLog(log);
          } catch {
            return null;
          }
        })
        .filter(log => log && log.name === 'Transfer') as any[];

      const recipient = expectedRecipient || this.recipientAddress;
      const paymentTransfer = transferEvents.find(event => 
        event.args.to.toLowerCase() === recipient.toLowerCase()
      );

      if (!paymentTransfer) {
        return {
          verified: false,
          error: 'No USDC transfer found to recipient address',
          transaction: {
            hash: txHash,
            blockNumber: receipt.blockNumber,
            from: txFrom,
            to: txTo
          }
        };
      }

      const transferredAmount = paymentTransfer.args.value.toString();
      const expectedAmountBigInt = BigInt(expectedAmount);

      if (transferredAmount !== expectedAmountBigInt.toString()) {
        return {
          verified: false,
          error: `Amount mismatch. Expected ${expectedAmount}, got ${transferredAmount}`,
          transaction: {
            hash: txHash,
            amount: transferredAmount,
            expectedAmount: expectedAmount
          }
        };
      }

      const block = await this.getBlockWithRetry(receipt.blockNumber);

      if (!block) {
        return {
          verified: false,
          error: 'Block not found',
          transaction: {
            hash: txHash,
            blockNumber: receipt.blockNumber
          }
        };
      }

      // TypeScript now knows block is non-null
      const blockTimestamp = block.timestamp;

      console.log(`✅ Payment verified: ${ethers.formatUnits(transferredAmount, USDC_DECIMALS)} USDC from ${paymentTransfer.args.from} to ${paymentTransfer.args.to}`);

      return {
        verified: true,
        transaction: {
          hash: txHash,
          blockNumber: receipt.blockNumber,
          blockTimestamp: blockTimestamp,
          from: paymentTransfer.args.from,
          to: paymentTransfer.args.to,
          amount: transferredAmount,
          amountUSDC: ethers.formatUnits(transferredAmount, USDC_DECIMALS),
          confirmations: receipt.confirmations,
          status: receipt.status
        }
      };
    } catch (error: any) {
      console.error('Payment verification error:', error);
      return {
        verified: false,
        error: error.message || 'Payment verification failed'
      };
    }
  }
}

export const paymentVerifier = new PaymentVerifierBase();
export default paymentVerifier;

