import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { TokenModule } from '../token/token.module'
import { OidcController } from './oidc.controller'
import { OidcService } from './oidc.service'
import { OidcProviderModuleProvider } from './provider'
import { TokenExchangeGrant } from './token-exchange.grant'
import { APIModule } from '../api/api.module'
import { VerifierStatutFTUsecase } from '../statut-ft/verifier-statut-ft.usecase'

@Module({
  imports: [ConfigModule, TokenModule, APIModule],
  providers: [
    OidcService,
    OidcProviderModuleProvider,
    TokenExchangeGrant,
    VerifierStatutFTUsecase
  ],
  exports: [OidcService, TokenExchangeGrant],
  controllers: [OidcController]
})
export class OidcModule {}
