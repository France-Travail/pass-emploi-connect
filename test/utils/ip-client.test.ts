import { describe, it, expect } from 'vitest'
import { resoudreIpClient } from '../../src/utils/ip-client'

describe('resoudreIpClient', () => {
  const remoteAddress = '10.0.0.1'

  describe('variable absente ou fausse', () => {
    it('ignore Forwarded et renvoie x-real-ip', () => {
      const headers = {
        forwarded: 'for=6.6.6.6',
        'x-real-ip': '86.195.150.131'
      }
      expect(resoudreIpClient(false, headers, remoteAddress)).toBe(
        '86.195.150.131'
      )
    })

    it('renvoie remoteAddress quand x-real-ip est absent', () => {
      const headers = { forwarded: 'for=6.6.6.6' }
      expect(resoudreIpClient(false, headers, remoteAddress)).toBe('10.0.0.1')
    })
  })

  describe('variable vraie', () => {
    it('renvoie la 1ʳᵉ entrée for= de Forwarded', () => {
      const headers = {
        forwarded: 'for=86.195.150.131',
        'x-real-ip': '95.111.137.7'
      }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe(
        '86.195.150.131'
      )
    })

    it('ignore les paramètres supplémentaires après le for=', () => {
      const headers = { forwarded: 'For=86.195.150.131;proto=https' }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe(
        '86.195.150.131'
      )
    })

    it('renvoie la 1ʳᵉ entrée quand plusieurs for= sont présents', () => {
      const headers = { forwarded: 'for=1.1.1.1, for=2.2.2.2' }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe('1.1.1.1')
    })

    it('extrait IPv6 entre crochets sans port', () => {
      const headers = { forwarded: 'for="[2001:db8::1]"' }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe('2001:db8::1')
    })

    it('extrait IPv6 entre crochets avec port', () => {
      const headers = { forwarded: 'for="[2001:db8::1]:4711"' }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe('2001:db8::1')
    })

    it('extrait IPv4 avec port', () => {
      const headers = { forwarded: 'for="1.2.3.4:80"' }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe('1.2.3.4')
    })

    it('replie sur x-real-ip quand Forwarded est absent', () => {
      const headers = { 'x-real-ip': '86.195.150.131' }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe(
        '86.195.150.131'
      )
    })

    it('replie sur x-real-ip quand for=unknown', () => {
      const headers = {
        forwarded: 'for=unknown',
        'x-real-ip': '86.195.150.131'
      }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe(
        '86.195.150.131'
      )
    })

    it('replie sur x-real-ip quand for= contient un identifiant obfusqué', () => {
      const headers = { forwarded: 'for=_cache', 'x-real-ip': '86.195.150.131' }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe(
        '86.195.150.131'
      )
    })

    it('replie sur x-real-ip quand la valeur for= est vide', () => {
      const headers = { forwarded: 'for=', 'x-real-ip': '86.195.150.131' }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe(
        '86.195.150.131'
      )
    })

    it("replie sur x-real-ip quand la valeur for= n'est pas une IP valide", () => {
      const headers = {
        forwarded: 'for=not-an-ip',
        'x-real-ip': '86.195.150.131'
      }
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe(
        '86.195.150.131'
      )
    })

    it('replie sur remoteAddress quand Forwarded et x-real-ip sont absents', () => {
      const headers = {}
      expect(resoudreIpClient(true, headers, remoteAddress)).toBe('10.0.0.1')
    })
  })
})
