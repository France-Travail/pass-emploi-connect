import Redis from 'ioredis'
import ProviderClass, { errors, interactionPolicy } from 'oidc-provider'
import request from 'supertest'
import { PassEmploiAPIClient } from '../../src/api/pass-emploi-api.client'
import { Configuration } from '../../src/config/configuration'
import { Account } from '../../src/domain/account'
import { User } from '../../src/domain/user'
import { OidcService } from '../../src/oidc-provider/oidc.service'
import {
  OidcProviderModule,
  ProviderClass as ProviderClassType
} from '../../src/oidc-provider/provider'
import { TokenExchangeGrant } from '../../src/oidc-provider/token-exchange.grant'
import {
  NonTrouveError,
  UtilisateurRattacheMiloError
} from '../../src/utils/result/error'
import { failure } from '../../src/utils/result/result'
import { StubbedClass, stubClass } from '../test-utils'
import { testConfig } from '../test-utils/module-for-testing'

describe('Refresh d’un jeune France Travail rattaché à une Mission Locale', () => {
  const accountIdJeuneFT = Account.fromAccountToAccountId({
    sub: 'sub-france-travail',
    type: User.Type.JEUNE,
    structure: User.Structure.FRANCE_TRAVAIL
  })
  const store = new Map<string, unknown>()
  let passEmploiAPIClient: StubbedClass<PassEmploiAPIClient>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let provider: any

  const fakeRedis = (): Redis => {
    type MultiFake = Record<string, (...args: unknown[]) => unknown>
    const multi: MultiFake = {
      set: (...args: unknown[]) => {
        store.set(args[0] as string, args[1])
        return multi
      },
      hmset: (...args: unknown[]) => {
        store.set(args[0] as string, args[1])
        return multi
      },
      expire: () => multi,
      rpush: () => multi,
      exec: async (): Promise<unknown[]> => []
    }
    return {
      multi: (): MultiFake => multi,
      ttl: async (): Promise<number> => -2,
      get: async (key: string): Promise<unknown> => store.get(key),
      hgetall: async (key: string): Promise<unknown> => store.get(key) ?? {}
    } as unknown as Redis
  }

  const unRefreshTokenValide = async (): Promise<string> => {
    const grant = new provider.Grant({
      accountId: accountIdJeuneFT,
      clientId: 'app'
    })
    grant.addOIDCScope('openid')
    const grantId = await grant.save()
    const refreshToken = new provider.RefreshToken({
      accountId: accountIdJeuneFT,
      clientId: 'app',
      grantId,
      scope: 'openid'
    })
    return refreshToken.save()
  }

  const rafraichir = (refreshToken: string): request.Test =>
    request(provider.callback())
      .post('/protocol/openid-connect/token')
      .auth('app', 'app-secret')
      .type('form')
      .send({ grant_type: 'refresh_token', refresh_token: refreshToken })

  beforeAll(() => {
    const opm: OidcProviderModule = {
      Provider: ProviderClass as unknown as ProviderClassType,
      interactionPolicy,
      errors
    }
    const tokenExchangeGrant = {
      handler: async (): Promise<void> => undefined
    } as unknown as TokenExchangeGrant
    passEmploiAPIClient = stubClass(PassEmploiAPIClient)

    const clientsDeTest = testConfig().get<Configuration['clients']>('clients')!
    const oidcService = new OidcService(
      testConfig({
        clients: {
          ...clientsDeTest,
          app: {
            id: 'app',
            secret: 'app-secret',
            callbacks: ['fr.passemploi.app:/login-callback']
          }
        }
      }),
      opm,
      fakeRedis(),
      tokenExchangeGrant,
      passEmploiAPIClient
    )
    provider = oidcService.getProvider()
  })

  beforeEach(() => {
    store.clear()
    passEmploiAPIClient.getUser.reset()
  })

  it('répond invalid_grant avec le motif UTILISATEUR_RATTACHE_MILO', async () => {
    // Given
    passEmploiAPIClient.getUser.resolves(
      failure(new UtilisateurRattacheMiloError('sub-france-travail'))
    )
    const refreshToken = await unRefreshTokenValide()

    // When
    const reponse = await rafraichir(refreshToken)

    // Then
    expect(reponse.status).toEqual(400)
    expect(reponse.body).toEqual({
      error: 'invalid_grant',
      error_description: 'UTILISATEUR_RATTACHE_MILO'
    })
  })

  it('répond invalid_grant sans motif dédié quand le compte est introuvable', async () => {
    // Given
    passEmploiAPIClient.getUser.resolves(
      failure(new NonTrouveError('Utilisateur', 'sub-france-travail'))
    )
    const refreshToken = await unRefreshTokenValide()

    // When
    const reponse = await rafraichir(refreshToken)

    // Then
    expect(reponse.status).toEqual(400)
    expect(reponse.body.error).toEqual('invalid_grant')
    expect(reponse.body.error_description).not.toEqual(
      'UTILISATEUR_RATTACHE_MILO'
    )
  })
})
