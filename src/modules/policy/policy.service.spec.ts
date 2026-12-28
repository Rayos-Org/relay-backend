import { Test, TestingModule } from "@nestjs/testing";
import { PolicyService } from "./policy.service";
import { ConfigService } from "@nestjs/config";
import { BadRequestException } from "@nestjs/common";
import { Keypair } from "@stellar/stellar-sdk";

const TEST_WALLET = "CDD4KNFQAMRFUOOJUFRK43PYUBM7WAHBLWDRMYUV5T75PHYNCNPDRZCL";
const TEST_POLICY = "CBF5XN5B6TZ4ZKWGOAZZMA3SZDE3BAY6Z35VZCMYG75XZ7DZ4XK36JYA";

describe("PolicyService", () => {
  let service: PolicyService;
  let mockConfig: any;

  beforeEach(async () => {
    mockConfig = {
      get: jest.fn((key: string) => {
        if (key === "SOROBAN_RPC_URL")
          return "https://soroban-testnet.stellar.org";
        if (key === "STELLAR_NETWORK_PASSPHRASE")
          return "Test SDF Network ; September 2015";
        if (key === "POLICY_CONTRACT_ID") return TEST_POLICY;
        return null;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PolicyService,
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    service = module.get<PolicyService>(PolicyService);
  });

  it("throws BadRequestException for invalid wallet address across policy readers", async () => {
    await expect(service.getPolicyForWallet("invalid_address")).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.getGuardians("invalid_address")).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.isGuardian("invalid_address", Keypair.random().publicKey()),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.getRecoveryThreshold("invalid_address"),
    ).rejects.toThrow(BadRequestException);
  });

  it("returns false cleanly when isGuardian receives a malformed guardian address", async () => {
    const res = await service.isGuardian(TEST_WALLET, "not-a-stellar-key");
    expect(res).toBe(false);
  });

  it("returns default/null policy structure when POLICY_CONTRACT_ID is not configured", async () => {
    (service as any).policyContractId = undefined;
    const res = await service.getPolicyForWallet(TEST_WALLET);
    expect(res.policyContractId).toBeNull();
    expect(res.spendLimit).toBeNull();
    expect(res.guardians).toEqual([]);
    expect(res.recoveryThreshold).toBe(2);
    expect(res.recoveryTimelockSecs).toBe(172_800);
    expect(res.allowListEnabled).toBe(false);
  });
});
