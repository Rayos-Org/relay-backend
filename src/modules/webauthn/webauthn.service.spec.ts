import { Test, TestingModule } from "@nestjs/testing";
import { WebAuthnService } from "./webauthn.service";
import { ConfigService } from "@nestjs/config";
import { REDIS_CLIENT } from "@common/redis/redis.module";
import { DATABASE_CONNECTION } from "@common/database/database.module";

describe("WebAuthnService", () => {
  let service: WebAuthnService;
  let mockRedis: any;
  let mockDb: any;
  let mockConfig: any;

  beforeEach(async () => {
    mockRedis = {
      set: jest.fn().mockResolvedValue("OK"),
      get: jest.fn().mockResolvedValue("mock_challenge"),
    };

    mockDb = {};

    mockConfig = {
      get: jest.fn((key: string) => {
        if (key === "WEBAUTHN_RP_ID") return "localhost, rayos-web.vercel.app";
        if (key === "WEBAUTHN_ORIGIN")
          return "http://localhost:3000, https://rayos-web.vercel.app";
        return null;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WebAuthnService,
        { provide: REDIS_CLIENT, useValue: mockRedis },
        { provide: DATABASE_CONNECTION, useValue: mockDb },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    service = module.get<WebAuthnService>(WebAuthnService);
  });

  it("parses comma-separated rpIds and expectedOrigins", () => {
    expect((service as any).rpIds).toEqual([
      "localhost",
      "rayos-web.vercel.app",
    ]);
    expect((service as any).expectedOrigins).toEqual([
      "http://localhost:3000",
      "https://rayos-web.vercel.app",
    ]);
  });

  it("generates registration options and stores challenge in Redis", async () => {
    const opts = await service.getRegistrationOptions({
      userHandle: "user123",
      userName: "alice",
    });

    expect(opts.challenge).toBeDefined();
    expect(opts.rp.id).toBe("localhost");
    expect(mockRedis.set).toHaveBeenCalledWith(
      "webauthn:challenge:reg:user123",
      opts.challenge,
      "EX",
      300,
    );
  });

  it("generates authentication options and stores challenge in Redis", async () => {
    const opts = await service.getAuthenticationOptions({
      userHandle: "user123",
    });

    expect(opts.challenge).toBeDefined();
    expect(mockRedis.set).toHaveBeenCalledWith(
      expect.stringContaining("webauthn:challenge:auth:"),
      opts.challenge,
      "EX",
      300,
    );
  });
});
