import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
} from "@nestjs/common";
import { PolicyService } from "./policy.service";
import { RateLimit, RateLimitGuard } from "@common/guards/rate-limit.guard";

@Controller("policy")
@UseGuards(RateLimitGuard)
export class PolicyController {
  constructor(private readonly policyService: PolicyService) {}

  @Get(":wallet")
  @RateLimit({ windowMs: 10000, maxRequests: 30, keyStrategy: "ip" })
  async getPolicy(
    @Param("wallet") wallet: string,
    @Query("token") token?: string,
  ) {
    return this.policyService.getPolicyForWallet(wallet, token);
  }
}
