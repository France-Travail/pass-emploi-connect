import { ConfigService } from '@nestjs/config'
import {
  estConseillerTestDisponible,
  estUnCompteConseillerTest,
  subConseillerTest
} from '../../src/config/conseiller-test'

describe('conseiller-test', () => {
  describe('subConseillerTest', () => {
    it('préfixe le sub et met la structure en minuscules', () => {
      // When
      const sub = subConseillerTest('MILO', 'marie-1')

      // Then
      expect(sub).toBe('conseiller-test-milo-marie-1')
    })

    it('gère une structure à underscore', () => {
      // When
      const sub = subConseillerTest('FRANCE_TRAVAIL', 'paul')

      // Then
      expect(sub).toBe('conseiller-test-france_travail-paul')
    })
  })

  describe('estUnCompteConseillerTest', () => {
    it.each([
      ['conseiller-test-milo-marie-1', true],
      ['conseiller-test-', true],
      ['un-sub-quelconque', false],
      ['CONSEILLER|MILO|conseiller-test-milo-marie', false],
      ['', false]
    ])('%s → %s', (sub, attendu) => {
      // When - Then
      expect(estUnCompteConseillerTest(sub)).toBe(attendu)
    })
  })

  describe('estConseillerTestDisponible', () => {
    it.each([
      [true, 'staging', true],
      [true, 'prod', false],
      [false, 'staging', false],
      [false, 'prod', false]
    ])('actif=%s et environment=%s → %s', (actif, environment, attendu) => {
      // Given
      const configService = new ConfigService({
        environment,
        conseillerTest: { actif }
      })

      // When - Then
      expect(estConseillerTestDisponible(configService)).toBe(attendu)
    })

    it("n'est pas disponible quand la configuration est absente", () => {
      // Given
      const configService = new ConfigService({ environment: 'staging' })

      // When - Then
      expect(estConseillerTestDisponible(configService)).toBe(false)
    })
  })
})
