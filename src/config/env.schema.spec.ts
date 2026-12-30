import { envSchema } from "./env.schema";

describe("envSchema", () => {
  const baseEnv = {
    DATABASE_URL: "postgresql://user:pass@localhost:5432/rayos",
    REDIS_URL: "rediss://default:token@example.upstash.io:6379",
    SOROBAN_RPC_URL: "https://soroban-testnet.stellar.org",
    WEBAUTHN_RP_ID: "rayos-web.vercel.app",
    WEBAUTHN_ORIGIN: "https://rayos-web.vercel.app",
  };

  it("accepts v2.1 contract IDs cleanly", () => {
    const parsed = envSchema.parse({
      ...baseEnv,
      FACTORY_CONTRACT_ID:
        "CCO7K4BCHDU2U2VBTHA3WWICUAWWO76SNJMFSVFT2GDRWOZ2RRIMATH7",
      POLICY_CONTRACT_ID:
        "CBF5XN5B6TZ4ZKWGOAZZMA3SZDE3BAY6Z35VZCMYG75XZ7DZ4XK36JYA",
    });

    expect(parsed.FACTORY_CONTRACT_ID).toBe(
      "CCO7K4BCHDU2U2VBTHA3WWICUAWWO76SNJMFSVFT2GDRWOZ2RRIMATH7",
    );
    expect(parsed.POLICY_CONTRACT_ID).toBe(
      "CBF5XN5B6TZ4ZKWGOAZZMA3SZDE3BAY6Z35VZCMYG75XZ7DZ4XK36JYA",
    );
  });

  it("normalizes whitespace, quotes, wrapping parens, and empty optional strings", () => {
    const parsed = envSchema.parse({
      ...baseEnv,
      FACTORY_CONTRACT_ID:
        " `CCO7K4BCHDU2U2VBTHA3WWICUAWWO76SNJMFSVFT2GDRWOZ2RRIMATH7` ",
      POLICY_CONTRACT_ID:
        "(CBF5XN5B6TZ4ZKWGOAZZMA3SZDE3BAY6Z35VZCMYG75XZ7DZ4XK36JYA)",
      NATIVE_TOKEN_CONTRACT_ID: "   ",
    });

    expect(parsed.FACTORY_CONTRACT_ID).toBe(
      "CCO7K4BCHDU2U2VBTHA3WWICUAWWO76SNJMFSVFT2GDRWOZ2RRIMATH7",
    );
    expect(parsed.POLICY_CONTRACT_ID).toBe(
      "CBF5XN5B6TZ4ZKWGOAZZMA3SZDE3BAY6Z35VZCMYG75XZ7DZ4XK36JYA",
    );
    expect(parsed.NATIVE_TOKEN_CONTRACT_ID).toBeUndefined();
  });

  it("supports comma-separated origins in WEBAUTHN_ORIGIN", () => {
    const parsed = envSchema.parse({
      ...baseEnv,
      WEBAUTHN_ORIGIN:
        "https://rayos-web.vercel.app, https://rayos-demo-app.vercel.app",
    });
    expect(parsed.WEBAUTHN_ORIGIN).toContain(
      "https://rayos-demo-app.vercel.app",
    );
  });

  it("rejects malformed contract IDs with POLICY_CONTRACT_ID path", () => {
    const res = envSchema.safeParse({
      ...baseEnv,
      POLICY_CONTRACT_ID: "TOO_SHORT",
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0]?.path).toEqual(["POLICY_CONTRACT_ID"]);
    }
  });
});
