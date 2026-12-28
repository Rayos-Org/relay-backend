import { Injectable, Logger, BadRequestException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  Address,
  BASE_FEE,
  Contract,
  StrKey,
  TransactionBuilder,
  Account,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const SIMULATION_SOURCE =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

@Injectable()
export class PolicyService {
  private readonly logger = new Logger(PolicyService.name);
  private readonly rpcServer: rpc.Server;
  private readonly networkPassphrase: string;
  private readonly policyContractId?: string;
  private readonly nativeTokenContractId: string;

  constructor(private readonly configService: ConfigService) {
    const rpcUrl = this.configService.get<string>("SOROBAN_RPC_URL")!;
    this.rpcServer = new rpc.Server(rpcUrl, {
      allowHttp: rpcUrl.startsWith("http://"),
    });
    this.networkPassphrase = this.configService.get<string>(
      "STELLAR_NETWORK_PASSPHRASE",
    )!;
    this.policyContractId =
      this.configService.get<string>("POLICY_CONTRACT_ID");
    this.nativeTokenContractId =
      this.configService.get<string>("NATIVE_TOKEN_CONTRACT_ID") ??
      "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  }

  get configuredPolicyContractId(): string | undefined {
    return this.policyContractId;
  }

  private async simulatePolicyCall(
    method: string,
    ...args: xdr.ScVal[]
  ): Promise<xdr.ScVal | null> {
    if (!this.policyContractId) return null;
    const contract = new Contract(this.policyContractId);
    const tx = new TransactionBuilder(new Account(SIMULATION_SOURCE, "0"), {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await this.rpcServer.simulateTransaction(tx);
    if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
      return sim.result.retval;
    }
    return null;
  }

  async getGuardians(walletAddress: string): Promise<string[]> {
    if (!StrKey.isValidContract(walletAddress)) {
      throw new BadRequestException("Invalid wallet address");
    }
    try {
      const retval = await this.simulatePolicyCall(
        "get_guardians",
        new Address(walletAddress).toScVal(),
      );
      if (!retval || retval.type === "scvVoid") return [];
      const native = scValToNative(retval);
      return Array.isArray(native) ? native.map((g) => String(g)) : [];
    } catch (err: any) {
      this.logger.warn(
        `Failed to query guardians for wallet ${walletAddress}: ${err.message}`,
      );
      return [];
    }
  }

  async isGuardian(
    walletAddress: string,
    guardianAddress: string,
  ): Promise<boolean> {
    if (!StrKey.isValidContract(walletAddress)) {
      throw new BadRequestException("Invalid wallet address");
    }
    if (
      !StrKey.isValidEd25519PublicKey(guardianAddress) &&
      !StrKey.isValidContract(guardianAddress)
    ) {
      return false;
    }
    try {
      const retval = await this.simulatePolicyCall(
        "is_guardian",
        new Address(walletAddress).toScVal(),
        new Address(guardianAddress).toScVal(),
      );
      return retval ? Boolean(scValToNative(retval)) : false;
    } catch (err: any) {
      this.logger.warn(
        `Failed to verify guardian ${guardianAddress} for ${walletAddress}: ${err.message}`,
      );
      return false;
    }
  }

  async getRecoveryThreshold(walletAddress: string): Promise<number> {
    if (!StrKey.isValidContract(walletAddress)) {
      throw new BadRequestException("Invalid wallet address");
    }
    try {
      const retval = await this.simulatePolicyCall(
        "get_recovery_threshold",
        new Address(walletAddress).toScVal(),
      );
      if (!retval || retval.type === "scvVoid") return 2;
      return Number(scValToNative(retval));
    } catch {
      return 2;
    }
  }

  async getRecoveryTimelock(walletAddress: string): Promise<number> {
    if (!StrKey.isValidContract(walletAddress)) {
      throw new BadRequestException("Invalid wallet address");
    }
    try {
      const retval = await this.simulatePolicyCall(
        "get_recovery_timelock",
        new Address(walletAddress).toScVal(),
      );
      if (!retval || retval.type === "scvVoid") return 172_800;
      return Number(scValToNative(retval));
    } catch {
      return 172_800;
    }
  }

  async isAllowListEnabled(walletAddress: string): Promise<boolean> {
    if (!StrKey.isValidContract(walletAddress)) {
      throw new BadRequestException("Invalid wallet address");
    }
    try {
      const retval = await this.simulatePolicyCall(
        "is_allow_list_enabled",
        new Address(walletAddress).toScVal(),
      );
      return retval ? Boolean(scValToNative(retval)) : false;
    } catch {
      return false;
    }
  }

  async getPolicyForWallet(walletAddress: string, tokenAddress?: string) {
    if (!StrKey.isValidContract(walletAddress)) {
      throw new BadRequestException("Invalid wallet address");
    }

    if (!this.policyContractId) {
      return {
        wallet: walletAddress,
        policyContractId: null,
        spendLimit: null,
        guardians: [],
        recoveryThreshold: 2,
        recoveryTimelockSecs: 172_800,
        allowListEnabled: false,
      };
    }

    const token = tokenAddress ?? this.nativeTokenContractId;
    let spendLimit = null;

    try {
      const retval = await this.simulatePolicyCall(
        "get_spend_limit",
        new Address(walletAddress).toScVal(),
        new Address(token).toScVal(),
      );
      if (retval && retval.type !== "scvVoid") {
        const native: any = scValToNative(retval);
        if (native) {
          spendLimit = {
            amount: String(native.amount),
            windowSecs: String(native.window_secs),
            currentAccumulated: String(native.current_accumulated),
            currentWindowStart: String(native.current_window_start),
          };
        }
      }
    } catch (err: any) {
      this.logger.warn(
        `Failed to query spend limit for wallet ${walletAddress}: ${err.message}`,
      );
    }

    const [
      guardians,
      recoveryThreshold,
      recoveryTimelockSecs,
      allowListEnabled,
    ] = await Promise.all([
      this.getGuardians(walletAddress),
      this.getRecoveryThreshold(walletAddress),
      this.getRecoveryTimelock(walletAddress),
      this.isAllowListEnabled(walletAddress),
    ]);

    return {
      wallet: walletAddress,
      policyContractId: this.policyContractId,
      token,
      spendLimit,
      guardians,
      recoveryThreshold,
      recoveryTimelockSecs,
      allowListEnabled,
    };
  }
}
