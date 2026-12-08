import { Injectable } from '@nestjs/common'
import { Account } from '../domain/account'
import { Profil, User } from '../domain/user'
import {
  CorpsVerificationStatutFT,
  PassEmploiAPIClient,
  UtilisateurAuRefresh
} from '../api/pass-emploi-api.client'
import { GetAccessTokenUsecase } from '../token/get-access-token.usecase'
import { FrancetravailAPIClient } from '../api/francetravail-api.client'
import { RedisClient } from '../redis/redis.client'
import { rootLogger, toEcsError } from '../utils/monitoring/logger.module'
import { isFailure } from '../utils/result/result'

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
    utilisateur: UtilisateurAuRefresh
  }): Promise<User> {
    const { account, utilisateur } = inputs

    if (!utilisateur.doitVerifierStatutFT) {
      return utilisateur.user
    }

    let timeoutId: NodeJS.Timeout | undefined

    try {
      const verificationPromise = this.verifier(account, utilisateur.user)
      const timeoutPromise = new Promise<User>(resolve => {
        timeoutId = setTimeout(() => {
          resolve(utilisateur.user)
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

  private async verifier(account: Account, user: User): Promise<User> {
    try {
      const accountId = Account.fromAccountToAccountId(account)
      const lockKey = `verification_statut_ft:${accountId}`
      const lockValue = new Date().toISOString()

      const lockAcquired = await this.redisClient.acquireLock(
        lockKey,
        lockValue,
        TTL_VERROU_VERIFICATION_STATUT_FT_S
      )

      if (!lockAcquired) {
        return user
      }

      const tokenResult = await this.getAccessTokenUsecase.execute({ account })
      const corps = await this.decideDuCorps(tokenResult)

      const putResult = await this.passEmploiAPIClient.putDispositif(
        account.sub,
        corps
      )

      if (isFailure(putResult)) {
        return user
      }

      return { ...user, userProfile: putResult.data }
    } catch (e) {
      rootLogger.error(
        {
          context: 'VerifierStatutFTUsecase',
          labels: {
            account_id: Account.fromAccountToAccountId(account)
          },
          error: toEcsError(e instanceof Error ? e : new Error(String(e)))
        },
        'verification statut FT interrompue'
      )
      return user
    }
  }

  private async decideDuCorps(
    tokenResult: Awaited<ReturnType<typeof this.getAccessTokenUsecase.execute>>
  ): Promise<CorpsVerificationStatutFT> {
    if (isFailure(tokenResult)) {
      return { echec: true }
    }

    const statutResult = await this.francetravailAPIClient.getStatut(
      tokenResult.data.token
    )

    if (isFailure(statutResult)) {
      return { echec: true }
    }

    const dispositif = statutResult.data.estDemandeurEmploi
      ? Profil.Dispositif.DEMANDEUR_D_EMPLOI
      : Profil.Dispositif.ESPACE_CANDIDAT

    return { dispositif }
  }
}
