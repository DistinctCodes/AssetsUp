import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  BASE_FEE,
  xdr,
  nativeToScVal,
  rpc as SorobanRpc,
} from '@stellar/stellar-sdk';
import { withRetry, isRetryableError } from './retry-policy';

export interface StellarConfig {
  network: 'testnet' | 'futurenet' | 'mainnet';
  rpcUrl: string;
  contractId: string;
  secretKey: string;
  enabled: boolean;
}

export interface ContractResult {
  success: boolean;
  txHash?: string;
  ledger?: number;
  error?: string;
}

/** How long (ms) we poll for a submitted transaction before giving up. */
const POLL_TIMEOUT_MS = 30_000;

@Injectable()
export class SorobanService implements OnModuleInit {
  private readonly logger = new Logger(SorobanService.name);
  private config: StellarConfig;

  constructor(private readonly configService: ConfigService) {}

  onModuleInit() {
    const network = this.configService.get<string>(
      'STELLAR_NETWORK',
      'testnet',
    ) as StellarConfig['network'];

    const defaultRpc =
      network === 'mainnet'
        ? 'https://soroban-mainnet.stellar.org'
        : network === 'futurenet'
          ? 'https://soroban-futurenet.stellar.org'
          : 'https://soroban-testnet.stellar.org';

    const rpcUrl = this.configService.get<string>(
      'SOROBAN_RPC_URL',
      defaultRpc,
    );
    const contractId = this.configService.get<string>(
      'ASSETSUP_CONTRACT_ID',
      '',
    );
    const secretKey = this.configService.get<string>('STELLAR_SECRET_KEY', '');

    this.config = {
      network,
      rpcUrl,
      contractId,
      secretKey,
      enabled: !!secretKey && !!contractId,
    };

    if (this.config.enabled) {
      this.logger.log(
        `SorobanService enabled — network: ${network}, contract: ${contractId}`,
      );
    } else {
      this.logger.warn(
        'SorobanService disabled — STELLAR_SECRET_KEY or ASSETSUP_CONTRACT_ID not set',
      );
    }
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  getConfig(): Omit<StellarConfig, 'secretKey'> {
    const { secretKey: _omit, ...safe } = this.config;
    return safe;
  }

  /**
   * Register an asset on-chain via the `register_asset` contract entrypoint.
   *
   * When the service is disabled (no secret key or contract id configured) the
   * call is a no-op and returns `{ success: true }` so local development and
   * unit tests that don't set Stellar env vars keep working.
   */
  async registerAsset(assetData: {
    name: string;
    assetTag: string;
    description?: string;
    category?: string;
  }): Promise<ContractResult> {
    if (!this.config.enabled) {
      this.logger.debug('registerAsset called in disabled mode — no-op');
      return { success: true };
    }

    return withRetry(
      async (attempt) => {
        this.logger.log(
          `registerAsset attempt ${attempt}: ${assetData.assetTag} (${assetData.name})`,
        );

        const server = new SorobanRpc.Server(this.config.rpcUrl);
        const keypair = Keypair.fromSecret(this.config.secretKey);
        const account = await server.getAccount(keypair.publicKey());

        const contract = new Contract(this.config.contractId);
        const networkPassphrase = this.networkPassphrase();

        const args: xdr.ScVal[] = [
          nativeToScVal(assetData.assetTag, { type: 'string' }),
          nativeToScVal(assetData.name, { type: 'string' }),
          nativeToScVal(assetData.description ?? '', { type: 'string' }),
          nativeToScVal(assetData.category ?? '', { type: 'string' }),
        ];

        const tx = new TransactionBuilder(account, {
          fee: BASE_FEE,
          networkPassphrase,
        })
          .addOperation(contract.call('register_asset', ...args))
          .setTimeout(30)
          .build();

        // Simulate first to get the resource footprint
        const sim = await server.simulateTransaction(tx);
        if (SorobanRpc.Api.isSimulationError(sim)) {
          throw new Error(`Simulation failed: ${sim.error}`);
        }

        const prepared = SorobanRpc.assembleTransaction(tx, sim).build();
        prepared.sign(keypair);

        const sendResult = await server.sendTransaction(prepared);
        if (sendResult.status === 'ERROR') {
          throw new Error(
            `sendTransaction error: ${JSON.stringify(sendResult.errorResult)}`,
          );
        }

        const confirmed = await this.pollTransaction(server, sendResult.hash);
        return {
          success: true,
          txHash: confirmed.txHash,
          ledger: confirmed.ledger,
        };
      },
      { isRetryable: isRetryableError },
    ).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`registerAsset failed: ${message}`);
      return { success: false, error: message };
    });
  }

  /**
   * Read an asset record from the chain via a read-only simulation of
   * `get_asset`. Returns `{ success: true, data: null }` when disabled.
   */
  async getAsset(
    assetId: string,
  ): Promise<ContractResult & { data?: unknown }> {
    if (!this.config.enabled) {
      return { success: true, data: null };
    }

    return withRetry(
      async (attempt) => {
        this.logger.log(`getAsset attempt ${attempt}: ${assetId}`);

        const server = new SorobanRpc.Server(this.config.rpcUrl);
        const keypair = Keypair.fromSecret(this.config.secretKey);
        const account = await server.getAccount(keypair.publicKey());

        const contract = new Contract(this.config.contractId);
        const networkPassphrase = this.networkPassphrase();

        const tx = new TransactionBuilder(account, {
          fee: BASE_FEE,
          networkPassphrase,
        })
          .addOperation(
            contract.call(
              'get_asset',
              nativeToScVal(assetId, { type: 'string' }),
            ),
          )
          .setTimeout(30)
          .build();

        const sim = await server.simulateTransaction(tx);
        if (SorobanRpc.Api.isSimulationError(sim)) {
          throw new Error(`Simulation failed: ${sim.error}`);
        }

        // For read-only calls the result is in the simulation return value
        const returnVal = SorobanRpc.Api.isSimulationSuccess(sim)
          ? sim.result?.retval
          : null;

        return { success: true, data: returnVal ?? null };
      },
      { isRetryable: isRetryableError },
    ).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`getAsset failed: ${message}`);
      return { success: false, error: message, data: null };
    });
  }

  /**
   * Check whether the RPC endpoint is reachable. Returns `true` when disabled
   * so health checks pass in environments that don't configure Stellar.
   */
  async healthCheck(): Promise<boolean> {
    if (!this.config.enabled) {
      return true;
    }

    try {
      const server = new SorobanRpc.Server(this.config.rpcUrl);
      await server.getHealth();
      return true;
    } catch {
      return false;
    }
  }

  // ── private helpers ─────────────────────────────────────────────────────

  private networkPassphrase(): string {
    switch (this.config.network) {
      case 'mainnet':
        return Networks.PUBLIC;
      case 'futurenet':
        return Networks.FUTURENET;
      default:
        return Networks.TESTNET;
    }
  }

  private async pollTransaction(
    server: SorobanRpc.Server,
    txHash: string,
  ): Promise<{ txHash: string; ledger: number }> {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const status = await server.getTransaction(txHash);
      if (status.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
        return { txHash, ledger: status.ledger };
      }
      if (status.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`Transaction ${txHash} failed on-chain`);
      }
      // NOT_FOUND means still pending — wait and retry
      await new Promise((r) => setTimeout(r, 1_000));
    }
    throw new Error(`Timed out waiting for transaction ${txHash}`);
  }
}
