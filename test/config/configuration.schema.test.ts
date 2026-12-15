import { configurationSchema } from '../../src/config/configuration.schema'

describe('configurationSchema', () => {
  describe('conseillerTest', () => {
    const schema = configurationSchema.extract('conseillerTest')
    const motDePasseValide = 'a'.repeat(32)

    it('est inactif par défaut', () => {
      // When
      const { error, value } = schema.validate(undefined)

      // Then
      expect(error).toBeUndefined()
      expect(value).toEqual({ actif: false })
    })

    it("accepte l'inactif sans mot de passe", () => {
      // When
      const { error } = schema.validate({ actif: false })

      // Then
      expect(error).toBeUndefined()
    })

    it('refuse un connecteur actif sans mot de passe', () => {
      // When
      const { error } = schema.validate({ actif: true })

      // Then
      expect(error?.message).toContain('motDePasse')
    })

    it('refuse un mot de passe de moins de 32 caractères', () => {
      // When
      const { error } = schema.validate({
        actif: true,
        motDePasse: 'a'.repeat(31)
      })

      // Then
      expect(error?.message).toContain('32')
    })

    it('accepte un connecteur actif avec un mot de passe de 32 caractères', () => {
      // When
      const { error, value } = schema.validate({
        actif: true,
        motDePasse: motDePasseValide
      })

      // Then
      expect(error).toBeUndefined()
      expect(value).toEqual({ actif: true, motDePasse: motDePasseValide })
    })
  })
})
