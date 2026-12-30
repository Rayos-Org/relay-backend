import { Module } from "@nestjs/common";
import { ConfigModule as NestConfigModule } from "@nestjs/config";
import { envSchema } from "./env.schema";

const PUBLIC_DEBUG_KEYS = new Set([
  "FACTORY_CONTRACT_ID",
  "POLICY_CONTRACT_ID",
  "NATIVE_TOKEN_CONTRACT_ID",
  "WEBAUTHN_RP_ID",
  "PORT",
  "NODE_ENV",
]);

function formatIssue(
  key: string,
  message: string,
  config: Record<string, unknown>,
): string {
  if (PUBLIC_DEBUG_KEYS.has(key) && typeof config[key] === "string") {
    const raw = config[key] as string;
    const trimmed = raw.trim();
    const preview =
      trimmed.length <= 16
        ? trimmed
        : `${trimmed.slice(0, 8)}...${trimmed.slice(-8)}`;
    return `${key}: ${message} (received length=${trimmed.length}, preview="${preview}")`;
  }
  return `${key}: ${message}`;
}

@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      validate: (config: Record<string, unknown>) => {
        const result = envSchema.safeParse(config);
        if (!result.success) {
          const summary = result.error.issues
            .map((i) =>
              formatIssue(i.path.join(".") || "env", i.message, config),
            )
            .join("; ");
          console.error(
            `[ConfigModule] Environment validation failed: ${summary}`,
          );
          throw new Error(`Invalid environment configuration: ${summary}`);
        }
        return result.data;
      },
    }),
  ],
})
export class ConfigModule {}
