import { randomUUID } from 'crypto'
import Redis from 'ioredis'
import { decodeJwt } from 'jose'
import ProviderClass, { errors, interactionPolicy } from 'oidc-provider'
import request from 'supertest'
import { PassEmploiAPIClient } from '../../src/api/pass-emploi-api.client'
import { Account } from '../../src/domain/account'
import { Profil, User } from '../../src/domain/user'
import { OidcService } from '../../src/oidc-provider/oidc.service'
import {
  OidcProviderModule,
  ProviderClass as ProviderClassType
} from '../../src/oidc-provider/provider'
import { TokenExchangeGrant } from '../../src/oidc-provider/token-exchange.grant'
import { VerifierStatutFTUsecase } from '../../src/statut-ft/verifier-statut-ft.usecase'
import { success } from '../../src/utils/result/result'
import { sinon, StubbedClass, stubClass } from '../test-utils'
import { unUser } from '../test-utils/fixtures'
import { testConfig } from '../test-utils/module-for-testing'

const ROUTE_TOKEN = '/protocol/openid-connect/token'
const SCOPE = 'openid profile email offline_access'
const REDIRECT_URI = 'fr.pass-emploi.app:/callback'

describe('Vérification du statut FT au travers du vrai oidc-provider', () => {
  const clients = testConfig().get('clients')
  const config = testConfig({
    clients: { ...clients, app: { ...clients.app, callbacks: [REDIRECT_URI] } }
  })
  const account: Account = {
    sub: 'un-sub-ft',
    type: User.Type.JEUNE,
    structure: User.Structure.FT_ESPACE_CANDIDAT
  }
  const accountId = Account.fromAccountToAccountId(account)
  const userDuGet = unUser({
    userType: User.Type.JEUNE,
    userStructure: User.Structure.FT_ESPACE_CANDIDAT,
    userProfile: {
      structure: Profil.Structure.FRANCE_TRAVAIL,
      dispositif: Profil.Dispositif.ESPACE_CANDIDAT
    }
  })
  const profilVerifie: Profil = {
    structure: Profil.Structure.FRANCE_TRAVAIL,
    dispositif: Profil.Dispositif.DEMANDEUR_D_EMPLOI
  }

  let redis: Redis
  let passEmploiAPIClient: StubbedClass<PassEmploiAPIClient>
  let verifierStatutFTUsecase: StubbedClass<VerifierStatutFTUsecase>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let provider: any

  beforeEach(() => {
    // eslint-disable-next-line no-process-env
    redis = new Redis(process.env.REDIS_URL!, {
      keyPrefix: `test-refresh-statut-ft-${randomUUID()}:`
    })
    passEmploiAPIClient = stubClass(PassEmploiAPIClient)
    passEmploiAPIClient.getUser.resolves(
      success({ user: userDuGet, doitVerifierStatutFT: true })
    )
    verifierStatutFTUsecase = stubClass(VerifierStatutFTUsecase)
    verifierStatutFTUsecase.execute.resolves({
      ...userDuGet,
      userProfile: profilVerifie
    })

    const opm: OidcProviderModule = {
      Provider: ProviderClass as unknown as ProviderClassType,
      interactionPolicy,
      errors
    }
    provider = new OidcService(
      config,
      opm,
      redis,
      {} as TokenExchangeGrant,
      passEmploiAPIClient,
      verifierStatutFTUsecase
    ).getProvider()
  })

  afterEach(async () => {
    const prefixe = redis.options.keyPrefix!
    const cles = await redis.keys(`${prefixe}*`)
    if (cles.length > 0) {
      await redis.del(...cles.map(cle => cle.slice(prefixe.length)))
    }
    await redis.quit()
    sinon.restore()
  })

  async function unGrant(): Promise<string> {
    const grant = new provider.Grant({ accountId, clientId: 'app' })
    grant.addOIDCScope(SCOPE)
    grant.addResourceScope(
      config.get('ressourceServer.url'),
      config.get('ressourceServer.scopes')
    )
    return grant.save()
  }

  function postToken(form: Record<string, string>): request.Test {
    return request(provider.callback())
      .post(ROUTE_TOKEN)
      .auth('app', 'app-secret')
      .type('form')
      .send(form)
  }

  it('au refresh, porte le profil vérifié dans l’id token et l’access token sans toucher userStructure', async () => {
    // Given
    const grantId = await unGrant()
    const refreshToken = await new provider.RefreshToken({
      accountId,
      clientId: 'app',
      grantId,
      scope: SCOPE,
      gty: 'authorization_code',
      resource: config.get('ressourceServer.url')
    }).save()

    // When
    const reponse = await postToken({
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    })

    // Then
    expect(reponse.status).toBe(200)
    sinon.assert.calledOnce(verifierStatutFTUsecase.execute)
    for (const jeton of [reponse.body.id_token, reponse.body.access_token]) {
      const claims = decodeJwt(jeton)
      expect(claims.userProfile).toEqual(profilVerifie)
      expect(claims.userStructure).toBe(User.Structure.FT_ESPACE_CANDIDAT)
      expect(claims).not.toHaveProperty('doitVerifierStatutFT')
    }
  })

  it('à l’échange du code du login, ne lance pas la vérification', async () => {
    // Given
    const grantId = await unGrant()
    const client = await provider.Client.find('app')
    const code = await new provider.AuthorizationCode({
      accountId,
      client,
      grantId,
      scope: SCOPE,
      redirectUri: REDIRECT_URI,
      resource: config.get('ressourceServer.url')
    }).save()

    // When
    const reponse = await postToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI
    })

    // Then
    expect(reponse.status).toBe(200)
    sinon.assert.notCalled(verifierStatutFTUsecase.execute)
    expect(decodeJwt(reponse.body.id_token).userProfile).toEqual(
      userDuGet.userProfile
    )
  })
})
