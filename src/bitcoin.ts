import axios from 'axios';
import dotenv from 'dotenv';

dotenv.config();

const RPC_USER = process.env.BTC_RPC_USER || 'user';
const RPC_PASSWORD = process.env.BTC_RPC_PASSWORD || 'password';
const RPC_HOST = process.env.BTC_RPC_HOST || 'localhost';
const RPC_PORT = process.env.BTC_RPC_PORT || '8332';

const rpcUrl = `http://${RPC_HOST}:${RPC_PORT}`;

const rpcCall = async (method: string, params: any[] = []) => {
    try {
        const response = await axios.post(
            rpcUrl,
            {
                jsonrpc: '1.0',
                id: 'bitcoin-facilitator',
                method: method,
                params: params,
            },
            {
                auth: {
                    username: RPC_USER,
                    password: RPC_PASSWORD,
                },
            }
        );
        if (response.data.error) {
             throw new Error(response.data.error.message);
        }
        return response.data.result;
    } catch (error: any) {
        console.error(`Error calling ${method}:`, error.message);
        if (error.response && error.response.data) {
            console.error('RPC Error Details:', error.response.data);
             throw new Error(error.response.data.error?.message || error.message);
        }
        throw error;
    }
};

// Blockchain & Block Data
export const getBlockchainInfo = () => rpcCall('getblockchaininfo');
export const getBestBlockHash = () => rpcCall('getbestblockhash');
export const getBlockHash = (height: number) => rpcCall('getblockhash', [height]);
export const getBlock = (hash: string, verbosity: number = 1) => rpcCall('getblock', [hash, verbosity]);
export const getBlockHeader = (hash: string, verbose: boolean = true) => rpcCall('getblockheader', [hash, verbose]);
export const getChainTips = () => rpcCall('getchaintips');
export const getDifficulty = () => rpcCall('getdifficulty');

// Transactions
// Note: getrawtransaction removed as it often requires txindex=1
export const decodeRawTransaction = (hex: string) => rpcCall('decoderawtransaction', [hex]);
export const getMempoolInfo = () => rpcCall('getmempoolinfo');
export const getRawMempool = (verbose: boolean = false) => rpcCall('getrawmempool', [verbose]);

// Network & P2P
export const getNetworkInfo = () => rpcCall('getnetworkinfo');
export const getPeerInfo = () => rpcCall('getpeerinfo');
export const getNetTotals = () => rpcCall('getnettotals');

// Utilities & Mining
export const estimateSmartFee = (blocks: number) => rpcCall('estimatesmartfee', [blocks]);
export const validateAddress = (address: string) => rpcCall('validateaddress', [address]);
export const getMiningInfo = () => rpcCall('getmininginfo');
