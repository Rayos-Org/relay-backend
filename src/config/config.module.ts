import { Module } from "@nestjs/common";
import { ConfigModule as NestConfigModule } from "@nestjs/config";
import { envSchema } from "./env.schema";

@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      validate: (config) => {
        const result = envSchema.safeParse(config);
        if (!result.success) {
          const summary = result.error.issues
            .map((i) => `${i.path.join(".") || "env"}: ${i.message}`)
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
