import axios, { AxiosError } from 'axios';

const SERVER_URL = 'https://bitcoin.concorde.ro';

async function requestDataWithPayment(endpoint: string) {
    const url = `${SERVER_URL}${endpoint}`;
    console.log(`[Client] Requesting ${url}...`);

    try {
        // 1. Initial Request
        await axios.get(url);
    } catch (error: any) {
        if (axios.isAxiosError(error) && error.response?.status === 402) {
            console.log('[Client] Received 402 Payment Required');
            const paymentDetails = error.response.data.paymentDetails;
            console.log('[Client] Payment Details:', paymentDetails);

            // 2. Perform Payment (Mock)
            // In a real scenario, this would involve signing a transaction or using a wallet
            console.log('[Client] Simulating payment and generating proof...');
            const proof = 'valid_proof_signature'; // This matches the server's mock check

            // 3. Retry with Proof
            console.log('[Client] Retrying with Authorization header...');
            try {
                const paidResponse = await axios.get(url, {
                    headers: {
                        'Authorization': `X402 ${proof}`
                    }
                });
                console.log('[Client] Success! Data received:');
                console.log(JSON.stringify(paidResponse.data, null, 2));
            } catch (retryError: any) {
                console.error('[Client] Retry failed:', retryError.message);
            }
        } else {
            console.error('[Client] Error:', error.message);
        }
    }
}

async function main() {
    console.log('--- Starting x402 Client Flow ---');
    
    // Test /info endpoint
    await requestDataWithPayment('/info');

    console.log('\n---');

    // Test /blockhash endpoint
    await requestDataWithPayment('/blockhash');
}

main();



