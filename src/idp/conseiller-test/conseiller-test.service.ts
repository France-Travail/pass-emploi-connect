import { createHash, timingSafeEqual } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import * as APM from 'elastic-apm-node'
import { Response } from 'express'
import { InteractionResults } from 'oidc-provider'
import { PassEmploiAPIClient } from '../../api/pass-emploi-api.client'
import { Account } from '../../domain/account'
import { profilDeStructure, User } from '../../domain/user'
import { OidcService } from '../../oidc-provider/oidc.service'
import { getAPMInstance } from '../../utils/monitoring/apm.init'
import { rootLogger } from '../../utils/monitoring/logger.module'
import {
  ContextKey,
  RequestContext
} from '../../utils/monitoring/request-context'
import { AuthError } from '../../utils/result/error'
import {
  emptySuccess,
  failure,
  isFailure,
  Result
} from '../../utils/result/result'
import {
  estConseillerTestDisponible,
  KC_IDP_HINT_CONSEILLER_TEST,
  subConseillerTest
} from '../../config/conseiller-test'
import { erreurDeLogin, generateNewGrantId } from '../service/helpers'

const IDP_LABEL = KC_IDP_HINT_CONSEILLER_TEST
const STRUCTURES_AUTORISEES: ReadonlySet<string> = new Set([
  User.Structure.MILO,
  User.Structure.FRANCE_TRAVAIL
])
const FORMAT_IDENTIFIANT = /^[a-z0-9-]{1,30}$/

export interface CorpsConnexionConseillerTest {
  identifiant?: unknown
  structure?: unknown
  motDePasse?: unknown
}

function empreinte(valeur: string): Buffer {
  return createHash('sha256').update(valeur).digest()
}

function estUneStructureAutorisee(valeur: unknown): valeur is User.Structure {
  return typeof valeur === 'string' && STRUCTURES_AUTORISEES.has(valeur)
}

/**
 * Connexion conseiller sans IdP externe, pour staging et le local quand les
 * IdP partenaires sont indisponibles.
 *
 * Il n'y a aucune identité à vérifier : le mot de passe partagé tient lieu de
 * preuve, et connect fabrique l'identité (sub stable par identifiant), la fait
 * enregistrer par l'API, puis termine l'interaction. Aucun token IdP n'est
 * stocké : les fonctionnalités qui appellent MILO ou France Travail au nom du
 * conseiller ne marchent pas.
 */
@Injectable()
export class ConseillerTestService {
  protected apmService: APM.Agent

  @Inject(RequestContext)
  private readonly requestContext!: RequestContext

  constructor(
    private readonly configService: ConfigService,
    private readonly oidcService: OidcService,
    private readonly passemploiapi: PassEmploiAPIClient
  ) {
    this.apmService = getAPMInstance()
    if (
      this.configService.get<boolean>('conseillerTest.actif') &&
      !this.estDisponible()
    ) {
      rootLogger.error(
        {
          context: 'ConseillerTestService',
          event: { action: 'conseiller_test_ignore', outcome: 'failure' },
          labels: { environment: this.configService.get('environment') }
        },
        'conseiller_test_ignore'
      )
    }
  }

  estDisponible(): boolean {
    return estConseillerTestDisponible(this.configService)
  }

