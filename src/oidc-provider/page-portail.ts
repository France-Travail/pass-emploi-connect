// Mise en page commune aux pages HTML que connect sert lui-même : erreur OIDC,
// déconnexion et refus du rate limit.

export const STYLES_CARTE = `
      .container {
        background-color: #f9ffff;
        width: 60vw;
        text-align: center;
        padding: 5px;
        margin: 0 auto;
        border-radius: 10px;
        box-shadow: 0 0 10px rgb(59, 105, 209, 0.3);
      }

      h1 {
        font-weight: 1000;
        color: rgb(59, 105, 209);
        text-align: center;
        font-size: 2.4em;
        padding: 50px;
      }

      p {
        font-size: 1.3em;
      }

      .footer-text {
        margin-top: 50px;
        color: rgb(126, 126, 130);
      }

      a {
        color: inherit;
      }`

export function pagePortail(corps: string, styles: string): string {
  return `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta http-equiv="X-UA-Compatible" content="IE=edge">
    <meta charset="utf-8">
    <title>Portail de connexion</title>
    <style>
      @import url(https://fonts.googleapis.com/css?family=Roboto:400,100);

      body {
        background-color: #f7f7ff;
        font-family: Roboto, sans-serif;
        margin-top: 100px;
        margin-bottom: 25px
      }
${styles}
    </style>
  </head>

  <body>
${corps}
  </body>
</html>`
}
