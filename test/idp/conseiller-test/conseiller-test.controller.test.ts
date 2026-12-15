import { HttpStatus, INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import sinon from 'sinon'
import request from 'supertest'
import { ConseillerTestController } from '../../../src/idp/conseiller-test/conseiller-test.controller'
import { ConseillerTestService } from '../../../src/idp/conseiller-test/conseiller-test.service'
import { AuthError } from '../../../src/utils/result/error'
import { emptySuccess, failure } from '../../../src/utils/result/result'
import { StubbedClass, stubClass } from '../../test-utils'

describe('ConseillerTestController', () => {
  let conseillerTestService: StubbedClass<ConseillerTestService>
  let app: INestApplication

  beforeAll(async () => {
    conseillerTestService = stubClass(ConseillerTestService)
    const moduleRef = await Test.createTestingModule({
      controllers: [ConseillerTestController],
      providers: [
        { provide: ConseillerTestService, useValue: conseillerTestService }
      ]
    }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    conseillerTestService.estDisponible.returns(true)
  })

  afterEach(() => {
    conseillerTestService.estDisponible.reset()
    conseillerTestService.connect.reset()
  })

  describe('GET /conseiller-test/connect/:interactionId', () => {
    it("répond 404 quand le connecteur n'est pas disponible", async () => {
      // Given
      conseillerTestService.estDisponible.returns(false)

      // When - Then
      await request(app.getHttpServer())
        .get('/conseiller-test/connect/une-interaction')
        .expect(HttpStatus.NOT_FOUND)
    })

    it("répond 400 quand l'interactionId est invalide", async () => {
      // When - Then
      await request(app.getHttpServer())
        .get(`/conseiller-test/connect/${'a'.repeat(65)}`)
        .expect(HttpStatus.BAD_REQUEST)
    })

    it("répond 400 quand l'interactionId contient des caractères interdits", async () => {
      // When - Then
      await request(app.getHttpServer())
        .get('/conseiller-test/connect/une.interaction')
        .expect(HttpStatus.BAD_REQUEST)
    })

    it('renvoie le formulaire HTML avec des en-têtes restrictifs', async () => {
      // When
      const response = await request(app.getHttpServer())
        .get('/conseiller-test/connect/une-interaction_1')
        .expect(HttpStatus.OK)

      // Then
      expect(response.headers['content-type']).toBe('text/html; charset=utf-8')
      expect(response.headers['cache-control']).toBe('no-store')
      const csp = response.headers['content-security-policy']
      expect(csp).toContain("default-src 'none'")
      expect(csp).toContain("frame-ancestors 'none'")
      expect(csp).not.toContain('form-action')
      expect(response.text).toContain(
        'action="/conseiller-test/connect/une-interaction_1"'
      )
    })
  })

  describe('POST /conseiller-test/connect/:interactionId', () => {
    const corps = {
      identifiant: 'marie-1',
      structure: 'MILO',
      motDePasse: 'mot-de-passe-factice'
    }

    it("répond 404 quand le connecteur n'est pas disponible", async () => {
      // Given
      conseillerTestService.estDisponible.returns(false)

      // When - Then
      await request(app.getHttpServer())
        .post('/conseiller-test/connect/une-interaction')
        .type('form')
        .send(corps)
        .expect(HttpStatus.NOT_FOUND)

      sinon.assert.notCalled(conseillerTestService.connect)
    })

    it("répond 400 quand l'interactionId est invalide", async () => {
      // When - Then
      await request(app.getHttpServer())
        .post(`/conseiller-test/connect/${'a'.repeat(65)}`)
        .type('form')
        .send(corps)
        .expect(HttpStatus.BAD_REQUEST)

      sinon.assert.notCalled(conseillerTestService.connect)
    })

    it('ne redirige pas quand la connexion réussit', async () => {
      // Given
      conseillerTestService.connect.resolves(emptySuccess())

      // When
      const response = await request(app.getHttpServer())
        .post('/conseiller-test/connect/une-interaction')
        .type('form')
        .send(corps)
        .expect(HttpStatus.CREATED)

      // Then
      expect(response.headers.location).toBeUndefined()
      sinon.assert.calledOnce(conseillerTestService.connect)
      const [interactionId, corpsRecu] =
        conseillerTestService.connect.firstCall.args
      expect(interactionId).toBe('une-interaction')
      expect(corpsRecu).toEqual(corps)
    })

    it('redirige en 303 vers le callback d’erreur du web quand la connexion échoue', async () => {
      // Given
      conseillerTestService.connect.resolves(
        failure(new AuthError('MotDePasse'))
      )

      // When - Then
      await request(app.getHttpServer())
        .post('/conseiller-test/connect/une-interaction')
        .type('form')
        .send(corps)
        .expect(HttpStatus.SEE_OTHER)
        .expect(
          'Location',
          'https://web.pass-emploi.incubateur.net/autherror?reason=MotDePasse&typeUtilisateur=CONSEILLER&structureUtilisateur=MILO'
        )
    })

    it('redirige avec la structure France Travail quand elle est choisie', async () => {
      // Given
      conseillerTestService.connect.resolves(
        failure(new AuthError('MotDePasse'))
      )

      // When - Then
      await request(app.getHttpServer())
        .post('/conseiller-test/connect/une-interaction')
        .type('form')
        .send({ ...corps, structure: 'FRANCE_TRAVAIL' })
        .expect(HttpStatus.SEE_OTHER)
        .expect(
          'Location',
          'https://web.pass-emploi.incubateur.net/autherror?reason=MotDePasse&typeUtilisateur=CONSEILLER&structureUtilisateur=FRANCE_TRAVAIL'
        )
    })

    it('redirige avec la structure Mission Locale quand la structure est inconnue', async () => {
      // Given
      conseillerTestService.connect.resolves(
        failure(new AuthError('Parametres'))
      )

      // When - Then
      await request(app.getHttpServer())
        .post('/conseiller-test/connect/une-interaction')
        .type('form')
        .send({ ...corps, structure: 'AUTRE' })
        .expect(HttpStatus.SEE_OTHER)
        .expect(
          'Location',
          'https://web.pass-emploi.incubateur.net/autherror?reason=Parametres&typeUtilisateur=CONSEILLER&structureUtilisateur=MILO'
        )
    })

    it('transmet un corps vide quand aucun corps n’est envoyé', async () => {
      // Given
      conseillerTestService.connect.resolves(
        failure(new AuthError('MotDePasse'))
      )

      // When
      await request(app.getHttpServer())
        .post('/conseiller-test/connect/une-interaction')
        .expect(HttpStatus.SEE_OTHER)

      // Then
      expect(conseillerTestService.connect.firstCall.args[1]).toEqual({})
    })
  })
})
