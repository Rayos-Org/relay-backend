import { Test, TestingModule } from "@nestjs/testing";
import { PolicyService } from "./policy.service";
import { ConfigService } from "@nestjs/config";
import { BadRequestException } from "@nestjs/common";

describe("PolicyService", () => {
  let service: PolicyService;
  let mockConfig: any;

  beforeEach(async () => {
    mockConfig = {
      get: jest.fn((key: string) => {
        if (key === "SOROBAN_RPC_URL") return "https://soroban-testnet.stellar.org";
        if (key === "STELLAR_NETWORK_PASSPHRASE") return "Test SDF Network ; September 2015";
        if (key === "POLICY_CONTRACT_ID") return "CBIVUPL6T6GF4UFOVFOUVVORTQC5QB3LPXF27FHZWPLSMTZXLWHB7HZP";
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

  it("throws BadRequestException for invalid wallet address", async () => {
    await expect(
      service.getPolicyForWallet("invalid_address"),
    ).rejects.toThrow(BadRequestException);
  });

  it("returns null policy when POLICY_CONTRACT_ID is not configured", async () => {
    (service as any).policyContractId = undefined;
    const res = await service.getPolicyForWallet("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");
    expect(res.policyContractId).toBeNull();
    expect(res.spendLimit).toBeNull();
  });
});
