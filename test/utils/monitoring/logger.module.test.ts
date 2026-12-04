import { describe, it, expect } from 'vitest'
import { pinoHttpSerializers } from '../../../src/utils/monitoring/logger.module'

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
