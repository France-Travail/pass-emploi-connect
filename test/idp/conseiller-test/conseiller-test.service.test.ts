import { ConfigService } from '@nestjs/config'
import { Response } from 'express'
import sinon from 'sinon'
import { PassEmploiAPIClient } from '../../../src/api/pass-emploi-api.client'
import { Account } from '../../../src/domain/account'
import { Profil, User } from '../../../src/domain/user'
import { ConseillerTestService } from '../../../src/idp/conseiller-test/conseiller-test.service'
import { OidcService } from '../../../src/oidc-provider/oidc.service'
import { getAPMInstance } from '../../../src/utils/monitoring/apm.init'
import { rootLogger } from '../../../src/utils/monitoring/logger.module'
import { RequestContext } from '../../../src/utils/monitoring/request-context'
import { AuthError } from '../../../src/utils/result/error'
import { failure, isSuccess, success } from '../../../src/utils/result/result'
import { StubbedClass, stubClass } from '../../test-utils'

describe('ConseillerTestService', () => {
  const MOT_DE_PASSE = 'mot-de-passe-factice-de-test-32-caracteres'
  const interactionId = 'une-interaction'

  let service: ConseillerTestService
  let oidcService: StubbedClass<OidcService>
  let passEmploiAPIClient: StubbedClass<PassEmploiAPIClient>
  let response: Response
  let errorSpy: sinon.SinonSpy

  const uneConfig = (
    conseillerTest: { actif: boolean; motDePasse?: string },
    environment = 'staging'
  ): ConfigService =>
    new ConfigService({
      environment,
      conseillerTest,
      ressourceServer: { url: 'rsrc', scopes: '' }
    })

  const unService = (configService: ConfigService): ConseillerTestService => {
    const nouveauService = new ConseillerTestService(
      configService,
      oidcService,
      passEmploiAPIClient
    )
    // Injecté par Nest en production : `set` est un no-op hors requête
    ;(
      nouveauService as unknown as { requestContext: RequestContext }
    ).requestContext = new RequestContext()
    return nouveauService
  }

  const uneInteraction = (
    params: Record<string, unknown> = {}
  ): Awaited<ReturnType<OidcService['findInteraction']>> =>
    ({
      uid: interactionId,
      params: {
        client_id: 'web',
        kc_idp_hint: 'conseiller-test',
        application: 'CEJ',
        ...params
      }
    } as unknown as Awaited<ReturnType<OidcService['findInteraction']>>)

  const unGrant = (): ReturnType<OidcService['createGrant']> =>
    ({
      addOIDCScope: sinon.stub(),
      addResourceScope: sinon.stub(),
      save: sinon.stub().resolves('un-grant-id')
    } as unknown as ReturnType<OidcService['createGrant']>)

  const unUtilisateurApi = (
    structure: User.Structure = User.Structure.MILO
  ): User => ({
    userId: 'id-en-base',
    userType: User.Type.CONSEILLER,
    userStructure: structure,
    userProfile: { structure: Profil.Structure.MILO, dispositif: null },
    userRoles: ['role'],
    given_name: 'marie-1'
  })

  const unCorps = (
    corps: Record<string, unknown> = {}
  ): Record<string, unknown> => ({
    identifiant: 'marie-1',
    structure: 'MILO',
    motDePasse: MOT_DE_PASSE,
    ...corps
  })

  beforeEach(() => {
    oidcService = stubClass(OidcService)
    passEmploiAPIClient = stubClass(PassEmploiAPIClient)
    response = {} as Response
    service = unService(uneConfig({ actif: true, motDePasse: MOT_DE_PASSE }))
  })

  afterEach(() => {
    errorSpy?.restore()
    const captureError = getAPMInstance().captureError as sinon.SinonStub
    captureError.resetHistory()
  })

  describe('constructeur', () => {
    it("logue en erreur quand le connecteur est actif mais indisponible dans l'environnement", () => {
      // Given
      errorSpy = sinon.spy(rootLogger, 'error')

      // When
      unService(uneConfig({ actif: true, motDePasse: MOT_DE_PASSE }, 'prod'))

      // Then
      sinon.assert.calledOnce(errorSpy)
      const log = errorSpy.firstCall.args[0] as Record<string, unknown>
      expect(log.event).toEqual({
        action: 'conseiller_test_ignore',
        outcome: 'failure'
      })
      expect(log.labels).toEqual({ environment: 'prod' })
    })

    it('ne logue rien quand le connecteur est disponible', () => {
      // Given
      errorSpy = sinon.spy(rootLogger, 'error')

      // When
      unService(uneConfig({ actif: true, motDePasse: MOT_DE_PASSE }))

      // Then
      sinon.assert.notCalled(errorSpy)
    })

    it('ne logue rien quand le connecteur est inactif', () => {
      // Given
      errorSpy = sinon.spy(rootLogger, 'error')

      // When
      unService(uneConfig({ actif: false }, 'prod'))

      // Then
      sinon.assert.notCalled(errorSpy)
    })
  })

  describe('estDisponible', () => {
    it('est disponible en staging quand le connecteur est actif', () => {
      expect(service.estDisponible()).toBe(true)
    })

    it('est indisponible en prod, même actif', () => {
      // Given
      const serviceProd = unService(
        uneConfig({ actif: true, motDePasse: MOT_DE_PASSE }, 'prod')
      )

      // When - Then
      expect(serviceProd.estDisponible()).toBe(false)
    })
  })

  describe('connect', () => {
    describe('refus avant toute lecture de session', () => {
      const assertRienNEstFait = (): void => {
        sinon.assert.notCalled(oidcService.findInteraction)
        sinon.assert.notCalled(passEmploiAPIClient.putUser)
        sinon.assert.notCalled(oidcService.finishInteraction)
      }

      it('échoue quand le connecteur est indisponible', async () => {
        // Given
        const serviceProd = unService(
          uneConfig({ actif: true, motDePasse: MOT_DE_PASSE }, 'prod')
        )

        // When
        const result = await serviceProd.connect(
          interactionId,
          unCorps(),
          response
        )

        // Then
        expect(result).toEqual(failure(new AuthError('ConnecteurDesactive')))
        assertRienNEstFait()
      })

      it("échoue quand aucun mot de passe n'est configuré", async () => {
        // Given
        const serviceSansMotDePasse = unService(uneConfig({ actif: true }))

        // When
        const result = await serviceSansMotDePasse.connect(
          interactionId,
          unCorps(),
          response
        )

        // Then
        expect(result).toEqual(failure(new AuthError('MotDePasse')))
        assertRienNEstFait()
      })

      it('échoue quand le mot de passe est absent', async () => {
        // When
        const result = await service.connect(
          interactionId,
          unCorps({ motDePasse: undefined }),
          response
        )

        // Then
        expect(result).toEqual(failure(new AuthError('MotDePasse')))
        assertRienNEstFait()
      })

      it("échoue quand le mot de passe n'est pas une chaîne", async () => {
        // When
        const result = await service.connect(
          interactionId,
          unCorps({ motDePasse: ['a', 'b'] }),
          response
        )

        // Then
        expect(result).toEqual(failure(new AuthError('MotDePasse')))
        assertRienNEstFait()
      })

      it('échoue quand le mot de passe est faux', async () => {
        // When
        const result = await service.connect(
          interactionId,
          unCorps({ motDePasse: 'un-autre-mot-de-passe-factice' }),
          response
        )

        // Then
        expect(result).toEqual(failure(new AuthError('MotDePasse')))
        assertRienNEstFait()
      })

      it.each([
        ['absent', undefined],
        ['non-string', 42],
        ['vide', ''],
        ['avec une majuscule', 'Marie'],
        ['avec un caractère interdit', 'marie_1'],
        ['trop long', 'a'.repeat(31)]
      ])('échoue quand l’identifiant est %s', async (_cas, identifiant) => {
        // When
        const result = await service.connect(
          interactionId,
          unCorps({ identifiant }),
          response
        )

        // Then
        expect(result).toEqual(failure(new AuthError('Parametres')))
        assertRienNEstFait()
      })

      it.each([
        ['absente', undefined],
        ['non-string', 42],
        ['hors liste', 'CONSEIL_DEPT'],
        ['inconnue', 'AUTRE']
      ])('échoue quand la structure est %s', async (_cas, structure) => {
        // When
        const result = await service.connect(
          interactionId,
          unCorps({ structure }),
          response
        )

        // Then
        expect(result).toEqual(failure(new AuthError('Parametres')))
        assertRienNEstFait()
      })
    })

    describe("échecs pendant l'ouverture de session", () => {
      it("échoue quand l'interaction est introuvable", async () => {
        // Given
        oidcService.findInteraction.resolves(undefined)

        // When
        const result = await service.connect(interactionId, unCorps(), response)

        // Then
        expect(result).toEqual(failure(new AuthError('SessionNotFound')))
        sinon.assert.calledOnceWithExactly(
          oidcService.findInteraction,
          interactionId
        )
        sinon.assert.notCalled(passEmploiAPIClient.putUser)
        sinon.assert.notCalled(oidcService.finishInteraction)
      })

      it("échoue quand l'interaction vient d'un autre connecteur", async () => {
        // Given
        oidcService.findInteraction.resolves(
          uneInteraction({ kc_idp_hint: 'similo-conseiller' })
        )

        // When
        const result = await service.connect(interactionId, unCorps(), response)

        // Then
        expect(result).toEqual(
          failure(new AuthError('InteractionNonConseillerTest'))
        )
        sinon.assert.notCalled(passEmploiAPIClient.putUser)
        sinon.assert.notCalled(oidcService.finishInteraction)
      })

      it("échoue quand l'interaction n'a pas de kc_idp_hint", async () => {
        // Given
        oidcService.findInteraction.resolves(
          uneInteraction({ kc_idp_hint: undefined })
        )

        // When
        const result = await service.connect(interactionId, unCorps(), response)

        // Then
        expect(result).toEqual(
          failure(new AuthError('InteractionNonConseillerTest'))
        )
        sinon.assert.notCalled(passEmploiAPIClient.putUser)
      })

      it("renvoie l'erreur de l'API quand l'enregistrement échoue", async () => {
        // Given
        const erreurApi = new AuthError('api ko')
        oidcService.findInteraction.resolves(uneInteraction())
        passEmploiAPIClient.putUser.resolves(failure(erreurApi))

        // When
        const result = await service.connect(interactionId, unCorps(), response)

        // Then
        expect(result).toEqual(failure(erreurApi))
        sinon.assert.calledOnce(
          getAPMInstance().captureError as sinon.SinonStub
        )
        sinon.assert.notCalled(oidcService.createGrant)
        sinon.assert.notCalled(oidcService.finishInteraction)
      })

      it('renvoie un échec quand une exception inattendue survient', async () => {
        // Given
        oidcService.findInteraction.resolves(uneInteraction())
        passEmploiAPIClient.putUser.resolves(success(unUtilisateurApi()))
        oidcService.createGrant.returns(unGrant())
        oidcService.finishInteraction.rejects(new Error('redis ko'))

        // When
        const result = await service.connect(interactionId, unCorps(), response)

        // Then
        expect(result).toEqual(failure(new AuthError('SaveSession')))
        sinon.assert.calledOnce(
          getAPMInstance().captureError as sinon.SinonStub
        )
      })

      it("ne remonte pas à APM quand l'interaction est introuvable", async () => {
        // Given
        oidcService.findInteraction.resolves(undefined)

        // When
        await service.connect(interactionId, unCorps(), response)

        // Then
        sinon.assert.notCalled(getAPMInstance().captureError as sinon.SinonStub)
      })
    })

    describe('succès', () => {
      it('enregistre le conseiller avec un sub dédié, sans email, puis termine l’interaction', async () => {
        // Given
        oidcService.findInteraction.resolves(uneInteraction())
        oidcService.createGrant.returns(unGrant())
        passEmploiAPIClient.putUser.resolves(success(unUtilisateurApi()))

        // When
        const result = await service.connect(interactionId, unCorps(), response)

        // Then
        expect(isSuccess(result)).toBe(true)
        sinon.assert.calledOnceWithExactly(
          passEmploiAPIClient.putUser,
          'conseiller-test-milo-marie-1',
          {
            nom: 'Test',
            prenom: 'marie-1',
            profil: { structure: Profil.Structure.MILO, dispositif: null },
            type: User.Type.CONSEILLER,
            username: 'conseiller-test-milo-marie-1',
            application: 'CEJ'
          }
        )
        const utilisateurEnvoye = passEmploiAPIClient.putUser.firstCall.args[1]
        expect(utilisateurEnvoye).not.toHaveProperty('email')
      })

      it('envoie le profil de la structure choisie', async () => {
        // Given
        oidcService.findInteraction.resolves(uneInteraction())
        oidcService.createGrant.returns(unGrant())
        passEmploiAPIClient.putUser.resolves(
          success(unUtilisateurApi(User.Structure.FRANCE_TRAVAIL))
        )

        // When
        await service.connect(
          interactionId,
          unCorps({ structure: 'FRANCE_TRAVAIL' }),
          response
        )

        // Then
        const [sub, utilisateurEnvoye] =
          passEmploiAPIClient.putUser.firstCall.args
        expect(sub).toBe('conseiller-test-france_travail-marie-1')
        expect(utilisateurEnvoye.profil).toEqual({
          structure: Profil.Structure.FRANCE_TRAVAIL,
          dispositif: null
        })
      })

      it("termine l'interaction avec un résultat de conseiller cohérent", async () => {
        // Given
        oidcService.findInteraction.resolves(uneInteraction())
        oidcService.createGrant.returns(unGrant())
        passEmploiAPIClient.putUser.resolves(success(unUtilisateurApi()))

        // When
        await service.connect(interactionId, unCorps(), response)

        // Then
        const accountId = Account.fromAccountToAccountId({
          sub: 'conseiller-test-milo-marie-1',
          type: User.Type.CONSEILLER,
          structure: User.Structure.MILO
        })
        sinon.assert.calledOnce(oidcService.finishInteraction)
        const [reponse, interaction, resultat] =
          oidcService.finishInteraction.firstCall.args
        expect(reponse).toBe(response)
        expect(interaction.uid).toBe(interactionId)
        expect(resultat).toEqual({
          login: { accountId },
          consent: { grantId: 'un-grant-id' },
          userType: User.Type.CONSEILLER,
          userStructure: User.Structure.MILO,
          userProfile: { structure: Profil.Structure.MILO, dispositif: null },
          family_name: 'Test',
          given_name: 'marie-1',
          userRoles: ['role'],
          userId: 'id-en-base',
          preferred_username: 'conseiller-test-milo-marie-1'
        })
        expect(resultat).not.toHaveProperty('email')
        sinon.assert.calledOnceWithExactly(
          oidcService.createGrant,
          accountId,
          'web'
        )
      })
    })
  })
})
