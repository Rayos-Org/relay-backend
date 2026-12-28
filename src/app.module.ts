import { Module } from "@nestjs/common";
import { ConfigModule } from "@config/config.module";
import { DatabaseModule } from "@common/database/database.module";
import { RedisModule } from "@common/redis/redis.module";
import { WebAuthnModule } from "@modules/webauthn/webauthn.module";
import { RelayModule } from "@modules/relay/relay.module";
import { SessionsModule } from "@modules/sessions/sessions.module";
import { IndexerModule } from "@modules/indexer/indexer.module";
import { RecoveryModule } from "@modules/recovery/recovery.module";
import { PolicyModule } from "@modules/policy/policy.module";
import { HealthModule } from "@modules/health/health.module";
import { WellKnownModule } from "@modules/well-known/well-known.module";

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    RedisModule,
    WebAuthnModule,
    RelayModule,
    SessionsModule,
    IndexerModule,
    RecoveryModule,
    PolicyModule,
    HealthModule,
    WellKnownModule,
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}
