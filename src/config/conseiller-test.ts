import { ConfigService } from '@nestjs/config'

export const KC_IDP_HINT_CONSEILLER_TEST = 'conseiller-test'

const PREFIXE_SUB_CONSEILLER_TEST = 'conseiller-test-'

// Contrat avec pass-emploi-api : error_description du token-exchange refusé
export const ERREUR_COMPTE_SANS_IDP_PARTENAIRE = 'compte_sans_idp_partenaire'

export function subConseillerTest(
  structure: string,
  identifiant: string
): string {
  return `${PREFIXE_SUB_CONSEILLER_TEST}${structure.toLowerCase()}-${identifiant}`
}

export function estUnCompteConseillerTest(sub: string): boolean {
  return sub.startsWith(PREFIXE_SUB_CONSEILLER_TEST)
}

export function estConseillerTestDisponible(
  configService: ConfigService
): boolean {
  return (
    configService.get<boolean>('conseillerTest.actif') === true &&
    configService.get<string>('environment') === 'staging'
  )
}
