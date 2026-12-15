import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import { VerifierStatutFTUsecase } from '../../src/statut-ft/verifier-statut-ft.usecase'
import { StubbedClass, stubClass } from '../test-utils'
import { unAccount, unUser } from '../test-utils/fixtures'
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

  let account: ReturnType<typeof unAccount>
  let user: ReturnType<typeof unUser>
  const profilMisAJour: Profil = {
    structure: Profil.Structure.FRANCE_TRAVAIL,
    dispositif: Profil.Dispositif.DEMANDEUR_D_EMPLOI
  }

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

    account = unAccount({
      type: User.Type.JEUNE,
      structure: User.Structure.FT_ESPACE_CANDIDAT
    })
    user = unUser({
      userStructure: User.Structure.FT_ESPACE_CANDIDAT,
      userProfile: {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
    })

    redisClient.acquireLock.resolves(true)
    getAccessTokenUsecase.execute.resolves(
      success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
    )
    francetravailAPIClient.getStatut.resolves(
      success({ estDemandeurEmploi: true })
    )
    passEmploiAPIClient.putDispositif.resolves(success(profilMisAJour))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('execute', () => {
    it('renvoie user avec userProfile à jour quand doitVerifierStatutFT est true', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: true }

      // When
      const result = await usecase.execute({ account, utilisateur })

      // Then
      expect(result).toEqual({ ...user, userProfile: profilMisAJour })
      sinon.assert.calledWith(passEmploiAPIClient.putDispositif, account.sub, {
        dispositif: Profil.Dispositif.DEMANDEUR_D_EMPLOI
      })
    })

    it('renvoie user tel quel quand doitVerifierStatutFT est false', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: false }

      // When
      const result = await usecase.execute({ account, utilisateur })

      // Then
      expect(result).toBe(user)
      sinon.assert.notCalled(redisClient.acquireLock)
      sinon.assert.notCalled(getAccessTokenUsecase.execute)
      sinon.assert.notCalled(francetravailAPIClient.getStatut)
      sinon.assert.notCalled(passEmploiAPIClient.putDispositif)
    })

    it('envoie ESPACE_CANDIDAT quand FT répond non-DE', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: true }
      francetravailAPIClient.getStatut.resolves(
        success({ estDemandeurEmploi: false })
      )
      const profilEC: Profil = {
        structure: Profil.Structure.FRANCE_TRAVAIL,
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      }
      passEmploiAPIClient.putDispositif.resolves(success(profilEC))

      // When
      const result = await usecase.execute({ account, utilisateur })

      // Then
      expect(result).toEqual({ ...user, userProfile: profilEC })
      sinon.assert.calledWith(passEmploiAPIClient.putDispositif, account.sub, {
        dispositif: Profil.Dispositif.ESPACE_CANDIDAT
      })
    })

    it('pose la clé à 24 h une fois le dispositif enregistré', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: true }
      const accountAvecSub = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT,
        sub: 'un-sub-123'
      })

      // When
      await usecase.execute({ account: accountAvecSub, utilisateur })

      // Then
      sinon.assert.calledWith(
        redisClient.acquireLock,
        'verification_statut_ft:JEUNE|FT_ESPACE_CANDIDAT|un-sub-123',
        sinon.match.string,
        3600
      )
      sinon.assert.calledWith(
        redisClient.setWithExpiry,
        'verification_statut_ft',
        'JEUNE|FT_ESPACE_CANDIDAT|un-sub-123',
        sinon.match.string,
        86400
      )
    })

    it('renvoie le profil à jour même si la clé de fréquence ne peut pas être posée', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: true }
      redisClient.setWithExpiry.rejects(new Error('Redis down'))

      // When
      const result = await usecase.execute({ account, utilisateur })

      // Then
      expect(result).toEqual({ ...user, userProfile: profilMisAJour })
    })

    it('ne fait pas de PUT et laisse la clé à 1 h quand le jeton FT est introuvable', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: true }
      getAccessTokenUsecase.execute.resolves(
        failure(new NonTrouveError('AcessToken'))
      )

      // When
      const result = await usecase.execute({ account, utilisateur })

      // Then
      expect(result).toBe(user)
      sinon.assert.notCalled(francetravailAPIClient.getStatut)
      sinon.assert.notCalled(passEmploiAPIClient.putDispositif)
      sinon.assert.notCalled(redisClient.setWithExpiry)
      sinon.assert.notCalled(redisClient.releaseLock)
      sinon.assert.notCalled(redisClient.delete)
    })

    it('ne fait pas de PUT et laisse la clé à 1 h quand le statut FT lève', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: true }
      francetravailAPIClient.getStatut.rejects(new Error('FT down'))

      // When
      const result = await usecase.execute({ account, utilisateur })

      // Then
      expect(result).toBe(user)
      sinon.assert.notCalled(passEmploiAPIClient.putDispositif)
      sinon.assert.notCalled(redisClient.setWithExpiry)
    })

    it('ne fait pas de PUT et laisse la clé à 1 h quand le statut FT est indisponible', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: true }
      francetravailAPIClient.getStatut.resolves(
        failure(new NonTrouveError('Statut FT'))
      )

      // When
      const result = await usecase.execute({ account, utilisateur })

      // Then
      expect(result).toBe(user)
      sinon.assert.notCalled(passEmploiAPIClient.putDispositif)
      sinon.assert.notCalled(redisClient.setWithExpiry)
    })

    it('renvoie user tel quel et laisse la clé à 1 h quand le PUT échoue', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: true }
      passEmploiAPIClient.putDispositif.resolves(
        failure(new NonTrouveError('User'))
      )

      // When
      const result = await usecase.execute({ account, utilisateur })

      // Then
      expect(result).toBe(user)
      sinon.assert.notCalled(redisClient.setWithExpiry)
    })

    it('ne fait rien si la clé de fréquence est déjà posée', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: true }
      const accountAvecSub = unAccount({
        type: User.Type.JEUNE,
        structure: User.Structure.FT_ESPACE_CANDIDAT,
        sub: 'un-sub-123'
      })
      redisClient.acquireLock.resolves(false)

      // When
      const result = await usecase.execute({
        account: accountAvecSub,
        utilisateur
      })

      // Then
      expect(result).toBe(user)
      sinon.assert.notCalled(getAccessTokenUsecase.execute)
      sinon.assert.notCalled(francetravailAPIClient.getStatut)
      sinon.assert.notCalled(passEmploiAPIClient.putDispositif)
    })

    it('ne rejette jamais et renvoie user tel quel si Redis lève', async () => {
      // Given
      const utilisateur = { user, doitVerifierStatutFT: true }
      redisClient.acquireLock.rejects(new Error('Redis down'))

      // When
      const result = await usecase.execute({ account, utilisateur })

      // Then
      expect(result).toBe(user)
      sinon.assert.notCalled(getAccessTokenUsecase.execute)
      sinon.assert.notCalled(francetravailAPIClient.getStatut)
      sinon.assert.notCalled(passEmploiAPIClient.putDispositif)
    })

    it('renvoie user tel quel au bout de 3 s et finit quand même par le PUT', async () => {
      // Given
      vi.useFakeTimers()
      const utilisateur = { user, doitVerifierStatutFT: true }

      let resolveGetAccessToken: (value: ReturnType<typeof success>) => void
      const tokenPromise = new Promise<ReturnType<typeof success>>(resolve => {
        resolveGetAccessToken = resolve
      })
      getAccessTokenUsecase.execute.returns(
        tokenPromise as ReturnType<typeof getAccessTokenUsecase.execute>
      )

      // When
      const resultPromise = usecase.execute({ account, utilisateur })

      await vi.advanceTimersByTimeAsync(3000)
      const result = await resultPromise

      // Then
      expect(result).toBe(user)

      francetravailAPIClient.getStatut.resolves(
        success({ estDemandeurEmploi: true })
      )
      passEmploiAPIClient.putDispositif.resolves(success(profilMisAJour))
      resolveGetAccessToken!(
        success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
      )

      await vi.advanceTimersByTimeAsync(5000)

      sinon.assert.calledOnce(passEmploiAPIClient.putDispositif)
      sinon.assert.calledWith(
        redisClient.setWithExpiry,
        'verification_statut_ft',
        sinon.match.string,
        sinon.match.string,
        86400
      )
    })

    it('ne laisse aucun timer quand la chaîne finit avant le délai', async () => {
      // Given
      vi.useFakeTimers()
      const utilisateur = { user, doitVerifierStatutFT: true }

      // When
      await usecase.execute({ account, utilisateur })

      // Then
      expect(vi.getTimerCount()).toBe(0)
    })

    it('ne rejette jamais après délai dépassé, même si Redis lève en tâche de fond', async () => {
      // Given
      vi.useFakeTimers()
      const utilisateur = { user, doitVerifierStatutFT: true }

      let resolveGetAccessToken: (value: ReturnType<typeof success>) => void
      const tokenPromise = new Promise<ReturnType<typeof success>>(resolve => {
        resolveGetAccessToken = resolve
      })
      getAccessTokenUsecase.execute.returns(
        tokenPromise as ReturnType<typeof getAccessTokenUsecase.execute>
      )

      // When
      const resultPromise = usecase.execute({ account, utilisateur })

      await vi.advanceTimersByTimeAsync(3000)
      const result = await resultPromise

      expect(result).toBe(user)

      francetravailAPIClient.getStatut.rejects(new Error('Redis error'))
      resolveGetAccessToken!(
        success({ token: 'un-token-ft', expiresIn: 100, scope: '' })
      )

      await vi.advanceTimersByTimeAsync(5000)
    })
  })
})
