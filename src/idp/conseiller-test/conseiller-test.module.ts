import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { APIModule } from '../../api/api.module'
import { OidcModule } from '../../oidc-provider/oidc.module'
import { ConseillerTestController } from './conseiller-test.controller'
import { ConseillerTestService } from './conseiller-test.service'

@Module({
  imports: [ConfigModule, OidcModule, APIModule],
  providers: [ConseillerTestService],
  exports: [],
  controllers: [ConseillerTestController]
})
export class ConseillerTestModule {}
