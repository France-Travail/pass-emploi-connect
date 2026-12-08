import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { AxiosError } from 'axios'
import * as APM from 'elastic-apm-node'
import { Account } from '../domain/account'
import { Profil, profilDeStructure, User } from '../domain/user'
import { getAPMInstance } from '../utils/monitoring/apm.init'
import { ExternalApiLoggerService } from '../utils/monitoring/external-api-logger.service'
import {
  ErreurReseauIDP,
  NonTrouveError,
  UtilisateurNonTraitable
} from '../utils/result/error'
import { Result, failure, success } from '../utils/result/result'
import { ExternalApiClient } from './external-api-client'

export interface PassEmploiUser {
  nom?: string
  prenom?: string
  email?: string
  type: User.Type
  profil: Profil
  username?: string
  installationId?: string
  application?: string
}

export interface UtilisateurAuRefresh {
  user: User
  doitVerifierStatutFT: boolean
}

export type CorpsVerificationStatutFT =
  | {
      dispositif:
        | Profil.Dispositif.DEMANDEUR_D_EMPLOI
        | Profil.Dispositif.ESPACE_CANDIDAT
    }
  | { echec: true }

@Injectable()
export class PassEmploiAPIClient extends ExternalApiClient {
  private readonly apiUrl: string
  private readonly apiKey: string
  protected apmService: APM.Agent

  constructor(
    private readonly configService: ConfigService,
    externalApiLogger: ExternalApiLoggerService
  ) {
    super('PassEmploiApiClient', externalApiLogger)
    this.apmService = getAPMInstance()
    this.apiUrl = this.configService.get('apis.passemploi.url')!
    this.apiKey = this.configService.get('apis.passemploi.key')!
  }

  async putUser(
    sub: string,
    passEmploiUser: PassEmploiUser
  ): Promise<Result<User>> {
    try {
      const apiUser = await this.axios.put(
        `${this.apiUrl}/auth/users/${sub}`,
        passEmploiUser,
        {
          headers: {
            'X-API-KEY': this.apiKey,
            // Header en plus du body : il est dans la whitelist des logs de
            // requêtes de l'API, le login y est donc traçable par device.
            ...(passEmploiUser.installationId && {
              'X-InstallationId': passEmploiUser.installationId
            })
          }
        }
      )

      const user: User = {
        userId: apiUser.data.id,
        userType: apiUser.data.type,
        userStructure: apiUser.data.structure,
        userProfile: apiUser.data.profil,
        userRoles: apiUser.data.roles,
        given_name: apiUser.data.prenom,
        family_name: apiUser.data.nom,
        email: apiUser.data.email,
        preferred_username: apiUser.data.username
      }
      return success(user)
    } catch (e) {
      this.apmService.captureError(
        e instanceof Error ? e : new Error(String(e))
      )
      const axiosError = e as AxiosError<{
        reason?: string
        code?: string
        email?: string
        population?: string
      }>
      return failure(
        new UtilisateurNonTraitable(
          axiosError.response?.data?.reason ?? axiosError.response?.data?.code,
          axiosError.response?.data?.email,
          passEmploiUser.nom,
          passEmploiUser.prenom,
          axiosError.response?.data?.population
        )
      )
    }
  }

  // Mode invité : pas de données d'IDP à transmettre, l'utilisateur est anonyme.
  // L'API crée le jeune invité s'il n'existe pas, sinon renvoie l'existant.
  async putUtilisateurInvite(sub: string): Promise<Result<User>> {
    try {
      const apiUser = await this.axios.put(
        `${this.apiUrl}/auth/users/invite/${sub}`,
        {},
        {
          headers: {
            'X-API-KEY': this.apiKey
          }
        }
      )

      // Ni family_name ni email : l'invité est anonyme. Les laisser absents
      // plutôt que vides -> les claims sont omis du JWT.
      const user: User = {
        userId: apiUser.data.id,
        userType: apiUser.data.type,
        userStructure: apiUser.data.structure,
        userProfile: apiUser.data.profil,
        userRoles: apiUser.data.roles ?? [],
        given_name: apiUser.data.prenom
      }
      return success(user)
    } catch (e) {
      this.apmService.captureError(
        e instanceof Error ? e : new Error(String(e))
      )
      const axiosError = e as AxiosError<{ reason?: string; code?: string }>
      return failure(
        new UtilisateurNonTraitable(
          axiosError.response?.data?.reason ?? axiosError.response?.data?.code
        )
      )
    }
  }

  async getUser(account: Account): Promise<Result<UtilisateurAuRefresh>> {
    const profil = profilDeStructure(account.structure)
    try {
      const apiUser = await this.axios.get(
        `${this.apiUrl}/auth/users/${account.sub}`,
        {
          params: {
            typeUtilisateur: account.type,
            structure: profil.structure,
            dispositif: profil.dispositif ?? undefined
          },
          headers: {
            'X-API-KEY': this.apiKey
          }
        }
      )

      const user: User = {
        userId: apiUser.data.id,
        userType: account.type,
        userStructure: account.structure,
        userProfile: apiUser.data.profil,
        userRoles: apiUser.data.roles,
        given_name: apiUser.data.prenom,
        family_name: apiUser.data.nom,
        email: apiUser.data.email,
        preferred_username: apiUser.data.username
      }

      const doitVerifierStatutFT = apiUser.data.doitVerifierStatutFT === true

      return success({ user, doitVerifierStatutFT })
    } catch (e) {
      this.apmService.captureError(
        e instanceof Error ? e : new Error(String(e))
      )
      const axiosError = e as AxiosError
      if (axiosError.response?.status === 404) {
        return failure(new NonTrouveError('Utilisateur', account.sub))
      }
      return failure(
        new ErreurReseauIDP(
          'Erreur réseau lors de la récupération des données du compte'
        )
      )
    }
  }

  async putDispositif(
    sub: string,
    corps: CorpsVerificationStatutFT
  ): Promise<Result<Profil>> {
    try {
      const apiResponse = await this.axios.put(
        `${this.apiUrl}/auth/users/${sub}/dispositif`,
        corps,
        {
          headers: {
            'X-API-KEY': this.apiKey
          }
        }
      )

      if (!apiResponse.data.profil) {
        return failure(
          new ErreurReseauIDP(
            'Profil manquant dans la réponse de mise à jour du dispositif'
          )
        )
      }

      return success(apiResponse.data.profil)
    } catch (e) {
      const axiosError = e as AxiosError
      if (axiosError.response?.status === 404) {
        return failure(new NonTrouveError('Utilisateur', sub))
      }
      const is4xx =
        axiosError.response?.status &&
        axiosError.response.status >= 400 &&
        axiosError.response.status < 500
      if (!is4xx) {
        this.apmService.captureError(
          e instanceof Error ? e : new Error(String(e))
        )
      }
      return failure(
        new ErreurReseauIDP(
          'Erreur réseau lors de la mise à jour du dispositif'
        )
      )
    }
  }
}
