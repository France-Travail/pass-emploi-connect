import { describe, expect, it } from 'vitest'
import { resoudreIpClient } from '../../src/utils/ip-client'

const IP_DU_LB = '95.111.137.7'
const ADRESSE_SOCKET = '10.0.0.1'

describe('resoudreIpClient', () => {
  it.each([
    ['for=86.195.150.131', '86.195.150.131'],
    ['For=86.195.150.131', '86.195.150.131'],
    ['proto=https; for=86.195.150.131', '86.195.150.131'],
    ['for=1.1.1.1, for=2.2.2.2', '1.1.1.1'],
    ['for="1.2.3.4:80"', '1.2.3.4'],
    ['for="[2001:db8::1]"', '2001:db8::1'],
    ['for="[2001:db8::1]:4711"', '2001:db8::1'],
    ['for=2a01:e0a::1f2:7', '2a01:e0a::1f2:7'],
    ['for=::ffff:1.2.3.4', '::ffff:1.2.3.4'],
    ['for=unknown', IP_DU_LB],
    ['for=_cache', IP_DU_LB],
    ['for=', IP_DU_LB],
    ['for=pas-une-ip', IP_DU_LB],
    ['xfor=1.2.3.4', IP_DU_LB],
    ['proto=https, for=1.2.3.4', IP_DU_LB],
    ['', IP_DU_LB]
  ])('renvoie pour Forwarded « %s » l’IP %s', (forwarded, ipAttendue) => {
    // When
    const ip = resoudreIpClient(
      { forwarded, 'x-real-ip': IP_DU_LB },
      ADRESSE_SOCKET
    )

    // Then
    expect(ip).toBe(ipAttendue)
  })

  it('renvoie x-real-ip sans Forwarded, comme en prod sans le LB', () => {
    // When
    const ip = resoudreIpClient(
      { 'x-real-ip': '86.195.150.131' },
      ADRESSE_SOCKET
    )

    // Then
    expect(ip).toBe('86.195.150.131')
  })

  it('fait confiance à un Forwarded forgé : risque assumé tant que l’app est joignable sans le LB', () => {
    // When
    const ip = resoudreIpClient(
      { forwarded: 'for=6.6.6.6', 'x-real-ip': '86.195.150.131' },
      ADRESSE_SOCKET
    )

    // Then
    expect(ip).toBe('6.6.6.6')
  })

  it('renvoie l’adresse de la socket sans Forwarded ni x-real-ip, ou avec un x-real-ip vide', () => {
    // When
    const sansEnTete = resoudreIpClient({}, ADRESSE_SOCKET)
    const avecXRealIpVide = resoudreIpClient(
      { 'x-real-ip': '' },
      ADRESSE_SOCKET
    )

    // Then
    expect(sansEnTete).toBe(ADRESSE_SOCKET)
    expect(avecXRealIpVide).toBe(ADRESSE_SOCKET)
  })

  it('ne renvoie rien sans aucune source d’IP', () => {
    // When
    const ip = resoudreIpClient({})

    // Then
    expect(ip).toBeUndefined()
  })
})
