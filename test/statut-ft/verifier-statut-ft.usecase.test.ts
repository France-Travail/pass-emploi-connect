import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import { VerifierStatutFTUsecase } from '../../src/statut-ft/verifier-statut-ft.usecase'
import { StubbedClass, stubClass } from '../test-utils'
import { unAccount } from '../test-utils/fixtures'
import { GetAccessTokenUsecase } from '../../src/token/get-access-token.usecase'
import { FrancetravailAPIClient } from '../../src/api/francetravail-api.client'
import { PassEmploiAPIClient } from '../../src/api/pass-emploi-api.client'
import { RedisClient } from '../../src/redis/redis.client'
import { User, Profil } from '../../src/domain/user'
import { success, failure } from '../../src/utils/result/result'
import { NonTrouveError } from '../../src/utils/result/error'

describe('VerifierStatutFTUsecase', () => {
  let usecase: VerifierStatutFTUsecase
  let getAccessTokenUsecase: StubbedClass<GetAccessTokenUsecase>
  let francetravailAPIClient: StubbedClass<FrancetravailAPIClient>
  let passEmploiAPIClient: StubbedClass<PassEmploiAPIClient>
  let redisClient: StubbedClass<RedisClient>

  beforeEach(() => {
    getAccessTokenUsecase = stubClass(GetAccessTokenUsecase)
    francetravailAPIClient = stubClass(FrancetravailAPIClient)
    passEmploiAPIClient = stubClass(PassEmploiAPIClient)
    redisClient = stubClass(RedisClient)

    usecase = new VerifierStatutFTUsecase(
      getAccessTokenUsecase,
      francetravailAPIClient,
      passEmploiAPIClient,
      redisClient
    )
  })

  describe('execute', () => {
    it('renvoie le profil du PUT quand FT répond DE', async () => {
      // Given
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      redisClient.acquireLock.resolves(true)
      getAccessTokenUsecase.execute.resolves(
        success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
      )
      francetravailAPIClient.getStatut.resolves(
        success({ estDemandeurEmploi: true })
      )
      const profilMisAJour: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.DEMANDEUR_D_EMPLOI
      }
      passEmploiAPIClient.putDispositif.resolves(success(profilMisAJour))

      // When
      const result = await usecase.execute({ account, profilActuel })

      // Then
      expect(result).toEqual(profilMisAJour)
      sinon.assert.calledWith(passEmploiAPIClient.putDispositif, account.sub, {
        dispositif: Profil.Dispositif.DEMANDEUR_D_EMPLOI
      })
    })

    it('envoie ESPACE_CANDIDAT quand FT répond non-DE', async () => {
      // Given
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_DEMANDEUR_D_EMPLOI
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.DEMANDEUR_D_EMPLOI
      }
      redisClient.acquireLock.resolves(true)
      getAccessTokenUsecase.execute.resolves(
        success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
      )
      francetravailAPIClient.getStatut.resolves(
        success({ estDemandeurEmploi: false })
      )
      const profilMisAJour: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      passEmploiAPIClient.putDispositif.resolves(success(profilMisAJour))

      // When
      const result = await usecase.execute({ account, profilActuel })

      // Then
      expect(result).toEqual(profilMisAJour)
      sinon.assert.calledWith(passEmploiAPIClient.putDispositif, account.sub, {
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      })
    })

    it('envoie { echec: true } et renvoie profilActuel quand le jeton FT est introuvable', async () => {
      // Given
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      redisClient.acquireLock.resolves(true)
      getAccessTokenUsecase.execute.resolves(
        failure(new NonTrouveError('AcessToken'))
      )
      passEmploiAPIClient.putDispositif.resolves(success(profilActuel))

      // When
      const result = await usecase.execute({ account, profilActuel })

      // Then
      expect(result).toEqual(profilActuel)
      sinon.assert.notCalled(francetravailAPIClient.getStatut)
      sinon.assert.calledWith(passEmploiAPIClient.putDispositif, account.sub, {
        echec: true
      })
    })

    it('envoie { echec: true } et renvoie profilActuel quand le statut FT est indisponible', async () => {
      // Given
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      redisClient.acquireLock.resolves(true)
      getAccessTokenUsecase.execute.resolves(
        success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
      )
      francetravailAPIClient.getStatut.resolves(
        failure(new NonTrouveError('Statut FT'))
      )
      passEmploiAPIClient.putDispositif.resolves(success(profilActuel))

      // When
      const result = await usecase.execute({ account, profilActuel })

      // Then
      expect(result).toEqual(profilActuel)
      sinon.assert.calledWith(passEmploiAPIClient.putDispositif, account.sub, {
        echec: true
      })
    })

    it('renvoie profilActuel quand le PUT échoue', async () => {
      // Given
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      redisClient.acquireLock.resolves(true)
      getAccessTokenUsecase.execute.resolves(
        success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
      )
      francetravailAPIClient.getStatut.resolves(
        success({ estDemandeurEmploi: true })
      )
      passEmploiAPIClient.putDispositif.resolves(
        failure(new NonTrouveError('User'))
      )

      // When
      const result = await usecase.execute({ account, profilActuel })

      // Then
      expect(result).toEqual(profilActuel)
    })

    it('ne fait rien si le verrou est déjà pris', async () => {
      // Given
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT,
        sub: 'un-sub-123'
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      redisClient.acquireLock.resolves(false)

      // When
      const result = await usecase.execute({ account, profilActuel })

      // Then
      expect(result).toEqual(profilActuel)
      sinon.assert.calledWith(
        redisClient.acquireLock,
        'verification_statut_ft:JEUNE|FT_ESPACE_CANDIDAT|un-sub-123',
        sinon.match.string,
        60
      )
      sinon.assert.notCalled(getAccessTokenUsecase.execute)
      sinon.assert.notCalled(francetravailAPIClient.getStatut)
      sinon.assert.notCalled(passEmploiAPIClient.putDispositif)
    })

    it('ne fait rien et renvoie profilActuel si Redis lève', async () => {
      // Given
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      redisClient.acquireLock.rejects(new Error('Redis down'))

      // When
      const result = await usecase.execute({ account, profilActuel })

      // Then
      expect(result).toEqual(profilActuel)
      sinon.assert.notCalled(getAccessTokenUsecase.execute)
      sinon.assert.notCalled(francetravailAPIClient.getStatut)
      sinon.assert.notCalled(passEmploiAPIClient.putDispositif)
    })

    it('ne lance rien pour un compte MILO', async () => {
      // Given
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.MILO
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.MILO,
        dispositif: null
      }

      // When
      const result = await usecase.execute({ account, profilActuel })

      // Then
      expect(result).toEqual(profilActuel)
      sinon.assert.notCalled(redisClient.acquireLock)
    })

    it('ne lance rien pour un conseiller', async () => {
      // Given
      const account = unAccount({
        type: User.Type.CONSEILLER,
        structure: User.Structure.FT_ESPACE_CANDIDAT
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }

      // When
      const result = await usecase.execute({ account, profilActuel })

      // Then
      expect(result).toEqual(profilActuel)
      sinon.assert.notCalled(redisClient.acquireLock)
    })

    it('renvoie profilActuel au bout de 3 s et finit quand même par le PUT', async () => {
      // Given
      vi.useFakeTimers()
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      redisClient.acquireLock.resolves(true)

      let resolveGetAccessToken: (value: ReturnType<typeof success>) => void
      const tokenPromise = new Promise<ReturnType<typeof success>>(resolve => {
        resolveGetAccessToken = resolve
      })
      getAccessTokenUsecase.execute.returns(
        tokenPromise as ReturnType<typeof getAccessTokenUsecase.execute>
      )

      // When
      const resultPromise = usecase.execute({ account, profilActuel })

      // Avance de 3 s
      await vi.advanceTimersByTimeAsync(3000)
      const result = await resultPromise

      // Then
      expect(result).toEqual(profilActuel)

      // Résout le token après le délai
      francetravailAPIClient.getStatut.resolves(
        success({ estDemandeurEmploi: true })
      )
      const profilMisAJour: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.DEMANDEUR_D_EMPLOI
      }
      passEmploiAPIClient.putDispositif.resolves(success(profilMisAJour))
      resolveGetAccessToken!(
        success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
      )

      await vi.advanceTimersByTimeAsync(5000)

      // Le PUT doit avoir été appelé
      sinon.assert.calledOnce(passEmploiAPIClient.putDispositif)

      vi.useRealTimers()
    })

    it('ne laisse aucun timer quand la chaîne finit avant le délai', async () => {
      // Given
      vi.useFakeTimers()
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      redisClient.acquireLock.resolves(true)
      getAccessTokenUsecase.execute.resolves(
        success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
      )
      francetravailAPIClient.getStatut.resolves(
        success({ estDemandeurEmploi: true })
      )
      const profilMisAJour: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.DEMANDEUR_D_EMPLOI
      }
      passEmploiAPIClient.putDispositif.resolves(success(profilMisAJour))

      // When
      await usecase.execute({ account, profilActuel })

      // Then
      expect(vi.getTimerCount()).toBe(0)

      vi.useRealTimers()
    })

    it('ne rejette jamais, même si putDispositif lève', async () => {
      // Given
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      redisClient.acquireLock.resolves(true)
      getAccessTokenUsecase.execute.resolves(
        success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
      )
      francetravailAPIClient.getStatut.resolves(
        success({ estDemandeurEmploi: true })
      )
      passEmploiAPIClient.putDispositif.rejects(new Error('Erreur réseau'))

      // When
      const result = await usecase.execute({ account, profilActuel })

      // Then
      expect(result).toEqual(profilActuel)
    })

    it('ne rejette jamais après délai dépassé, même si putDispositif lève', async () => {
      // Given
      vi.useFakeTimers()
      const account = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT
      })
      const profilActuel: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      redisClient.acquireLock.resolves(true)

      let resolveGetAccessToken: (value: ReturnType<typeof success>) => void
      const tokenPromise = new Promise<ReturnType<typeof success>>(resolve => {
        resolveGetAccessToken = resolve
      })
      getAccessTokenUsecase.execute.returns(
        tokenPromise as ReturnType<typeof getAccessTokenUsecase.execute>
      )

      // When
      const resultPromise = usecase.execute({ account, profilActuel })

      await vi.advanceTimersByTimeAsync(3000)
      const result = await resultPromise

      expect(result).toEqual(profilActuel)

      francetravailAPIClient.getStatut.resolves(
        success({ estDemandeurEmploi: true })
      )
      passEmploiAPIClient.putDispositif.rejects(new Error('Erreur réseau'))
      resolveGetAccessToken!(
        success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
      )

      await vi.advanceTimersByTimeAsync(5000)

      vi.useRealTimers()
    })
  })
})
