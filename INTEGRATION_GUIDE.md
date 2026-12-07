# Firebase Auth, Stripe e equipas

## O que está implementado

- Registo e login por email/palavra-passe passam a usar Firebase Authentication. Google e Microsoft só iniciam sessão depois de trocarem a credencial por uma sessão Firebase; os atalhos de demonstração foram removidos.
- O dashboard só aparece quando `onAuthStateChanged` confirma o utilizador Firebase e o UID coincide com o da sessão de apresentação no browser. Essa sessão local nunca dá permissões ao Worker.
- O perfil fica em `nai_profiles/{uid}`. `firestore.rules` nega acesso aos documentos antigos `nai_accounts` e rejeita campos de plano, owner, premium e palavra-passe.
- O Cloudflare Worker verifica a assinatura, emissor, projeto e validade do ID token Firebase. O owner é identificado exclusivamente pelo UID configurado no Worker.
- O plano e os limites das equipas residem em Cloudflare D1. A criação de equipas, convites e aceitação de convites consulta os limites no servidor; o email do convidado tem de estar verificado e corresponder ao convite.
- O Stripe só ativa o entitlement depois de um webhook assinado, pagamento confirmado, Payment Link, montante, moeda e modo live corretos. O URL de teste que estava no projeto é recusado pelo endpoint de checkout e os eventos `livemode=false` são ignorados.

## Configuração necessária antes de publicar

1. Em Firebase Console → Authentication → Sign-in method, ativa **Email/Password**. Ativa também Google/Microsoft apenas se esses fornecedores estiverem configurados. Define os domínios autorizados para o alojamento.
2. Cria ou migra as contas em Firebase Authentication. As contas antigas guardadas em `nai_accounts` não são contas Firebase Auth; por segurança deixaram de iniciar sessão com o hash guardado no browser/Firestore. Migra-as com um processo administrativo validado ou pede aos utilizadores que criem/recuperem uma conta Firebase. Não reabras as regras antigas para contornar isto.
3. Cria a conta owner `devilwolf.dev@nai.com` em Firebase Auth, verifica o email, e copia o **UID** para `OWNER_UID` em `wrangler.toml`. A verificação de email não torna ninguém owner.
4. Publica as regras com `firebase deploy --only firestore:rules` (depois de configurar o projeto Firebase CLI).
5. Instala Wrangler e autentica: `npm install --global wrangler` e `wrangler login`.
6. Cria a base D1 e aplica a migração: `wrangler d1 create account-services-billing`; copia o ID para `wrangler.toml` e executa `wrangler d1 migrations apply account-services-billing --remote`.
7. Cria no Stripe um **Payment Link live** com preço único de €10,00, moeda EUR. Atualiza `STRIPE_PAYMENT_LINK_URL` e `STRIPE_PAYMENT_LINK_ID` em `wrangler.toml`. A ativação atual representa Premium vitalício por uma compra única; para uma subscrição recorrente é necessário alterar a política de entitlement e tratar eventos de renovação/cancelamento.
8. No Stripe live, cria um webhook para `https://<worker>/api/stripe/webhook` que inclua `checkout.session.completed` e `checkout.session.async_payment_succeeded`. Guarda o signing secret: `wrangler secret put STRIPE_WEBHOOK_SECRET`. Não uses o endpoint de teste para conceder Premium real.
9. Define o preço esperado em cêntimos/moeda em `STRIPE_EXPECTED_AMOUNT_CENTS` e `STRIPE_EXPECTED_CURRENCY`. O checkout só devolve URL quando o link já não é de teste.
10. Configura `ALLOWED_ORIGIN`, `APP_BASE_URL`, `FIREBASE_PROJECT_ID`, `OWNER_UID`, limites de equipas e o ID D1 em `wrangler.toml`; publica com `wrangler deploy`.
11. Copia a origem publicada do Worker (sem `/api/...`) para `ACCOUNT_API_BASE` em `intro/assets/dashboard.js` e `ACCOUNT_SERVICES_API_BASE` em `team.html`. Por exemplo, `https://account-services-mail-admin.<conta>.workers.dev`.

## Domínio de email e equipas

A página `team.html` inicia o checkout autenticado, lista o plano e disponibiliza criação de equipa/convites. Um pagamento por si só não prova que o comprador controla um domínio nem cria caixas de correio. A integração de email do projeto continua a ser administrativa: Zoho pode criar caixas apenas dentro da organização/domínio e quota do plano que tiveres; Cloudflare Email Routing encaminha mensagens e não cria uma caixa com armazenamento nem envio. Antes de vender domínio/email como funcionalidade automática, é necessário validar DNS/ownership e associar o domínio pago a um fornecedor com capacidade e quota contratadas.

## Limites e migração de dados

O Payment Link atual e o respetivo ID são de teste: `createCheckout` bloqueia esse URL e o webhook ignora eventos de teste. Até criares um link live e configurares secrets reais, ninguém consegue ativar Premium pelo checkout. As definições no código não substituem a configuração no Firebase, Stripe, Cloudflare ou Zoho.

O código antigo guardava contas locais e hashes `SHA-256` no Firestore. Esses hashes não são aceites como credenciais pelo Firebase Auth. A implementação não os importa automaticamente, pois isso exigiria acesso administrativo e validar o formato/hash de todas as contas. Não partilhes chaves de serviço no browser nem no repositório. A palavra-passe que foi partilhada nesta conversa deve ser rodada e não reutilizada.
