import { Injectable } from '@nestjs/common'
import { Account } from '../domain/account'
import { Profil, User } from '../domain/user'
import {
  CorpsVerificationStatutFT,
  PassEmploiAPIClient
} from '../api/pass-emploi-api.client'
import { GetAccessTokenUsecase } from '../token/get-access-token.usecase'
import { FrancetravailAPIClient } from '../api/francetravail-api.client'
import { RedisClient } from '../redis/redis.client'
import { rootLogger, toEcsError } from '../utils/monitoring/logger.module'
import * as uuid from 'uuid'

const DELAI_VERIFICATION_STATUT_FT_MS = 3000
const TTL_VERROU_VERIFICATION_STATUT_FT_S = 60

@Injectable()
export class VerifierStatutFTUsecase {
  constructor(
    private readonly getAccessTokenUsecase: GetAccessTokenUsecase,
    private readonly francetravailAPIClient: FrancetravailAPIClient,
    private readonly passEmploiAPIClient: PassEmploiAPIClient,
    private readonly redisClient: RedisClient
  ) {}

  async execute(inputs: {
    account: Account
    profilActuel: Profil
  }): Promise<Profil> {
    const { account, profilActuel } = inputs

    if (!this.doitVerifier(account)) {
      return profilActuel
    }

    let timeoutId: NodeJS.Timeout | undefined

    try {
      const verificationPromise = this.verifier(account, profilActuel)
      const timeoutPromise = new Promise<Profil>(resolve => {
        timeoutId = setTimeout(() => {
          resolve(profilActuel)
        }, DELAI_VERIFICATION_STATUT_FT_MS)
      })

      const result = await Promise.race([verificationPromise, timeoutPromise])
      return result
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId)
      }
    }
  }

  private doitVerifier(account: Account): boolean {
    return (
      account.type === User.Type.JEUNE &&
      (account.structure === User.Structure.FT_DEMANDEUR_D_EMPLOI ||
        account.structure === User.Structure.FT_ESPACE_CANDIDAT)
    )
  }

  private async verifier(
    account: Account,
    profilActuel: Profil
  ): Promise<Profil> {
    try {
      const accountId = Account.fromAccountToAccountId(account)
      const lockKey = `verification_statut_ft:${accountId}`
      const lockValue = uuid.v4()

      let lockAcquired: boolean
      try {
        lockAcquired = await this.redisClient.acquireLock(
          lockKey,
          lockValue,
          TTL_VERROU_VERIFICATION_STATUT_FT_S
        )
      } catch (_e) {
        return profilActuel
      }

      if (!lockAcquired) {
        return profilActuel
      }

      const tokenResult = await this.getAccessTokenUsecase.execute({ account })

      if (!tokenResult._isSuccess) {
        await this.envoyerEchec(account.sub)
        return profilActuel
      }

      const statutResult = await this.francetravailAPIClient.getStatut(
        tokenResult.data.token
      )

      if (!statutResult._isSuccess) {
        await this.envoyerEchec(account.sub)
        return profilActuel
      }

      const dispositif = statutResult.data.estDemandeurEmploi
        ? Profil.Dispositif.DEMANDEUR_D_EMPLOI
        : Profil.Dispositif.ESPACE_CANDIDAT

      const corps: CorpsVerificationStatutFT = { dispositif }
      const putResult = await this.passEmploiAPIClient.putDispositif(
        account.sub,
        corps
      )

      if (!putResult._isSuccess) {
        return profilActuel
      }

      return putResult.data
    } catch (e) {
      rootLogger.error(
        {
          event: {
            action: 'statut_ft_verification_failed',
            outcome: 'failure'
          },
          labels: {
            account_id: Account.fromAccountToAccountId(account)
          },
          error: toEcsError(e instanceof Error ? e : new Error(String(e)))
        },
        'statut_ft_verification_failed'
      )
      return profilActuel
    }
  }

  private async envoyerEchec(sub: string): Promise<void> {
    try {
      await this.passEmploiAPIClient.putDispositif(sub, { echec: true })
    } catch (_e) {
      // Echec du PUT ignoré, le profil actuel sera retourné
    }
  }
}
