import { HttpStatus, INestApplication } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { APP_FILTER, APP_GUARD } from '@nestjs/core'
import { TerminusModule } from '@nestjs/terminus'
import { Test } from '@nestjs/testing'
import { randomUUID } from 'crypto'
import { Request, Response } from 'express'
import Redis from 'ioredis'
import { createSandbox, SinonSpy, SinonStub } from 'sinon'
import request from 'supertest'
import { Configuration } from '../../src/config/configuration'
import { InviteController } from '../../src/idp/invite/invite.controller'
import { InviteService } from '../../src/idp/invite/invite.service'
import { MiloJeuneController } from '../../src/idp/milo-jeune/milo-jeune.controller'
import { MiloJeuneService } from '../../src/idp/milo-jeune/milo-jeune.service'
import { OidcController } from '../../src/oidc-provider/oidc.controller'
import { OidcService } from '../../src/oidc-provider/oidc.service'
import {
  delaiLisible,
  descriptionOAuth,
  RateLimitFilter
} from '../../src/rate-limit/rate-limit.filter'
import { RateLimitGuard } from '../../src/rate-limit/rate-limit.guard'
import { RateLimitModule } from '../../src/rate-limit/rate-limit.module'
import { RATE_LIMIT_REDIS } from '../../src/rate-limit/rate-limit-redis.client'
import { rootLogger } from '../../src/utils/monitoring/logger.module'
import { emptySuccess, success } from '../../src/utils/result/result'
import { testConfig } from '../test-utils/module-for-testing'
import { stubClassSandbox } from '../test-utils/types'

const ROUTE_IDP = '/milo-jeune/connect/interaction'
const ROUTE_AUTH = '/auth/realms/pass-emploi/protocol/openid-connect/auth'
const ROUTE_TOKEN = '/auth/realms/pass-emploi/protocol/openid-connect/token'
const ROUTE_RETOUR_IDP = '/auth/realms/pass-emploi/broker/similo-jeune/endpoint'
const ACCEPT_NAVIGATEUR =
  'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'

const ISSUER = 'https://id.pass-emploi.test/auth/realms/pass-emploi'
const REDIRECT_APP = 'fr.pass-emploi.app:/login-callback'
const REDIRECT_WEB = 'https://web.pass-emploi.test/api/auth/callback/keycloak'

const rateLimit: Configuration['rateLimit'] = {
  actif: true,
  redisUrl: 'redis://inutilise-client-remplace-par-le-test',
  ip: { fenetreSecondes: 60, limite: 2, tokenActif: true, limiteToken: 1 },
  creationInvite: { fenetreSecondes: 60, limite: 100, limiteIp: 100 }
}

const clients: Record<
  string,
  {
    applicationType: 'native' | 'web'
    redirectUriAllowed: (uri: string) => boolean
  }
> = {
  app: {
    applicationType: 'native',
    redirectUriAllowed: uri => uri === REDIRECT_APP
  },
  web: {
    applicationType: 'web',
    redirectUriAllowed: uri => uri === REDIRECT_WEB
  }
}

const interactionApp = {
  uid: 'interaction-app',
  params: {
    client_id: 'app',
    redirect_uri: REDIRECT_APP,
    state: 'state-app'
  }
}
const interactionWeb = {
  uid: 'interaction-web',
  params: {
    client_id: 'web',
    redirect_uri: REDIRECT_WEB,
    state: 'state-web'
  }
}

