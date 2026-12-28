import { Controller, Get, Inject } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { sql } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import Redis from "ioredis";
import { DATABASE_CONNECTION } from "@common/database/database.module";
import { REDIS_CLIENT } from "@common/redis/redis.module";
import { SponsorService } from "@modules/relay/sponsor.service";
import * as schema from "../../drizzle/schema";

@Controller("health")
export class HealthController {
  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: NodePgDatabase<typeof schema>,
    @Inject(REDIS_CLIENT)
    private readonly redis: Redis,
    private readonly sponsor: SponsorService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  async check() {
    let dbOk = false;
    try {
      await this.db.execute(sql`SELECT 1`);
      dbOk = true;
    } catch {
      dbOk = false;
    }

    let redisOk = false;
    try {
      const pong = await this.redis.ping();
      redisOk = pong === "PONG";
    } catch {
      redisOk = false;
    }

    let rpcOk = false;
    let latestLedger: number | null = null;
    try {
      const health = await this.sponsor.server.getHealth();
      rpcOk = health.status === "healthy";
      latestLedger =
        typeof health.latestLedger === "number" ? health.latestLedger : null;
    } catch {
      rpcOk = false;
    }

    const healthy = dbOk && redisOk && rpcOk;
    return {
      status: healthy ? "ok" : "degraded",
      checks: {
        db: dbOk ? "up" : "down",
        redis: redisOk ? "up" : "down",
        rpc: rpcOk ? "up" : "down",
        sponsor: this.sponsor.enabled ? "configured" : "disabled",
      },
      latestLedger,
      contracts: {
        factoryContractId:
          this.config.get<string>("FACTORY_CONTRACT_ID") ?? null,
        policyContractId: this.config.get<string>("POLICY_CONTRACT_ID") ?? null,
      },
      timestamp: new Date().toISOString(),
    };
  }
}
