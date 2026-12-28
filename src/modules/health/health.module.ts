import { Module } from "@nestjs/common";
import { RelayModule } from "@modules/relay/relay.module";
import { HealthController } from "./health.controller";

@Module({
  imports: [RelayModule],
  controllers: [HealthController],
})
export class HealthModule {}
