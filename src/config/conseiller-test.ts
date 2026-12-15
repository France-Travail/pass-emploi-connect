import { ConfigService } from '@nestjs/config'

export const KC_IDP_HINT_CONSEILLER_TEST = 'conseiller-test'

export function estConseillerTestDisponible(
  configService: ConfigService
): boolean {
  return (
    configService.get<boolean>('conseillerTest.actif') === true &&
    configService.get<string>('environment') === 'staging'
  )
}
