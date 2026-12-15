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
import { isFailure, Result, success } from '../utils/result/result'

const DELAI_VERIFICATION_STATUT_FT_MS = 3000
const PREFIXE_CLE_VERIFICATION_STATUT_FT = 'verification_statut_ft'
const DELAI_AVANT_NOUVEL_ESSAI_S = 3600
const FREQUENCE_VERIFICATION_STATUT_FT_S = 24 * 3600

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

      return await Promise.race([verificationPromise, timeoutPromise])
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId)
      }
    }
  }

  private async verifier(account: Account, user: User): Promise<User> {
    try {
      const accountId = Account.fromAccountToAccountId(account)
      const valeur = new Date().toISOString()

      const cleAcquise = await this.redisClient.acquireLock(
        `${PREFIXE_CLE_VERIFICATION_STATUT_FT}:${accountId}`,
        valeur,
        DELAI_AVANT_NOUVEL_ESSAI_S
      )

      if (!cleAcquise) {
        return user
      }

      const dispositif = await this.lireDispositifFT(account)
      if (isFailure(dispositif)) {
        return user
      }

      const putResult = await this.passEmploiAPIClient.putDispositif(
        account.sub,
        { dispositif: dispositif.data }
      )
      if (isFailure(putResult)) {
        return user
      }

      const userAJour = { ...user, userProfile: putResult.data }

      try {
        await this.redisClient.setWithExpiry(
          PREFIXE_CLE_VERIFICATION_STATUT_FT,
          accountId,
          valeur,
          FREQUENCE_VERIFICATION_STATUT_FT_S
        )
      } catch (e) {
        this.loguerErreur(accountId, e, 'frequence statut FT non enregistree')
      }

      return userAJour
    } catch (e) {
      this.loguerErreur(
        Account.fromAccountToAccountId(account),
        e,
        'verification statut FT interrompue'
      )
      return user
    }
  }

  private loguerErreur(accountId: string, e: unknown, message: string): void {
    rootLogger.error(
      {
        context: 'VerifierStatutFTUsecase',
        labels: { account_id: accountId },
        error: toEcsError(e instanceof Error ? e : new Error(String(e)))
      },
      message
    )
  }

  private async lireDispositifFT(
    account: Account
  ): Promise<Result<CorpsVerificationStatutFT['dispositif']>> {
    const jetonFT = await this.getAccessTokenUsecase.execute({ account })
    if (isFailure(jetonFT)) {
      return jetonFT
    }

    const statutFT = await this.francetravailAPIClient.getStatut(
      jetonFT.data.token
    )
    if (isFailure(statutFT)) {
      return statutFT
    }

    return success(
      statutFT.data.estDemandeurEmploi
        ? Profil.Dispositif.DEMANDEUR_D_EMPLOI
        : Profil.Dispositif.ESPACE_CANDIDAT
    )
  }
}
