import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Res
} from '@nestjs/common'
import { Response } from 'express'
import { User } from '../../domain/user'
import { isFailure } from '../../utils/result/result'
import { redirectFailure } from '../../utils/result/result.handler'
import {
  ConseillerTestService,
  CorpsConnexionConseillerTest
} from './conseiller-test.service'

const FORMAT_INTERACTION_ID = /^[A-Za-z0-9_-]{1,64}$/

function formulaire(interactionId: string): string {
  return String.raw`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connexion conseiller test</title>
<style>
body { font-family: sans-serif; max-width: 24rem; margin: 3rem auto; padding: 0 1rem; }
label { display: block; margin-top: 1rem; }
input, select, button { box-sizing: border-box; width: 100%; padding: 0.5rem; margin-top: 0.25rem; font: inherit; }
button { margin-top: 1.5rem; }
</style>
</head>
<body>
<h1>Connexion conseiller test</h1>
<form method="post" action="/conseiller-test/connect/${encodeURIComponent(
    interactionId
  )}">
<label>Identifiant
<input type="text" name="identifiant" required maxlength="30" pattern="[a-z0-9\-]{1,30}" autocomplete="off">
</label>
<label>Structure
<select name="structure">
<option value="MILO">Mission Locale</option>
<option value="FRANCE_TRAVAIL">France Travail</option>
</select>
</label>
<label>Mot de passe
<input type="password" name="motDePasse" required autocomplete="off">
</label>
<button type="submit">Se connecter</button>
</form>
</body>
</html>
`
}

@Controller()
export class ConseillerTestController {
  constructor(private readonly conseillerTestService: ConseillerTestService) {}

  @Get('conseiller-test/connect/:interactionId')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Header(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
  )
  afficherFormulaire(@Param('interactionId') interactionId: string): string {
    this.verifierDisponibilite()
    this.verifierInteractionId(interactionId)
    return formulaire(interactionId)
  }

  @Post('conseiller-test/connect/:interactionId')
  async connect(
    @Res({ passthrough: true }) response: Response,
    @Param('interactionId') interactionId: string,
    @Body() corps: CorpsConnexionConseillerTest
  ): Promise<void> {
    this.verifierDisponibilite()
    this.verifierInteractionId(interactionId)

    const result = await this.conseillerTestService.connect(
      interactionId,
      corps ?? {},
      response
    )

    if (isFailure(result)) {
      const structure =
        corps?.structure === User.Structure.FRANCE_TRAVAIL
          ? User.Structure.FRANCE_TRAVAIL
          : User.Structure.MILO
      return redirectFailure(
        response,
        result,
        User.Type.CONSEILLER,
        structure,
        HttpStatus.SEE_OTHER
      )
    }
  }

  private verifierDisponibilite(): void {
    if (!this.conseillerTestService.estDisponible()) {
      throw new NotFoundException()
    }
  }

  private verifierInteractionId(interactionId: string): void {
    if (!FORMAT_INTERACTION_ID.test(interactionId)) {
      throw new BadRequestException()
    }
  }
}
