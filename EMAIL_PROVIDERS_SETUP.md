# Administração de email sem Google Workspace

O painel `admin.html` suporta dois caminhos, ambos autorizados apenas para `devilwolf.dev@nai.com` depois de autenticação Firebase verificada:

- **Zoho Mail:** cria uma caixa de entrada real. O plano gratuito permite até 5 utilizadores e 1 domínio, com 5 GB por utilizador, webmail apenas e disponibilidade em centros de dados selecionados. [Detalhes do plano gratuito](https://www.zoho.com/mail/help/adminconsole/subscription.html)
- **Cloudflare Email Routing:** cria uma regra gratuita para encaminhar emails recebidos para uma caixa já existente e verificada. Não cria inbox, armazenamento nem envio normal a partir do endereço personalizado. [Regras de encaminhamento](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/)

## Publicar o Worker

1. Instalar Wrangler: `npm install --global wrangler` e autenticar: `wrangler login`.
2. Em Firebase Authentication, ativar Email/Palavra-passe e criar/verificar a conta administradora `devilwolf.dev@nai.com`. Define uma palavra-passe nova; não uses a palavra-passe que foi partilhada anteriormente.
3. Atualizar `ALLOWED_ORIGIN` em `wrangler.toml` para a origem HTTPS onde está alojado o painel. O valor não inclui caminho.
4. Guardar os segredos Zoho no Worker: `wrangler secret put ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REFRESH_TOKEN` e `ZOHO_ORG_ID`. Criar um OAuth client Zoho com o âmbito `ZohoMail.organization.accounts.CREATE`; usar a região EU para a organização europeia.
5. Configurar `ZOHO_ALLOWED_DOMAIN` com o domínio verificado e associado à organização Zoho. O plano gratuito suporta só um domínio e no máximo cinco utilizadores.
6. Para Cloudflare, configurar o domínio em Email Routing, verificar o endereço de destino e preparar os registos DNS pedidos pelo painel Cloudflare. Criar um API Token com **Zone:Read** e **Email Routing Rules:Write**, limitado às zonas necessárias. Guardá-lo com `wrangler secret put CLOUDFLARE_API_TOKEN`.
7. Em `wrangler.toml`, configurar `CLOUDFLARE_ALLOWED_DOMAINS` e `CLOUDFLARE_ZONE_MAP` com as zonas já configuradas na tua conta. A API não permite criar regras numa zona que a conta não controla.
8. Publicar: `wrangler deploy`. Copiar o endereço `workers.dev` publicado para `WORKER_URL` em `admin.html` (incluindo `/api/create`).

O Worker valida diretamente o ID token do Firebase, exige email verificado e compara o UID com `OWNER_UID` no servidor. As credenciais Zoho e Cloudflare ficam como secrets do Worker; não são expostas no browser. Define esse UID apenas depois de criares a conta owner em Firebase Authentication.

## Limites importantes

Zoho Free não é ilimitado: o plano atual tem limite de um domínio e cinco caixas, e não está disponível em todos os centros de dados. Cloudflare Email Routing é encaminhamento, não alojamento de caixas. Cada domínio Cloudflare tem de estar numa zona que controles, com Email Routing ativo e um destino previamente verificado.

O botão Stripe existente continua a apontar para um link de teste e não cria uma caixa nem encaminhamento automaticamente. A administração do painel não cobra o checkout Stripe.
