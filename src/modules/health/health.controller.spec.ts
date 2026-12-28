import { Test, TestingModule } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { DATABASE_CONNECTION } from "@common/database/database.module";
import { REDIS_CLIENT } from "@common/redis/redis.module";
import { SponsorService } from "@modules/relay/sponsor.service";
import { HealthController } from "./health.controller";

describe("HealthController", () => {
  let controller: HealthController;
  let mockDb: any;
  let mockRedis: any;
  let mockSponsor: any;

  beforeEach(async () => {
    mockDb = { execute: jest.fn().mockResolvedValue([{ "?column?": 1 }]) };
    mockRedis = { ping: jest.fn().mockResolvedValue("PONG") };
    mockSponsor = {
      enabled: true,
      server: {
        getHealth: jest.fn().mockResolvedValue({
          status: "healthy",
          latestLedger: 123456,
        }),
      },
    };

    const mockConfig = {
      get: jest.fn((key: string) => {
        if (key === "FACTORY_CONTRACT_ID")
          return "CCO7K4BCHDU2U2VBTHA3WWICUAWWO76SNJMFSVFT2GDRWOZ2RRIMATH7";
        if (key === "POLICY_CONTRACT_ID")
          return "CBF5XN5B6TZ4ZKWGOAZZMA3SZDE3BAY6Z35VZCMYG75XZ7DZ4XK36JYA";
        return null;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: DATABASE_CONNECTION, useValue: mockDb },
        { provide: REDIS_CLIENT, useValue: mockRedis },
        { provide: SponsorService, useValue: mockSponsor },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it("reports ok when db, redis, and rpc are healthy", async () => {
    const res = await controller.check();
    expect(res.status).toBe("ok");
    expect(res.checks).toEqual({
      db: "up",
      redis: "up",
      rpc: "up",
      sponsor: "configured",
    });
    expect(res.latestLedger).toBe(123456);
    expect(res.contracts.factoryContractId).toBe(
      "CCO7K4BCHDU2U2VBTHA3WWICUAWWO76SNJMFSVFT2GDRWOZ2RRIMATH7",
    );
  });

  it("reports degraded cleanly when dependencies fail", async () => {
    mockDb.execute.mockRejectedValueOnce(new Error("db down"));
    mockRedis.ping.mockRejectedValueOnce(new Error("redis down"));

    const res = await controller.check();
    expect(res.status).toBe("degraded");
    expect(res.checks.db).toBe("down");
    expect(res.checks.redis).toBe("down");
    expect(res.checks.rpc).toBe("up");
  });
});