  async connect(
    interactionId: string,
    corps: CorpsConnexionConseillerTest,
    response: Response
  ): Promise<Result> {
    if (!this.estDisponible()) {
      return this.echecDeLogin('ConnecteurDesactive')
    }

    if (!this.motDePasseValide(corps.motDePasse)) {
      return this.echecDeLogin('MotDePasse')
    }

    const { identifiant, structure } = corps
    if (
      typeof identifiant !== 'string' ||
      !FORMAT_IDENTIFIANT.test(identifiant) ||
      !estUneStructureAutorisee(structure)
    ) {
      return this.echecDeLogin('Parametres')
    }

    let codeErreur = 'none'
    try {
      rootLogger.info(
        {
          context: 'ConseillerTestService',
          event: { action: 'login_initiated', outcome: 'success' },
          labels: { idp: IDP_LABEL }
        },
        'login_initiated'
      )

      codeErreur = 'SessionNotFound'
      const interaction = await this.oidcService.findInteraction(interactionId)
      if (!interaction) {
        throw new Error(`Interaction ${interactionId} introuvable`)
      }
      codeErreur = 'InteractionNonConseillerTest'
      if (interaction.params.kc_idp_hint !== KC_IDP_HINT_CONSEILLER_TEST) {
        throw new Error(`Interaction ${interactionId} hors conseiller test`)
      }

      this.requestContext.set(ContextKey.INTERACTION_ID, interaction.uid)
      const application = interaction.params.application as string | undefined

      codeErreur = 'ApiPassEmploi'
      const sub = subConseillerTest(structure, identifiant)
      const nom = 'Test'
      const apiUserResult = await this.passemploiapi.putUser(sub, {
        nom,
        prenom: identifiant,
        profil: profilDeStructure(structure),
        type: User.Type.CONSEILLER,
        username: sub,
        application
      })

      if (isFailure(apiUserResult)) {
        const { error, captureApm } = erreurDeLogin(
          'ApiPassEmploi',
          apiUserResult.error
        )
        rootLogger.error(
          {
            context: 'ConseillerTestService',
            event: { action: 'login_failed', outcome: 'failure' },
            labels: { idp: IDP_LABEL, application },
            login: { step: 'ApiPassEmploi' },
            error
          },
          'login_failed'
        )
        if (captureApm) {
          this.apmService.captureError(
            new Error('Conseiller test PUT user error')
          )
        }
        return apiUserResult
      }

      this.requestContext.set(ContextKey.USER, {
        id: apiUserResult.data.userId,
        type: apiUserResult.data.userType,
        structure: apiUserResult.data.userStructure
      })

      codeErreur = 'AccountId'
      const typeUtilisateurFinal = apiUserResult.data.userType
      const structureUtilisateurFinal = apiUserResult.data.userStructure
      const account: Account = {
        sub,
        type: typeUtilisateurFinal,
        structure: structureUtilisateurFinal
      }
      const accountId = Account.fromAccountToAccountId(account)

      codeErreur = 'Grant'
      const newGrantId = await generateNewGrantId(
        this.configService,
        this.oidcService,
        accountId,
        interaction.params.client_id as string,
        interaction.grantId
      )

      codeErreur = 'CreateSession'
      const result: InteractionResults = {
        login: { accountId },
        consent: { grantId: newGrantId },
        userType: typeUtilisateurFinal,
        userStructure: structureUtilisateurFinal,
        userProfile: apiUserResult.data.userProfile,
        family_name: nom,
        given_name: identifiant,
        userRoles: apiUserResult.data.userRoles,
        userId: apiUserResult.data.userId,
        preferred_username: sub
      }

      codeErreur = 'SaveSession'
      await this.oidcService.finishInteraction(response, interaction, result)

      rootLogger.info(
        {
          context: 'ConseillerTestService',
          event: { action: 'login_completed', outcome: 'success' },
          labels: { idp: IDP_LABEL, application }
        },
        'login_completed'
      )
      return emptySuccess()
    } catch (e) {
      const { error, captureApm } = erreurDeLogin(codeErreur, e)
      if (captureApm) {
        this.apmService.captureError(
          e instanceof Error ? e : new Error(String(e))
        )
      }
      rootLogger.error(
        {
          context: 'ConseillerTestService',
          event: { action: 'login_failed', outcome: 'failure' },
          labels: { idp: IDP_LABEL },
          login: { step: codeErreur },
          error
        },
        'login_failed'
      )
      return failure(new AuthError(codeErreur))
    }
  }

  private motDePasseValide(motDePasseFourni: unknown): boolean {
    const motDePasseAttendu = this.configService.get<string>(
      'conseillerTest.motDePasse'
    )
    if (!motDePasseAttendu || typeof motDePasseFourni !== 'string') {
      return false
    }
    return timingSafeEqual(
      empreinte(motDePasseFourni),
      empreinte(motDePasseAttendu)
    )
  }

  private echecDeLogin(etape: string): Result {
    rootLogger.info(
      {
        context: 'ConseillerTestService',
        event: { action: 'login_failed', outcome: 'failure' },
        labels: { idp: IDP_LABEL },
        login: { step: etape }
      },
      'login_failed'
    )
    return failure(new AuthError(etape))
  }
}
