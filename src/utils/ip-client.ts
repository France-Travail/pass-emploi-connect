import { isIP } from 'node:net'

export function resoudreIpClient(
  depuisForwarded: boolean,
  headers: Record<string, string | undefined>,
  remoteAddress?: string
): string {
  if (!depuisForwarded) {
    return headers['x-real-ip'] ?? remoteAddress ?? ''
  }

  const forwarded = headers.forwarded
  if (forwarded) {
    const ip = extraireIpDeForwarded(forwarded)
    if (ip && isIP(ip)) {
      return ip
    }
  }

  return headers['x-real-ip'] ?? remoteAddress ?? ''
}

function extraireIpDeForwarded(forwarded: string): string | undefined {
  const premiereEntree = forwarded.split(',')[0].trim()
  const forMatch = premiereEntree.match(/for=([^;]+)/i)
  if (!forMatch) {
    return undefined
  }

  let valeur = forMatch[1].trim()

  if (valeur.startsWith('"') && valeur.endsWith('"')) {
    valeur = valeur.slice(1, -1)
  }

  if (valeur === 'unknown' || valeur.startsWith('_') || valeur === '') {
    return undefined
  }

  if (valeur.startsWith('[') && valeur.includes(']')) {
    const fermeture = valeur.indexOf(']')
    return valeur.slice(1, fermeture)
  }

  if (valeur.includes(':')) {
    const colonIndex = valeur.lastIndexOf(':')
    const avantColon = valeur.slice(0, colonIndex)
    if (avantColon.includes(':')) {
      return valeur
    }
    return avantColon
  }

  return valeur
}