describe('RateLimitFilter', () => {
  const keyPrefix = `test-rate-limit-filter-${randomUUID()}:`
  const spies = createSandbox()
  let redis: Redis
  let app: INestApplication
  let findInteraction: SinonStub

  async function epuiserLeQuotaIp(ip: string): Promise<void> {
    for (let i = 0; i < 2; i++) {
      await request(app.getHttpServer())
        .get(ROUTE_IDP)
        .set('x-real-ip', ip)
        .expect(HttpStatus.TEMPORARY_REDIRECT)
    }
  }

  function parametresDeRetour(location: string): Record<string, string> {
    return Object.fromEntries(new URL(location).searchParams)
  }

  beforeAll(async () => {
    // eslint-disable-next-line no-process-env
    redis = new Redis(process.env.REDIS_URL!, { keyPrefix })

    const sandbox = createSandbox()
    const miloJeuneService = stubClassSandbox(MiloJeuneService, sandbox)
    miloJeuneService.getAuthorizationUrl.returns(success('https://milo.fr'))
    const inviteService = stubClassSandbox(InviteService, sandbox)
    inviteService.connect.resolves(emptySuccess())
    findInteraction = sandbox.stub()

    const testingModule = await Test.createTestingModule({
      imports: [ConfigModule, TerminusModule, RateLimitModule],
      providers: [
        { provide: APP_GUARD, useClass: RateLimitGuard },
        { provide: APP_FILTER, useClass: RateLimitFilter },
        { provide: MiloJeuneService, useValue: miloJeuneService },
        { provide: InviteService, useValue: inviteService },
        {
          provide: OidcService,
          useValue: {
            callback:
              () =>
              async (_req: Request, res: Response): Promise<void> => {
                res.status(HttpStatus.OK).send()
              },
            findInteraction,
            getProvider: (): object => ({
              issuer: ISSUER,
              Client: {
                find: async (
                  id: string
                ): Promise<(typeof clients)[string] | undefined> => clients[id]
              }
            })
          }
        }
      ],
      controllers: [OidcController, MiloJeuneController, InviteController]
    })
      .overrideProvider(ConfigService)
      .useValue(testConfig({ rateLimit }))
      .overrideProvider(RATE_LIMIT_REDIS)
      .useValue(redis)
      .compile()

    app = testingModule.createNestApplication()
    await app.init()
  })

  beforeEach(() => {
    findInteraction.reset()
    findInteraction.resolves(undefined)
    findInteraction.withArgs(interactionApp.uid).resolves(interactionApp)
    findInteraction.withArgs(interactionWeb.uid).resolves(interactionWeb)
  })

  afterEach(async () => {
    spies.restore()
    const keys = await redis.keys(`${keyPrefix}*`)
    if (keys.length > 0) {
      await redis.del(...keys.map(key => key.slice(keyPrefix.length)))
    }
  })

  afterAll(async () => {
    await app.close()
    await redis.quit()
  })

  describe("rend la main à l'app mobile", () => {
    it('sur /auth, vers son redirect_uri avec une erreur OAuth', async () => {
      // Given
      const ip = '10.10.0.1'
      await epuiserLeQuotaIp(ip)

      // When
      const response = await request(app.getHttpServer())
        .get(ROUTE_AUTH)
        .query({
          client_id: 'app',
          redirect_uri: REDIRECT_APP,
          response_type: 'code',
          state: 'state-auth'
        })
        .set('x-real-ip', ip)
        .set('accept', ACCEPT_NAVIGATEUR)

      // Then
      expect(response.status).toBe(HttpStatus.SEE_OTHER)
      expect(response.headers.location.startsWith(`${REDIRECT_APP}?`)).toBe(
        true
      )
      expect(parametresDeRetour(response.headers.location)).toEqual({
        error: 'temporarily_unavailable',
        error_description: expect.stringMatching(
          /^Rate limit exceeded\. Retry-After: \d+$/
        ),
        state: 'state-auth',
        iss: ISSUER
      })
    })

    it("à la création d'invité, avec le state de l'interaction", async () => {
      // Given
      const ip = '10.10.0.2'
      await epuiserLeQuotaIp(ip)

      // When
      const response = await request(app.getHttpServer())
        .get(`/invite/connect/${interactionApp.uid}`)
        .set('x-real-ip', ip)
        .set('accept', ACCEPT_NAVIGATEUR)

      // Then
      expect(response.status).toBe(HttpStatus.SEE_OTHER)
      expect(parametresDeRetour(response.headers.location)).toMatchObject({
        error: 'temporarily_unavailable',
        state: 'state-app'
      })
    })

    it("au retour de l'IDP, via l'interaction portée par le state", async () => {
      // Given
      const ip = '10.10.0.3'
      await epuiserLeQuotaIp(ip)

      // When
      const response = await request(app.getHttpServer())
        .get(ROUTE_RETOUR_IDP)
        .query({ state: interactionApp.uid, code: 'code-idp' })
        .set('x-real-ip', ip)

      // Then
      expect(response.status).toBe(HttpStatus.SEE_OTHER)
      expect(parametresDeRetour(response.headers.location)).toMatchObject({
        error: 'temporarily_unavailable',
        state: 'state-app'
      })
    })

    it("à la reprise de l'autorisation", async () => {
      // Given
      const ip = '10.10.0.4'
      await epuiserLeQuotaIp(ip)

      // When
      const response = await request(app.getHttpServer())
        .get(`${ROUTE_AUTH}/${interactionApp.uid}`)
        .set('x-real-ip', ip)

      // Then
      expect(response.status).toBe(HttpStatus.SEE_OTHER)
      expect(parametresDeRetour(response.headers.location)).toMatchObject({
        error: 'temporarily_unavailable',
        state: 'state-app'
      })
    })
  })

  describe('ne redirige pas', () => {
    it('vers un redirect_uri non enregistré pour le client', async () => {
      // Given
      const ip = '10.10.0.5'
      await epuiserLeQuotaIp(ip)

      // When
      const response = await request(app.getHttpServer())
        .get(ROUTE_AUTH)
        .query({ client_id: 'app', redirect_uri: 'https://pirate.test/cb' })
        .set('x-real-ip', ip)
        .set('accept', ACCEPT_NAVIGATEUR)

      // Then
      expect(response.status).toBe(HttpStatus.TOO_MANY_REQUESTS)
      expect(response.headers.location).toBeUndefined()
    })

    it('un client qui ne demande pas le mode query', async () => {
      // Given
      const ip = '10.10.0.6'
      await epuiserLeQuotaIp(ip)

      // When
      const response = await request(app.getHttpServer())
        .get(ROUTE_AUTH)
        .query({
          client_id: 'app',
          redirect_uri: REDIRECT_APP,
          response_mode: 'fragment'
        })
        .set('x-real-ip', ip)

      // Then
      expect(response.status).toBe(HttpStatus.TOO_MANY_REQUESTS)
    })

    it('le client web, qui reçoit la page HTML', async () => {
      // Given
      const ip = '10.10.0.7'
      await epuiserLeQuotaIp(ip)

      // When
      const response = await request(app.getHttpServer())
        .get(`/invite/connect/${interactionWeb.uid}`)
        .set('x-real-ip', ip)
        .set('accept', ACCEPT_NAVIGATEUR)

      // Then
      expect(response.status).toBe(HttpStatus.TOO_MANY_REQUESTS)
      expect(response.headers['content-type']).toContain('text/html')
    })

    it("et retombe sur la réponse de refus si l'interaction est illisible, avec un seul log par minute", async () => {
      // Given
      const ip = '10.10.0.8'
      await epuiserLeQuotaIp(ip)
      findInteraction
        .withArgs(interactionApp.uid)
        .rejects(new Error('redis indisponible'))
      const loggerWarn: SinonSpy = spies.spy(rootLogger, 'warn')

      // When
      const response = await request(app.getHttpServer())
        .get(`/invite/connect/${interactionApp.uid}`)
        .set('x-real-ip', ip)
      await request(app.getHttpServer())
        .get(`/invite/connect/${interactionApp.uid}`)
        .set('x-real-ip', ip)

      // Then
      expect(response.status).toBe(HttpStatus.TOO_MANY_REQUESTS)
      expect(
        loggerWarn
          .getCalls()
          .filter(call => call.args[1] === 'rate_limit_retour_app_failed')
      ).toHaveLength(1)
    })
  })

  it('renvoie une page HTML en français avec le délai au navigateur', async () => {
    // Given
    const ip = '10.10.0.9'
    await epuiserLeQuotaIp(ip)

    // When
    const response = await request(app.getHttpServer())
      .get(ROUTE_IDP)
      .set('x-real-ip', ip)
      .set('accept', ACCEPT_NAVIGATEUR)

    // Then
    expect(response.status).toBe(HttpStatus.TOO_MANY_REQUESTS)
    expect(response.headers['content-type']).toContain('text/html')
    expect(response.text).toContain('<html lang="fr">')
    expect(response.text).toMatch(/réessayer dans \d+ (secondes?|minute)</)
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0)
  })

  it("garde sur /token le JSON d'origine, sans champ error OAuth", async () => {
    // Given
    const ip = '10.10.0.10'
    await request(app.getHttpServer())
      .post(ROUTE_TOKEN)
      .set('x-real-ip', ip)
      .expect(HttpStatus.OK)

    // When
    const response = await request(app.getHttpServer())
      .post(ROUTE_TOKEN)
      .set('x-real-ip', ip)
      .set('accept', 'application/json')

    // Then
    expect(response.status).toBe(HttpStatus.TOO_MANY_REQUESTS)
    expect(response.body).toEqual({
      statusCode: 429,
      message: 'Trop de requêtes, réessayez dans quelques instants.'
    })
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0)
  })

  it("renvoie le JSON à un client qui ne précise pas ce qu'il accepte", async () => {
    // Given
    const ip = '10.10.0.11'
    await epuiserLeQuotaIp(ip)

    // When
    const response = await request(app.getHttpServer())
      .get(ROUTE_IDP)
      .set('x-real-ip', ip)

    // Then
    expect(response.status).toBe(HttpStatus.TOO_MANY_REQUESTS)
    expect(response.body).toEqual({
      statusCode: 429,
      message: 'Trop de requêtes, réessayez dans quelques instants.'
    })
  })
})

describe('delaiLisible', () => {
  it('donne les secondes sous la minute', () => {
    expect([1, 15, 59.2].map(delaiLisible)).toEqual([
      '1 seconde',
      '15 secondes',
      '1 minute'
    ])
  })

  it('arrondit à la minute supérieure au-delà', () => {
    expect([60, 61, 600].map(delaiLisible)).toEqual([
      '1 minute',
      '2 minutes',
      '10 minutes'
    ])
  })

  it('reste vague sans Retry-After valide', () => {
    expect([undefined, '', 'abc', 0, -5].map(delaiLisible)).toEqual(
      Array(5).fill('quelques instants')
    )
  })
})

describe('descriptionOAuth', () => {
  it('donne le délai en secondes, en ASCII', () => {
    expect(descriptionOAuth('61.2')).toBe(
      'Rate limit exceeded. Retry-After: 62'
    )
    expect(descriptionOAuth(undefined)).toBe('Rate limit exceeded.')
  })

  it("n'écrit jamais « minutes », que l'app prend pour une horloge déréglée", () => {
    expect(descriptionOAuth(3600)).not.toContain('minute')
  })
})
