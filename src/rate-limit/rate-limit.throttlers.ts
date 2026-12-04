import { ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { normalizeIp, ThrottlerOptions } from '@nestjs/throttler'
import { Request } from 'express'
import { resoudreIpClient } from '../utils/ip-client'
import {
  estUnClientServeurAuthentifie,
  IdentifiantsClient
} from './client-serveur'
import { CREATION_INVITE_KEY } from './creation-invite.decorator'
import { RateLimitConfig } from './rate-limit.config'

const CHEMIN_TOKEN = '/protocol/openid-connect/token'
const CHEMINS_STATIQUES = [
  '/.well-known/openid-configuration',
  '/protocol/openid-connect/certs'
]

const LOGOUT = /\/protocol\/openid-connect\/logout(\/(confirm|success))?$/

const reflector = new Reflector()

function estUneRequeteToken(context: ExecutionContext): boolean {
  return context
    .switchToHttp()
    .getRequest<Request>()
    .path.endsWith(CHEMIN_TOKEN)
}

function estUneRequeteStatique(context: ExecutionContext): boolean {
  const chemin = context.switchToHttp().getRequest<Request>().path
  return CHEMINS_STATIQUES.some(statique => chemin.endsWith(statique))
}

function estUnLogout(context: ExecutionContext): boolean {
  return LOGOUT.test(context.switchToHttp().getRequest<Request>().path)
}

function estUneCreationInvite(context: ExecutionContext): boolean {
  return (
    reflector.get<boolean>(CREATION_INVITE_KEY, context.getHandler()) === true
  )
}

function ipDuClient(
  _req: Record<string, unknown>,
  context: ExecutionContext,
  depuisForwarded: boolean
): string {
  const req = context.switchToHttp().getRequest<Request>()
  const headers: Record<string, string | undefined> = {
    forwarded: req.header('forwarded'),
    'x-real-ip': req.header('x-real-ip')
  }
  return resoudreIpClient(depuisForwarded, headers, req.socket.remoteAddress)
}

export function cleDuThrottler(
  _context: ExecutionContext,
  tracker: string,
  nom: string
): string {
  return `rate-limit:${nom}:${normalizeIp(tracker)}`
}

export function nomDuThrottler(cle: string): string {
  return cle.split(':')[1]
}

export function creerThrottlers(
  config: RateLimitConfig,
  clientsServeur: IdentifiantsClient[],
  ipClientDepuisForwarded: boolean
): ThrottlerOptions[] {
  const getTrackerIp = (
    _req: Record<string, unknown>,
    context: ExecutionContext
  ): string => ipDuClient(_req, context, ipClientDepuisForwarded)

  const throttlerIpToken: ThrottlerOptions[] =
    config.ip.limiteToken === undefined
      ? []
      : [
          {
            name: 'ip-token',
            ttl: config.ip.fenetreMs,
            limit: config.ip.limiteToken,
            skipIf: context =>
              !estUneRequeteToken(context) ||
              estUnClientServeurAuthentifie(
                context.switchToHttp().getRequest<Request>(),
                clientsServeur
              ),
            getTracker: getTrackerIp,
            generateKey: cleDuThrottler,
            setHeaders: false
          }
        ]

  return [
    {
      name: 'ip',
      ttl: config.ip.fenetreMs,
      limit: config.ip.limite,
      skipIf: context =>
        estUneRequeteToken(context) ||
        estUneRequeteStatique(context) ||
        estUnLogout(context),
      getTracker: getTrackerIp,
      generateKey: cleDuThrottler,
      setHeaders: false
    },
    ...throttlerIpToken,
    {
      name: 'creation-invite-ip',
      ttl: config.creationInvite.fenetreMs,
      limit: config.creationInvite.limiteIp,
      skipIf: context => !estUneCreationInvite(context),
      getTracker: getTrackerIp,
      generateKey: cleDuThrottler,
      setHeaders: false
    },
    {
      name: 'creation-invite',
      ttl: config.creationInvite.fenetreMs,
      limit: config.creationInvite.limite,
      skipIf: context => !estUneCreationInvite(context),
      getTracker: () => 'global',
      generateKey: cleDuThrottler,
      setHeaders: false
    }
  ]
}
