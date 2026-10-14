import { Test, TestingModule } from "@nestjs/testing";
import { RecoveryService } from "./recovery.service";
import { DATABASE_CONNECTION } from "@common/database/database.module";
import { WebAuthnService } from "../webauthn/webauthn.service";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { getQueueToken } from "@nestjs/bullmq";

describe("RecoveryService", () => {
  let service: RecoveryService;
  let mockDb: any;
  let mockQueue: any;
  let mockWebAuthnService: any;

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

    mockWebAuthnService = {};

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RecoveryService,
        { provide: DATABASE_CONNECTION, useValue: mockDb },
        { provide: getQueueToken("recovery"), useValue: mockQueue },
        { provide: WebAuthnService, useValue: mockWebAuthnService },
      ],
    }).compile();

    service = module.get<RecoveryService>(RecoveryService);
  });

  it("proposes recovery, saves to db, and enqueues jobs", async () => {
    const res = await service.proposeRecovery({
      walletAddress: "C".padEnd(56, "A"),
      newSigner: "G".padEnd(56, "B"),
    });

    expect(res.proposalId).toBeDefined();
    expect(res.timelockExpiresAt).toBeDefined();
    expect(mockDb.insert).toHaveBeenCalled();
    expect(mockQueue.add).toHaveBeenCalledWith(
      "expire-proposal",
      expect.objectContaining({ proposalId: res.proposalId }),
      expect.any(Object),
    );
  });

  it("approves recovery and updates status when threshold reached", async () => {
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);

    mockDb.limit.mockResolvedValueOnce([
      {
        proposal_id: "prop1",
        wallet_address: "C".padEnd(56, "A"),
        approvals: [{ guardianAddress: "other_guardian", approvedAt: new Date().toISOString() }],
        status: "pending",
        timelock_expires_at: expiresAt,
      },
    ]);

    const res = await service.approveRecovery({
      walletAddress: "C".padEnd(56, "A"),
      proposalId: "prop1",
    });

    expect(res.approvalsCount).toBe(2);
    expect(res.status).toBe("approved");
    expect(mockDb.update).toHaveBeenCalled();
  });

  it("returns latest recovery status for wallet or throws NotFoundException", async () => {
    mockDb.limit.mockResolvedValueOnce([
      {
        proposal_id: "prop1",
        wallet_address: "C".padEnd(56, "A"),
        status: "pending",
        timelock_expires_at: new Date(),
        approvals: [],
      },
    ]);

    const res = await service.getLatestRecoveryStatusForWallet("C".padEnd(56, "A"));
    expect(res.proposalId).toBe("prop1");

    mockDb.limit.mockResolvedValueOnce([]);
    await expect(
      service.getLatestRecoveryStatusForWallet("C".padEnd(56, "B")),
    ).rejects.toThrow(NotFoundException);
  });

  it("executes recovery only after timelock has expired and threshold met", async () => {
    const futureDate = new Date();
    futureDate.setHours(futureDate.getHours() + 10);

    mockDb.limit.mockResolvedValueOnce([
      {
        proposal_id: "prop1",
        wallet_address: "C".padEnd(56, "A"),
        status: "approved",
        timelock_expires_at: futureDate,
        approvals: [1, 2],
      },
    ]);

    await expect(
      service.executeRecovery({
        walletAddress: "C".padEnd(56, "A"),
        proposalId: "prop1",
      }),
    ).rejects.toThrow(/Timelock has not expired yet/);

    const pastDate = new Date();
    pastDate.setHours(pastDate.getHours() - 1);

    mockDb.limit.mockResolvedValueOnce([
      {
        proposal_id: "prop1",
        wallet_address: "C".padEnd(56, "A"),
        status: "approved",
        timelock_expires_at: pastDate,
        approvals: [1, 2],
      },
    ]);

    const res = await service.executeRecovery({
      walletAddress: "C".padEnd(56, "A"),
      proposalId: "prop1",
    });

    expect(res.status).toBe("executed");
    expect(mockDb.update).toHaveBeenCalled();
  });
});
