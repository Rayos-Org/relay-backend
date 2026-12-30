import { z } from "zod";

function normalizeEnvValue(val: unknown): unknown {
  if (typeof val !== "string") return val;
  let cleaned = val.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
    (cleaned.startsWith("`") && cleaned.endsWith("`"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (
    cleaned.startsWith("(") &&
    cleaned.endsWith(")") &&
    !cleaned.includes("://")
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned === "" ? undefined : cleaned;
}

const cleanString = () => z.preprocess(normalizeEnvValue, z.string());

const optionalContractId = () =>
  z.preprocess(normalizeEnvValue, z.string().length(56).optional());

const optionalTrimmed = () =>
  z.preprocess(normalizeEnvValue, z.string().optional());

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().default(3000),

    // Database
    DATABASE_URL: z.preprocess(normalizeEnvValue, z.string().url()),

    // Redis
    REDIS_URL: optionalTrimmed(),
    REDIS_HOST: optionalTrimmed(),
    REDIS_PORT: z.coerce.number().optional(),

    // Soroban RPC
    SOROBAN_RPC_URL: z.preprocess(normalizeEnvValue, z.string().url()),

    // WebAuthn
    WEBAUTHN_RP_ID: cleanString().pipe(z.string().min(1)),
    WEBAUTHN_ORIGIN: cleanString().refine(
      (val) =>
        val
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .every((origin) => z.string().url().safeParse(origin).success),
      {
        message: "WEBAUTHN_ORIGIN must contain valid URL(s)",
      },
    ),

    // Stellar / contracts
    STELLAR_NETWORK_PASSPHRASE: z.preprocess(
      normalizeEnvValue,
      z.string().default("Test SDF Network ; September 2015"),
    ),
    FACTORY_CONTRACT_ID: optionalContractId(),
    POLICY_CONTRACT_ID: optionalContractId(),
    NATIVE_TOKEN_CONTRACT_ID: optionalContractId(),

    // Relay sponsor account (S...). Pays fees, deploys wallets, testnet faucet.
    RELAY_SECRET_KEY: z.preprocess(
      normalizeEnvValue,
      z
        .string()
        .regex(/^S[A-Z2-7]{55}$/)
        .optional(),
    ),
    RELAY_FAUCET_XLM: z.coerce.number().default(100),
    RELAY_MIN_BALANCE_XLM: z.coerce.number().default(500),
    LAUNCHTUBE_API_KEY: optionalTrimmed(),

    // CORS: comma-separated browser origins allowed to call the API
    CORS_ORIGINS: optionalTrimmed(),

    // Notifications
    RESEND_API_KEY: optionalTrimmed(),
  })
  .refine((data) => data.REDIS_URL || (data.REDIS_HOST && data.REDIS_PORT), {
    message: "Either REDIS_URL or (REDIS_HOST and REDIS_PORT) must be provided",
    path: ["REDIS_URL"],
  });

export type EnvSchema = z.infer<typeof envSchema>;
