import { Test, TestingModule } from "@nestjs/testing";
import { RecoveryService } from "./recovery.service";
import { PolicyService } from "../policy/policy.service";
import { SponsorService } from "../relay/sponsor.service";
import { DATABASE_CONNECTION } from "@common/database/database.module";
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { getQueueToken } from "@nestjs/bullmq";
import { Keypair } from "@stellar/stellar-sdk";

const WALLET = "CDD4KNFQAMRFUOOJUFRK43PYUBM7WAHBLWDRMYUV5T75PHYNCNPDRZCL";
const POLICY = "CBF5XN5B6TZ4ZKWGOAZZMA3SZDE3BAY6Z35VZCMYG75XZ7DZ4XK36JYA";
const G1 = Keypair.random().publicKey();
const G2 = Keypair.random().publicKey();
const OUTSIDER = Keypair.random().publicKey();

describe("RecoveryService", () => {
  let service: RecoveryService;
  let mockDb: any;
  let mockQueue: any;
  let mockPolicyService: any;
  let mockSponsorService: any;

  beforeEach(async () => {
    mockDb = {
      insert: jest.fn().mockReturnThis(),
      values: jest.fn().mockResolvedValue(true),
      select: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn(),
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
    };

    mockQueue = {
      add: jest.fn().mockResolvedValue(true),
    };

    mockPolicyService = {
      configuredPolicyContractId: POLICY,
      getGuardians: jest.fn().mockResolvedValue([G1, G2]),
      isGuardian: jest.fn(
        async (_wallet: string, guardian: string) =>
          guardian === G1 || guardian === G2,
      ),
      getRecoveryThreshold: jest.fn().mockResolvedValue(2),
      getRecoveryTimelock: jest.fn().mockResolvedValue(3600),
    };

    mockSponsorService = {
      enabled: true,
      invoke: jest.fn().mockResolvedValue({
        txHash: "onchain_exec_tx_hash",
        status: "SUCCESS",
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RecoveryService,
        { provide: DATABASE_CONNECTION, useValue: mockDb },
        { provide: getQueueToken("recovery"), useValue: mockQueue },
        { provide: PolicyService, useValue: mockPolicyService },
        { provide: SponsorService, useValue: mockSponsorService },
      ],
    }).compile();

    service = module.get<RecoveryService>(RecoveryService);
  });

  it("rejects invalid contract address and unauthorized proposer guardian", async () => {
    await expect(
      service.proposeRecovery({
        walletAddress: "invalid",
        newSigner: "cred_new",
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.proposeRecovery({
        walletAddress: WALLET,
        newSigner: "cred_new",
        guardianAddress: OUTSIDER,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it("proposes recovery notifying only real on-chain guardians", async () => {
    const res = await service.proposeRecovery({
      walletAddress: WALLET,
      newSigner: "new_cred_id",
      guardianAddress: G1,
    });

    expect(res.proposalId).toBeDefined();
    expect(res.guardianCount).toBe(2);
    expect(mockDb.insert).toHaveBeenCalled();
    // Should notify G2 (skipping proposer G1) + schedule expire-proposal
    expect(mockQueue.add).toHaveBeenCalledWith(
      "notify-guardian",
      expect.objectContaining({ guardianAddress: G2 }),
    );
    expect(mockQueue.add).not.toHaveBeenCalledWith(
      "notify-guardian",
      expect.objectContaining({ guardianAddress: "guardian_address_1" }),
    );
    expect(mockQueue.add).toHaveBeenCalledWith(
      "expire-proposal",
      expect.objectContaining({ proposalId: res.proposalId }),
      expect.any(Object),
    );
  });

  it("rejects non-guardian approval and duplicate guardian approval", async () => {
    const expiresAt = new Date(Date.now() + 3_600_000);
    mockDb.limit.mockResolvedValue([
      {
        proposal_id: "prop1",
        wallet_address: WALLET,
        approvals: [
          { guardianAddress: G1, approvedAt: new Date().toISOString() },
        ],
        status: "pending",
        timelock_expires_at: expiresAt,
      },
    ]);

    await expect(
      service.approveRecovery({
        walletAddress: WALLET,
        proposalId: "prop1",
        guardianAddress: OUTSIDER,
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.approveRecovery({
        walletAddress: WALLET,
        proposalId: "prop1",
        guardianAddress: G1,
      }),
    ).rejects.toThrow(/already approved/);
  });

  it("approves recovery and updates status when on-chain threshold is reached", async () => {
    const expiresAt = new Date(Date.now() + 3_600_000);
    mockDb.limit.mockResolvedValueOnce([
      {
        proposal_id: "prop1",
        wallet_address: WALLET,
        approvals: [
          { guardianAddress: G1, approvedAt: new Date().toISOString() },
        ],
        status: "pending",
        timelock_expires_at: expiresAt,
      },
    ]);

    const res = await service.approveRecovery({
      walletAddress: WALLET,
      proposalId: "prop1",
      guardianAddress: G2,
    });

    expect(res.approvalsCount).toBe(2);
    expect(res.threshold).toBe(2);
    expect(res.status).toBe("approved");
    expect(mockDb.update).toHaveBeenCalled();
  });

  it("returns latest recovery status for wallet or throws NotFoundException", async () => {
    mockDb.limit.mockResolvedValueOnce([
      {
        proposal_id: "prop1",
        wallet_address: WALLET,
        status: "pending",
        timelock_expires_at: new Date(),
        approvals: [],
      },
    ]);

    const res = await service.getLatestRecoveryStatusForWallet(WALLET);
    expect(res.proposalId).toBe("prop1");

    mockDb.limit.mockResolvedValueOnce([]);
    await expect(
      service.getLatestRecoveryStatusForWallet(WALLET),
    ).rejects.toThrow(NotFoundException);
  });

  it("executes on-chain recovery only after threshold & timelock expire", async () => {
    const futureDate = new Date(Date.now() + 10_000_000);
    mockDb.limit.mockResolvedValueOnce([
      {
        proposal_id: "42",
        wallet_address: WALLET,
        status: "approved",
        timelock_expires_at: futureDate,
        approvals: [
          { guardianAddress: G1, approvedAt: new Date().toISOString() },
          { guardianAddress: G2, approvedAt: new Date().toISOString() },
        ],
      },
    ]);

    await expect(
      service.executeRecovery({ walletAddress: WALLET, proposalId: "42" }),
    ).rejects.toThrow(/Timelock has not expired yet/);

    const pastDate = new Date(Date.now() - 60_000);
    mockDb.limit.mockResolvedValueOnce([
      {
        proposal_id: "42",
        wallet_address: WALLET,
        status: "approved",
        timelock_expires_at: pastDate,
        approvals: [
          { guardianAddress: G1, approvedAt: new Date().toISOString() },
          { guardianAddress: G2, approvedAt: new Date().toISOString() },
        ],
      },
    ]);

    const res = await service.executeRecovery({
      walletAddress: WALLET,
      proposalId: "42",
    });

    expect(res.status).toBe("executed");
    expect(res.txHash).toBe("onchain_exec_tx_hash");
    expect(mockSponsorService.invoke).toHaveBeenCalledWith(
      POLICY,
      "execute_recovery",
      expect.any(Array),
    );
    expect(mockDb.update).toHaveBeenCalled();
  });
});
