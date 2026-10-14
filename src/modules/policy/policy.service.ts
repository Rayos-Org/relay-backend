import { Injectable, Logger, BadRequestException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  Address,
  BASE_FEE,
  Contract,
  Operation,
  StrKey,
  TransactionBuilder,
  Account,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const SIMULATION_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

@Injectable()
export class PolicyService {
  private readonly logger = new Logger(PolicyService.name);
  private readonly rpcServer: rpc.Server;
  private readonly networkPassphrase: string;
  private readonly policyContractId?: string;
  private readonly nativeTokenContractId: string;

  constructor(private readonly configService: ConfigService) {
    const rpcUrl = this.configService.get<string>("SOROBAN_RPC_URL")!;
    this.rpcServer = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
    this.networkPassphrase = this.configService.get<string>("STELLAR_NETWORK_PASSPHRASE")!;
    this.policyContractId = this.configService.get<string>("POLICY_CONTRACT_ID");
    this.nativeTokenContractId =
      this.configService.get<string>("NATIVE_TOKEN_CONTRACT_ID") ??
      "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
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
      };
    }

    const token = tokenAddress ?? this.nativeTokenContractId;
    let spendLimit = null;

    try {
      const contract = new Contract(this.policyContractId);
      const tx = new TransactionBuilder(new Account(SIMULATION_SOURCE, "0"), {
        fee: BASE_FEE,
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(
          contract.call(
            "get_spend_limit",
            new Address(walletAddress).toScVal(),
            new Address(token).toScVal(),
          ),
        )
        .setTimeout(30)
        .build();

      const sim = await this.rpcServer.simulateTransaction(tx);
      if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
        const retval = sim.result.retval;
        if (retval.type !== "scvVoid") {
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
      }
    } catch (err: any) {
      this.logger.warn(`Failed to query policy for wallet ${walletAddress}: ${err.message}`);
    }

    return {
      wallet: walletAddress,
      policyContractId: this.policyContractId,
      token,
      spendLimit,
    };
  }
}
