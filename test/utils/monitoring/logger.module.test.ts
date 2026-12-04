import {
  isSensitiveKey,
  serializeBodyForLog,
  toEcsError,
  customLogLevel,
  pinoHttpSerializers
} from '../../../src/utils/monitoring/logger.module'

describe('logger.module helpers', () => {
  describe('isSensitiveKey', () => {
    it('détecte les clés sensibles par fragment, insensible à la casse', () => {
      expect(isSensitiveKey('access_token')).toBe(true)
      expect(isSensitiveKey('Authorization')).toBe(true)
      expect(isSensitiveKey('client_secret')).toBe(true)
      expect(isSensitiveKey('nom')).toBe(false)
      expect(isSensitiveKey('code')).toBe(false)
    })
  })

  describe('serializeBodyForLog', () => {
    it('masque les valeurs des clés sensibles dans un objet', () => {
      // When
      const result = serializeBodyForLog({ nom: 'Dupont', token: 'abc' })

      // Then
      expect(result).toContain('Dupont')
      expect(result).toContain('[Redacted]')
      expect(result).not.toContain('abc')
    })

    it('retourne undefined pour un body vide', () => {
      expect(serializeBodyForLog(undefined)).toBeUndefined()
      expect(serializeBodyForLog({})).toBeUndefined()
    })

    it('masque les clés sensibles dans une URLSearchParams', () => {
      // Given
      const params = new URLSearchParams({ scope: 'openid', secret: 'xyz' })

      // When
      const result = serializeBodyForLog(params)

      // Then
      expect(result).toContain('openid')
      expect(result).toContain('%5BRedacted%5D')
    })
  })

  describe('toEcsError', () => {
    it('convertit une Error JS', () => {
      // When
      const result = toEcsError(new TypeError('boom'))

      // Then
      expect(result.type).toEqual('TypeError')
      expect(result.message).toEqual('boom')
      expect(result.stack_trace).toBeDefined()
    })

    it('convertit une erreur métier code/message', () => {
      expect(toEcsError({ code: 'AUTHORIZE', message: 'échec' })).toEqual({
        type: 'AUTHORIZE',
        message: 'échec'
      })
    })

    it('convertit une valeur inconnue', () => {
      expect(toEcsError('oops')).toEqual({ type: 'Unknown', message: 'oops' })
    })
  })

  describe('customLogLevel', () => {
    it('ne logue pas une réponse 429 du rate limit', () => {
      // Given
      const req = { refuseeParLeRateLimit: true } as any
      const res = { statusCode: 429 }

      // When
      const level = customLogLevel(req, res)

      // Then
      expect(level).toEqual('silent')
    })

    it("ne logue pas un refus du rate limit qui renvoie vers l'app", () => {
      // Given
      const req = { refuseeParLeRateLimit: true } as Parameters<
        typeof customLogLevel
      >[0]
      const res = { statusCode: 303 }

      // When
      const level = customLogLevel(req, res)

      // Then
      expect(level).toEqual('silent')
    })

    it('logue en info une réponse 429 qui ne vient pas du rate limit', () => {
      expect(customLogLevel({} as any, { statusCode: 429 })).toEqual('info')
    })

    it('logue en error les 5xx', () => {
      expect(customLogLevel({} as any, { statusCode: 500 })).toEqual('error')
      expect(customLogLevel({} as any, { statusCode: 503 })).toEqual('error')
    })

    it('logue en info les autres statuts', () => {
      expect(customLogLevel({} as any, { statusCode: 200 })).toEqual('info')
      expect(customLogLevel({} as any, { statusCode: 400 })).toEqual('info')
      expect(customLogLevel({} as any, { statusCode: 404 })).toEqual('info')
    })
  })
})

describe('pinoHttpSerializers', () => {
  describe('req', () => {
    it('conserve les champs standards et ajoute client_ip depuis Forwarded', () => {
      const serializedReq = {
        id: 'req-123',
        method: 'GET',
        url: '/test',
        query: { foo: 'bar' },
        params: {},
        headers: {
          forwarded: 'for=86.195.150.131',
          'x-real-ip': '95.111.137.7',
          'user-agent': 'Mozilla/5.0'
        },
        remoteAddress: '95.111.137.7',
        remotePort: 54321
      }

      const result = pinoHttpSerializers.req(serializedReq)

      expect(result).toEqual({
        id: 'req-123',
        method: 'GET',
        url: '/test',
        query: { foo: 'bar' },
        params: {},
        headers: {
          forwarded: 'for=86.195.150.131',
          'x-real-ip': '95.111.137.7',
          'user-agent': 'Mozilla/5.0'
        },
        remoteAddress: '95.111.137.7',
        remotePort: 54321,
        client_ip: '86.195.150.131'
      })
    })

    it('conserve les champs standards et ajoute client_ip depuis x-real-ip quand Forwarded est absent', () => {
      const serializedReq = {
        id: 'req-456',
        method: 'POST',
        url: '/api/action',
        headers: {
          'x-real-ip': '10.0.0.1',
          'content-type': 'application/json'
        },
        remoteAddress: '192.168.1.1'
      }

      const result = pinoHttpSerializers.req(serializedReq)

      expect(result).toEqual({
        id: 'req-456',
        method: 'POST',
        url: '/api/action',
        headers: {
          'x-real-ip': '10.0.0.1',
          'content-type': 'application/json'
        },
        remoteAddress: '192.168.1.1',
        client_ip: '10.0.0.1'
      })
    })

    it('utilise remoteAddress quand ni Forwarded ni x-real-ip ne sont présents', () => {
      const serializedReq = {
        id: 'req-789',
        method: 'PUT',
        url: '/update',
        headers: {},
        remoteAddress: '172.16.0.5'
      }

      const result = pinoHttpSerializers.req(serializedReq)

      expect(result.client_ip).toBe('172.16.0.5')
      expect(result.id).toBe('req-789')
      expect(result.method).toBe('PUT')
    })
  })
})
