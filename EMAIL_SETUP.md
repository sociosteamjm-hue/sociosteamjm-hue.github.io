# Ativar o envio por Gmail

O código está preparado para sociosteamjm@gmail.com. Só ficará ativo depois de aplicar as migrações, guardar os Secrets e publicar a função. Não basta carregar o site no GitHub. Nenhum email foi enviado durante o desenvolvimento.

## 1. Base de dados

Use um projeto isolado para testar a BETA. As três versões apontam para o mesmo projeto por defeito. Num projeto vazio, execute `schema.sql` e depois as migrações 005, 006 e 007. Se já tem a versão 004, aplique apenas as migrações em falta. A migração 008 exige que todos os clientes estejam preparados para o segundo fator. Consulte o [README](README.md) antes de a aplicar.

## 2. Secrets (apenas no servidor)

Em Supabase → Edge Functions → Secrets, guardar:

| Nome | Valor |
| --- | --- |
| EMAIL_FROM | sociosteamjm@gmail.com |
| GMAIL_APP_PASSWORD | Palavra-passe de aplicação criada nessa conta Google |

O Secret opcional `CONTACT_EMAIL` define o endereço de contacto dos emails. Não usar a password normal. Não enviar a credencial por mensagem nem guardá-la no GitHub ou em supabase-config.js. O ficheiro .env.example é apenas uma referência sem credenciais. Não são necessários Resend nem EMAIL_PROVIDER.
SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY são disponibilizadas pelo ambiente Supabase; nunca colocar a service role no browser.

## 3. Publicar

Publique as pastas completas das funções, incluindo os módulos de modelos, PDF e logótipo. A função `submit-public-request` recebe o formulário sem sessão, guarda o pedido e pede ao servidor que envie a confirmação da adesão. A função `send-email` requer autenticação para responder ou enviar um recibo. Só o servidor pode pedir a confirmação automática.

Na raiz do repositório, para o projeto de teste isolado, use a CLI do Supabase.

    supabase functions deploy send-email --project-ref ID_DO_PROJETO_DE_TESTE
    supabase functions deploy submit-public-request --project-ref ID_DO_PROJETO_DE_TESTE

Mantenha a verificação JWT de `send-email` e a configuração pública de `submit-public-request` definidas em `supabase/config.toml`. A recuperação de palavra-passe usa o email do Supabase Auth, configurado separadamente.

## 4. Testar

Entrar no site como admin/staff. Usar exclusivamente dados fictícios.
Abrir um recibo de teste guardado, preencher um email controlado pela associação e escolher Enviar por email. Confirmar o endereço antes do envio.
Verificar o resultado no site, os Enviados do Gmail e a caixa de entrada/spam do destinatário. Aceitação pelo Gmail não garante entrega.

Testar também um pedido: Sim/Não para resposta, emissão e envio do recibo.
O email do recibo inclui o PDF em anexo.
O email geral impresso no recibo continua separado do remetente.

## Erros e duplicados

Cada resposta/recibo tem um único registo em email_deliveries, protegido por RLS e acessível apenas ao servidor. Cliques repetidos não reenviam documentos aceites.
Falhas na ligação/autenticação antes da submissão permitem tentar novamente depois de corrigir os Secrets. Se o envio ficou incerto, não existe repetição automática: um administrador deve verificar os Enviados e a receção antes de desbloquear o registo. Não apagar registos nem emitir novos recibos para repetir emails.
O Gmail pode bloquear acessos ou limitar envios. O teste real depende da configuração no Supabase.

## Mudar a conta depois

Alterar EMAIL_FROM e GMAIL_APP_PASSWORD nos Secrets para a nova conta Gmail autorizada. Não é necessário alterar sócios nem recibos. Testar novamente e só depois revogar a credencial antiga. Envios pendentes com o remetente anterior exigem verificação manual; emails já enviados não são modificados.

Referências: [Secrets Supabase](https://supabase.com/docs/guides/functions/secrets), [exemplo SMTP Supabase](https://github.com/supabase/supabase/blob/master/examples/edge-functions/supabase/functions/send-email-smtp/index.ts), [Gmail](https://nodemailer.com/guides/using-gmail).
