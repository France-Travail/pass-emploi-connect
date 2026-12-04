import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Injectable
} from '@nestjs/common'
import { ThrottlerException } from '@nestjs/throttler'
import { Request, Response } from 'express'
import { OidcService } from '../oidc-provider/oidc.service'
import { pagePortail, STYLES_CARTE } from '../oidc-provider/page-portail'
import { rootLogger, toEcsError } from '../utils/monitoring/logger.module'

// Code RFC 6749 §4.1.2.1 pour une surcharge temporaire. L'app mobile le reconnaît
// tel quel pour afficher son bandeau « Trop de requêtes » : ne pas le changer.
const ERREUR_OAUTH = 'temporarily_unavailable'
// Au plus un log d'échec par minute : ce chemin est appelé à chaque refus.
const INTERVALLE_LOG_ECHEC_MS = 60000

const CHEMIN_AUTORISATION = '/protocol/openid-connect/auth'
const CHEMIN_REPRISE = /\/protocol\/openid-connect\/auth\/([^/]+)$/
const CHEMIN_RETOUR_IDP = /\/broker\/[^/]+\/endpoint$/

interface DemandeDAutorisation {
  clientId?: string
  redirectUri?: string
  state?: string
  responseMode?: string
}

function chaine(valeur: unknown): string | undefined {
  return typeof valeur === 'string' && valeur !== '' ? valeur : undefined
}

// Même format que le web conseiller : secondes sous la minute, minutes au-delà.
export function delaiLisible(retryAfter: unknown): string {
  const secondes = Math.ceil(Number(retryAfter))
  if (!Number.isFinite(secondes) || secondes <= 0) return 'quelques instants'
  if (secondes < 60) return pluriel(secondes, 'seconde')
  return pluriel(Math.ceil(secondes / 60), 'minute')
}

function pluriel(nombre: number, unite: string): string {
  return `${nombre} ${unite}${nombre > 1 ? 's' : ''}`
}

// error_description s'adresse aux développeurs, en ASCII (RFC 6749 §4.1.2.1), pas
// à l'utilisateur. Jamais le mot « minutes » : l'app y voit une horloge de téléphone
// déréglée (isDeviceClockWrong) et affiche ce message-là au lieu de l'erreur.
export function descriptionOAuth(retryAfter: unknown): string {
  const secondes = Number(retryAfter)
  if (!Number.isFinite(secondes) || secondes <= 0) return 'Rate limit exceeded.'
  return `Rate limit exceeded. Retry-After: ${Math.ceil(secondes)}`
}

function pageDeRefus(retryAfter: unknown): string {
  const delai = delaiLisible(retryAfter)
  return pagePortail(
    `
    <div class="container">
      <h1>Portail de connexion</h1>
      <p>Trop de requêtes ont été reçues depuis votre connexion.</p>
      <p>Veuillez <b>réessayer dans ${delai}</b>.</p>
    </div>`,
    STYLES_CARTE
  )
}

/**
 * Réponse aux refus du rate limit, selon qui les reçoit :
 * - l'app mobile en plein parcours de login : retour vers l'app avec une erreur
 *   OAuth, sinon le navigateur ouvert par AppAuth reste bloqué sur la page de refus ;
 * - un navigateur : page HTML en français avec le délai ;
 * - les autres clients (dont /token) : le JSON d'origine, sans champ `error` OAuth.
 *   L'app (5.3.0+) reconnaît le 429 à cette absence : avec un `error`, un refresh
 *   refusé deviendrait une erreur générique, qui finit par déconnecter le jeune.
 */
@Catch(ThrottlerException)
@Injectable()
export class RateLimitFilter implements ExceptionFilter {
  private dernierEchecLogue = 0

  constructor(private readonly oidcService: OidcService) {}

  async catch(
    exception: ThrottlerException,
    host: ArgumentsHost
  ): Promise<void> {
    const req = host.switchToHttp().getRequest<Request>()
    const res = host.switchToHttp().getResponse<Response>()
    const retryAfter = res.getHeader('Retry-After')

    const retourVersLApp = await this.retourVersLApp(
      req,
      descriptionOAuth(retryAfter)
    )
    if (retourVersLApp) {
      res.redirect(HttpStatus.SEE_OTHER, retourVersLApp)
      return
    }

    if (req.accepts(['json', 'html']) === 'html') {
      res
        .status(HttpStatus.TOO_MANY_REQUESTS)
        .type('html')
        .send(pageDeRefus(retryAfter))
      return
    }

    res.status(HttpStatus.TOO_MANY_REQUESTS).json({
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      message: exception.message
    })
  }

  private async retourVersLApp(
    req: Request,
    description: string
  ): Promise<string | undefined> {
    try {
      const demande = await this.demandeDAutorisation(req)
      if (!demande?.clientId || !demande.redirectUri) return undefined
      if (demande.responseMode && demande.responseMode !== 'query') {
        return undefined
      }

      const provider = this.oidcService.getProvider()
      const client = await provider.Client.find(demande.clientId)
      if (client?.applicationType !== 'native') return undefined
      // Seule une redirect_uri enregistrée pour le client est suivie : sinon
      // n'importe qui pourrait faire rediriger connect vers son propre site.
      if (!client.redirectUriAllowed(demande.redirectUri)) return undefined

      const url = new URL(demande.redirectUri)
      url.searchParams.set('error', ERREUR_OAUTH)
      url.searchParams.set('error_description', description)
      if (demande.state) url.searchParams.set('state', demande.state)
      url.searchParams.set('iss', provider.issuer)
      return url.href
    } catch (erreur) {
      this.loguerEchec(erreur)
      return undefined
    }
  }

  private loguerEchec(erreur: unknown): void {
    const maintenant = Date.now()
    if (maintenant - this.dernierEchecLogue < INTERVALLE_LOG_ECHEC_MS) {
      return
    }
    this.dernierEchecLogue = maintenant
    rootLogger.warn(
      {
        context: 'RateLimitFilter',
        event: { action: 'rate_limit_retour_app_failed', outcome: 'failure' },
        error: toEcsError(erreur)
      },
      'rate_limit_retour_app_failed'
    )
  }

  // Les paramètres de la demande du client : lus sur /auth, ou sur l'interaction
  // pour les étapes suivantes (choix de l'IDP, retour de l'IDP, reprise).
  private async demandeDAutorisation(
    req: Request
  ): Promise<DemandeDAutorisation | undefined> {
    if (req.path.endsWith(CHEMIN_AUTORISATION)) {
      return {
        clientId: chaine(req.query.client_id),
        redirectUri: chaine(req.query.redirect_uri),
        state: chaine(req.query.state),
        responseMode: chaine(req.query.response_mode)
      }
    }

    const interactionId = this.interactionId(req)
    if (!interactionId) return undefined
    const interaction = await this.oidcService.findInteraction(interactionId)
    if (!interaction) return undefined
    return {
      clientId: chaine(interaction.params.client_id),
      redirectUri: chaine(interaction.params.redirect_uri),
      state: chaine(interaction.params.state),
      responseMode: chaine(interaction.params.response_mode)
    }
  }

  private interactionId(req: Request): string | undefined {
    const parametre = chaine(req.params?.interactionId)
    if (parametre) return parametre
    const reprise = CHEMIN_REPRISE.exec(req.path)
    if (reprise) return reprise[1]
    // Au retour de l'IDP, le state est l'uid de l'interaction (cf. recoverInteraction).
    if (CHEMIN_RETOUR_IDP.test(req.path)) return chaine(req.query.state)
    return undefined
  }
}
