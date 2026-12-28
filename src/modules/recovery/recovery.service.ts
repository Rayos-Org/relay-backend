import {
  Injectable,
  Inject,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  Logger,
} from "@nestjs/common";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { desc, eq } from "drizzle-orm";
import { Queue } from "bullmq";
import { InjectQueue } from "@nestjs/bullmq";
import { Address, nativeToScVal, StrKey } from "@stellar/stellar-sdk";
import * as schema from "../../drizzle/schema";
import { DATABASE_CONNECTION } from "@common/database/database.module";
import {
  ProposeRecoveryDto,
  ApproveRecoveryDto,
  ExecuteRecoveryDto,
} from "@common/schemas/recovery.schema";
import { PolicyService } from "../policy/policy.service";
import { SponsorService } from "../relay/sponsor.service";
import * as crypto from "crypto";

@Injectable()
export class RecoveryService {
  private readonly logger = new Logger(RecoveryService.name);

  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: NodePgDatabase<typeof schema>,
    @InjectQueue("recovery") private readonly recoveryQueue: Queue,
    private readonly policyService: PolicyService,
    private readonly sponsorService: SponsorService,
  ) {}

  async proposeRecovery(dto: ProposeRecoveryDto) {
    if (!StrKey.isValidContract(dto.walletAddress)) {
      throw new BadRequestException("Invalid Soroban wallet contract address");
    }

    const guardians = await this.policyService.getGuardians(dto.walletAddress);
    if (dto.guardianAddress) {
      const authorized = await this.policyService.isGuardian(
        dto.walletAddress,
        dto.guardianAddress,
      );
      if (!authorized) {
        throw new ForbiddenException(
          "Caller is not a registered on-chain guardian for this wallet",
        );
      }
    }

    const timelockSecs = await this.policyService.getRecoveryTimelock(
      dto.walletAddress,
    );
    const proposalId =
      dto.onChainProposalId !== undefined
        ? String(dto.onChainProposalId)
        : crypto.randomBytes(16).toString("hex");
    const timelockExpiresAt = new Date(Date.now() + timelockSecs * 1000);

    const initialApprovals = dto.guardianAddress
      ? [
          {
            guardianAddress: dto.guardianAddress,
            approvedAt: new Date().toISOString(),
          },
        ]
      : [];

    await this.db.insert(schema.recoveryProposals).values({
      proposal_id: proposalId,
      wallet_address: dto.walletAddress,
      new_signer: dto.newSigner.slice(0, 56),
      approvals: initialApprovals,
      timelock_expires_at: timelockExpiresAt,
      status: "pending",
    });

    // Notify only real guardians registered on-chain for this wallet
    for (const guardianAddress of guardians) {
      if (guardianAddress === dto.guardianAddress) continue;
      await this.recoveryQueue.add("notify-guardian", {
        guardianAddress,
        proposalId,
        walletAddress: dto.walletAddress,
        newSigner: dto.newSigner,
        timelockExpiresAt,
      });
    }

    // Schedule expiration 1 hour after timelock
    await this.recoveryQueue.add(
      "expire-proposal",
      { proposalId },
      { delay: timelockSecs * 1000 + 3_600_000 },
    );

    return {
      proposalId,
      timelockExpiresAt: timelockExpiresAt.toISOString(),
      guardianCount: guardians.length,
    };
  }

  async approveRecovery(dto: ApproveRecoveryDto) {
    const [proposal] = await this.db
      .select()
      .from(schema.recoveryProposals)
      .where(eq(schema.recoveryProposals.proposal_id, dto.proposalId))
      .limit(1);

    if (!proposal) {
      throw new NotFoundException("Proposal not found");
    }

    if (proposal.wallet_address !== dto.walletAddress) {
      throw new BadRequestException("Wallet address does not match proposal");
    }

    if (proposal.status !== "pending") {
      throw new BadRequestException(`Proposal is already ${proposal.status}`);
    }

    const isAuthorized = await this.policyService.isGuardian(
      dto.walletAddress,
      dto.guardianAddress,
    );
    if (!isAuthorized) {
      throw new ForbiddenException(
        "Address is not a registered on-chain guardian for this wallet",
      );
    }

    const approvals = [...((proposal.approvals as any[]) ?? [])];
    if (approvals.find((a) => a.guardianAddress === dto.guardianAddress)) {
      throw new BadRequestException("Guardian already approved");
    }

    approvals.push({
      guardianAddress: dto.guardianAddress,
      approvedAt: new Date().toISOString(),
    });

    const threshold = await this.policyService.getRecoveryThreshold(
      dto.walletAddress,
    );
    let newStatus = proposal.status;

    if (approvals.length >= threshold) {
      newStatus = "approved";

      const timeRemaining = proposal.timelock_expires_at.getTime() - Date.now();
      const delay = timeRemaining > 0 ? timeRemaining : 0;

      await this.recoveryQueue.add(
        "execute-recovery",
        { proposalId: dto.proposalId },
        { delay },
      );
    }

    await this.db
      .update(schema.recoveryProposals)
      .set({ approvals, status: newStatus, updated_at: new Date() })
      .where(eq(schema.recoveryProposals.proposal_id, dto.proposalId));

    return {
      approvalsCount: approvals.length,
      threshold,
      status: newStatus,
    };
  }

  async getRecoveryStatus(proposalId: string) {
    const [proposal] = await this.db
      .select()
      .from(schema.recoveryProposals)
      .where(eq(schema.recoveryProposals.proposal_id, proposalId))
      .limit(1);

    if (!proposal) {
      throw new NotFoundException("Proposal not found");
    }

    return {
      proposalId: proposal.proposal_id,
      status: proposal.status,
      timelockExpiresAt: proposal.timelock_expires_at.toISOString(),
      approvals: proposal.approvals,
    };
  }

  async getLatestRecoveryStatusForWallet(walletAddress: string) {
    const [proposal] = await this.db
      .select()
      .from(schema.recoveryProposals)
      .where(eq(schema.recoveryProposals.wallet_address, walletAddress))
      .orderBy(desc(schema.recoveryProposals.created_at))
      .limit(1);

    if (!proposal) {
      throw new NotFoundException("No recovery proposal found for this wallet");
    }

    return {
      proposalId: proposal.proposal_id,
      status: proposal.status,
      timelockExpiresAt: proposal.timelock_expires_at.toISOString(),
      approvals: proposal.approvals,
    };
  }

  async executeRecovery(dto: ExecuteRecoveryDto) {
    const [proposal] = await this.db
      .select()
      .from(schema.recoveryProposals)
      .where(eq(schema.recoveryProposals.proposal_id, dto.proposalId))
      .limit(1);

    if (!proposal) {
      throw new NotFoundException("Proposal not found");
    }

    if (proposal.wallet_address !== dto.walletAddress) {
      throw new BadRequestException("Wallet address does not match proposal");
    }

    if (proposal.status === "executed") {
      throw new BadRequestException("Proposal already executed");
    }
    if (proposal.status === "cancelled" || proposal.status === "expired") {
      throw new BadRequestException(`Proposal is ${proposal.status}`);
    }

    const threshold = await this.policyService.getRecoveryThreshold(
      dto.walletAddress,
    );
    const approvals = (proposal.approvals as any[]) ?? [];
    if (approvals.length < threshold) {
      throw new BadRequestException(
        `Threshold not met (${approvals.length}/${threshold})`,
      );
    }

    if (new Date() < proposal.timelock_expires_at) {
      throw new BadRequestException("Timelock has not expired yet");
    }

    let txHash: string | undefined;
    const onChainId =
      dto.onChainProposalId ??
      (/^\d+$/.test(proposal.proposal_id)
        ? Number(proposal.proposal_id)
        : undefined);
    const policyContractId = this.policyService.configuredPolicyContractId;

    if (
      onChainId !== undefined &&
      policyContractId &&
      this.sponsorService.enabled
    ) {
      const result = await this.sponsorService.invoke(
        policyContractId,
        "execute_recovery",
        [
          new Address(dto.walletAddress).toScVal(),
          nativeToScVal(BigInt(onChainId), { type: "u64" }),
        ],
      );
      if (result.status !== "SUCCESS") {
        throw new BadRequestException(
          `On-chain recovery execution ${result.status.toLowerCase()} (tx ${result.txHash})`,
        );
      }
      txHash = result.txHash;
      this.logger.log(
        `Executed on-chain recovery proposal #${onChainId} for ${dto.walletAddress} (tx ${txHash})`,
      );
    }

    await this.db
      .update(schema.recoveryProposals)
      .set({ status: "executed", updated_at: new Date() })
      .where(eq(schema.recoveryProposals.proposal_id, dto.proposalId));

    return {
      proposalId: proposal.proposal_id,
      status: "executed",
      txHash,
      executedAt: new Date().toISOString(),
    };
  }
}
