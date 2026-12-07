const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

function jsonResponse(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': origin || 'null',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type',
      'vary': 'Origin'
    }
  });
}

function decodeBase64Url(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

async function verifyFirebaseToken(token, projectId) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid token');
  const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
  const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Invalid token algorithm');
  if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Invalid token issuer');
  const now = Math.floor(Date.now() / 1000);
  if (!payload.sub || !payload.exp || payload.exp <= now || !payload.iat || payload.iat > now + 30 || payload.auth_time > now + 30) throw new Error('Expired or invalid token');
  const keyResponse = await fetch(FIREBASE_JWKS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!keyResponse.ok) throw new Error('Unable to verify identity');
  const keySet = await keyResponse.json();
  const jwk = keySet.keys.find((candidate) => candidate.kid === header.kid);
  if (!jwk) throw new Error('Unknown signing key');
  const publicKey = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, decodeBase64Url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new Error('Invalid token signature');
  return payload;
}

function normalizedEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Indica um endereço de email válido.');
  return email;
}

function splitName(value) {
  const chunks = String(value || '').trim().split(/\s+/).filter(Boolean);
  if (!chunks.length || chunks.join(' ').length > 100) throw new Error('Indica o nome da pessoa.');
  return { firstName: chunks[0], lastName: chunks.slice(1).join(' ') || chunks[0], displayName: chunks.join(' ') };
}

async function createZohoMailbox(data, env) {
  const allowedDomain = String(env.ZOHO_ALLOWED_DOMAIN || '').trim().toLowerCase();
  if (!allowedDomain || data.email.split('@')[1] !== allowedDomain) throw new Error('O plano Zoho gratuito está configurado para outro domínio.');
  if (!data.password || data.password.length < 12 || data.password.length > 100) throw new Error('A palavra-passe inicial deve ter entre 12 e 100 caracteres.');

  const accountsBase = (env.ZOHO_ACCOUNTS_BASE || 'https://accounts.zoho.eu').replace(/\/$/, '');
  const tokenUrl = new URL(`${accountsBase}/oauth/v2/token`);
  tokenUrl.searchParams.set('refresh_token', env.ZOHO_REFRESH_TOKEN);
  tokenUrl.searchParams.set('client_id', env.ZOHO_CLIENT_ID);
  tokenUrl.searchParams.set('client_secret', env.ZOHO_CLIENT_SECRET);
  tokenUrl.searchParams.set('grant_type', 'refresh_token');
  const tokenResponse = await fetch(tokenUrl, { method: 'POST' });
  const tokenData = await tokenResponse.json();
  if (!tokenResponse.ok || !tokenData.access_token) throw new Error('Não foi possível autenticar na API Zoho.');

  const { firstName, lastName, displayName } = splitName(data.displayName);
  const apiBase = (env.ZOHO_MAIL_API_BASE || 'https://mail.zoho.eu').replace(/\/$/, '');
  const createResponse = await fetch(`${apiBase}/api/organization/${encodeURIComponent(env.ZOHO_ORG_ID)}/accounts`, {
    method: 'POST',
    headers: {
      'authorization': `Zoho-oauthtoken ${tokenData.access_token}`,
      'content-type': 'application/json',
      'accept': 'application/json'
    },
    body: JSON.stringify({
      primaryEmailAddress: data.email,
      password: data.password,
      firstName,
      lastName,
      displayName,
      role: 'member',
      oneTimePassword: true,
      country: 'pt',
      language: 'pt'
    })
  });
  const result = await createResponse.json();
  if (!createResponse.ok || Number(result?.status?.code) !== 201) {
    if (Number(result?.status?.code) === 409) throw new Error('Já existe uma caixa com esse endereço.');
    console.error('Zoho create user failed:', createResponse.status, result?.status?.code || 'unknown');
    throw new Error('Zoho não conseguiu criar a caixa. Confirma o plano, o domínio e as permissões da API.');
  }
  return { provider: 'zoho', email: data.email, mailbox: true };
}

async function createCloudflareForward(data, env) {
  const [localPart, domain] = data.email.split('@');
  const destination = normalizedEmail(data.forwardTo);
  if (!/^[a-z0-9._+-]{1,64}$/.test(localPart)) throw new Error('A parte do endereço antes de @ contém caracteres inválidos.');
  const allowed = new Set(String(env.CLOUDFLARE_ALLOWED_DOMAINS || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean));
  if (!allowed.has(domain)) throw new Error('Este domínio não está autorizado na configuração Cloudflare.');

  let zones;
  try { zones = JSON.parse(env.CLOUDFLARE_ZONE_MAP || '{}'); } catch { throw new Error('A configuração de domínios Cloudflare não é válida.'); }
  const zoneId = zones[domain];
  if (!zoneId) throw new Error('Não encontrei uma zona Cloudflare configurada para este domínio.');

  const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/email/routing/rules`, {
    method: 'POST',
    headers: {
      'authorization': `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      actions: [{ type: 'forward', value: [destination] }],
      matchers: [{ type: 'literal', field: 'to', value: data.email }],
      enabled: true,
      name: `Account Services forward ${data.email}`,
      source: 'api'
    })
  });
  const result = await response.json();
  if (!response.ok || result.success !== true) {
    console.error('Cloudflare routing rule failed:', response.status, result?.errors?.[0]?.code || 'unknown');
    throw new Error('Cloudflare não criou o encaminhamento. Confirma a zona, o email de destino verificado e as regras de Email Routing.');
  }
  return { provider: 'cloudflare', email: data.email, forwardTo: destination, mailbox: false };
}

const isOwner = (claims, env) => Boolean(env.OWNER_UID && claims.sub === env.OWNER_UID);
const asBool = (value) => value === true || value === 'true';
const tokenHash = async (value) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))))
  .map((byte) => byte.toString(16).padStart(2, '0')).join('');

function requireDatabase(env) {
  if (!env.DB) throw new Error('A base de dados de pagamentos/equipas ainda não está configurada.');
}

async function getEntitlement(uid, env) {
  if (uid === env.OWNER_UID) return { plan: 'premium', status: 'active', source: 'owner', teamLimit: 999, teamSeats: 999 };
  requireDatabase(env);
  const row = await env.DB.prepare('SELECT plan, status, source, expires_at FROM entitlements WHERE user_id = ?1').bind(uid).first();
  const active = row && row.status === 'active' && (!row.expires_at || row.expires_at > Date.now());
  if (active) {
    return {
      plan: row.plan,
      status: 'active',
      source: row.source,
      teamLimit: Number(env.PREMIUM_TEAM_LIMIT || 1),
      teamSeats: Number(env.PREMIUM_TEAM_SEATS || 5)
    };
  }
  const membership = await env.DB.prepare('SELECT 1 AS found FROM team_members WHERE user_id=?1 LIMIT 1').bind(uid).first();
  if (membership) {
    return { plan: 'premium', status: 'active', source: 'team', teamLimit: 0, teamSeats: 0 };
  }
  return {
    plan: 'free',
    status: 'inactive',
    source: null,
    teamLimit: Number(env.FREE_TEAM_LIMIT || 0),
    teamSeats: Number(env.FREE_TEAM_SEATS || 1)
  };
}

async function createCheckout(claims, data, env) {
  requireDatabase(env);
  if (!env.STRIPE_PAYMENT_LINK_URL) throw new Error('O link Stripe não está configurado no Worker.');
  const url = new URL(env.STRIPE_PAYMENT_LINK_URL);
  if (String(env.STRIPE_REQUIRE_LIVE_PAYMENT || 'true') === 'true' && /\/test_/.test(url.pathname)) {
    throw new Error('O checkout Stripe configurado é de teste. Substitui-o por um Payment Link live antes de ativar Premium.');
  }
  url.searchParams.set('client_reference_id', claims.sub);
  const domain = String(data.requestedDomain || '').trim().toLowerCase().replace(/^@/, '');
  if (domain) {
    if (!/^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) throw new Error('Indica um domínio válido.');
    await env.DB.prepare(`INSERT INTO domain_requests (user_id, domain, status, created_at)
      VALUES (?1, ?2, 'pending', ?3) ON CONFLICT(user_id, domain) DO UPDATE SET status='pending', created_at=excluded.created_at`)
      .bind(claims.sub, domain, Date.now()).run();
  }
  return { url: url.toString() };
}

async function stripeWebhook(request, env) {
  requireDatabase(env);
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return jsonResponse({ error: 'Webhook Stripe por configurar.' }, 503, '*');
  const body = await request.text();
  const signature = request.headers.get('Stripe-Signature') || '';
  const signatureParts = signature.split(',').map((part) => part.trim().split('='));
  const timestampPart = signatureParts.find(([key]) => key === 't');
  const signatures = signatureParts.filter(([key]) => key === 'v1').map(([, value]) => value);
  const timestamp = Number(timestampPart?.[1]);
  if (!timestamp || Math.abs(Date.now() / 1000 - timestamp) > 300 || !signatures.length) {
    return jsonResponse({ error: 'Assinatura Stripe inválida.' }, 400, '*');
  }
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const signedPayload = new TextEncoder().encode(`${timestampPart[1]}.${body}`);
  const valid = await Promise.all(signatures.map(async (hex) => {
    if (!/^[a-f0-9]{64}$/i.test(hex)) return false;
    const signatureBytes = Uint8Array.from(hex.match(/.{2}/g), (byte) => parseInt(byte, 16));
    return crypto.subtle.verify('HMAC', key, signatureBytes, signedPayload);
  })).then((checks) => checks.some(Boolean));
  if (!valid) return jsonResponse({ error: 'Assinatura Stripe inválida.' }, 400, '*');

  let event;
  try { event = JSON.parse(body); } catch { return jsonResponse({ error: 'Evento inválido.' }, 400, '*'); }
  if (String(env.STRIPE_REQUIRE_LIVE_PAYMENT || 'true') === 'true' && event.livemode !== true) {
    return jsonResponse({ received: true, ignored: true, reason: 'test_mode' }, 200, '*');
  }
  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') return jsonResponse({ received: true }, 200, '*');
  const session = event.data?.object;
  if (!session || session.payment_link !== env.STRIPE_PAYMENT_LINK_ID || session.payment_status !== 'paid' || !session.client_reference_id ||
      session.currency !== String(env.STRIPE_EXPECTED_CURRENCY || 'eur').toLowerCase() ||
      Number(session.amount_total) !== Number(env.STRIPE_EXPECTED_AMOUNT_CENTS || 1000)) {
    return jsonResponse({ received: true, ignored: true }, 200, '*');
  }
  const processed = await env.DB.prepare('SELECT event_id FROM stripe_events WHERE event_id=?1').bind(event.id).first();
  if (processed) return jsonResponse({ received: true, duplicate: true }, 200, '*');

  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO stripe_events (event_id, created_at) VALUES (?1, ?2)').bind(event.id, now),
    env.DB.prepare(`INSERT INTO entitlements (user_id, plan, status, source, stripe_session_id, created_at, updated_at)
      VALUES (?1, 'premium', 'active', 'stripe', ?2, ?3, ?3)
      ON CONFLICT(user_id) DO UPDATE SET plan='premium', status='active', source='stripe', stripe_session_id=excluded.stripe_session_id, updated_at=excluded.updated_at`)
      .bind(session.client_reference_id, session.id, now),
    env.DB.prepare(`UPDATE domain_requests SET status='paid', stripe_session_id=?2, updated_at=?3
      WHERE user_id=?1 AND status='pending'`).bind(session.client_reference_id, session.id, now)
  ]);
  return jsonResponse({ received: true }, 200, '*');
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function handleTeams(request, path, claims, env, origin) {
  requireDatabase(env);
  const entitlement = await getEntitlement(claims.sub, env);
  const method = request.method;
  if (path === '/api/teams' && method === 'GET') {
    const rows = await env.DB.prepare(`SELECT t.id, t.name, t.owner_uid, t.seat_limit, t.created_at,
      (SELECT COUNT(*) FROM team_members m WHERE m.team_id=t.id) AS member_count
      FROM teams t LEFT JOIN team_members m ON m.team_id=t.id
      WHERE t.owner_uid=?1 OR m.user_id=?1 GROUP BY t.id ORDER BY t.created_at DESC`).bind(claims.sub).all();
    return jsonResponse({ teams: rows.results || [], entitlement }, 200, origin);
  }
  if (path === '/api/teams' && method === 'POST') {
    if (entitlement.plan !== 'premium') return jsonResponse({ error: 'A criação de equipas requer o plano Premium.' }, 403, origin);
    if (entitlement.source === 'team') return jsonResponse({ error: 'A gestão de equipas é feita pela pessoa proprietária do plano.' }, 403, origin);
    const data = await request.json();
    const name = String(data.name || '').trim().slice(0, 80);
    if (name.length < 2) return jsonResponse({ error: 'O nome da equipa deve ter pelo menos 2 caracteres.' }, 400, origin);
    const id = crypto.randomUUID();
    const now = Date.now();
    const creation = await env.DB.batch([
      env.DB.prepare(`INSERT INTO teams (id, owner_uid, name, seat_limit, created_at)
        SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT COUNT(*) FROM teams WHERE owner_uid=?2) < ?6`)
        .bind(id, claims.sub, name, entitlement.teamSeats, now, entitlement.teamLimit),
      env.DB.prepare(`INSERT INTO team_members (team_id, user_id, email, role, joined_at)
        SELECT ?1, ?2, ?3, 'owner', ?4 WHERE EXISTS (SELECT 1 FROM teams WHERE id=?1)`)
        .bind(id, claims.sub, String(claims.email || '').toLowerCase(), now)
    ]);
    if (!creation[0]?.meta?.changes) return jsonResponse({ error: 'Atingiste o limite de equipas do teu plano.' }, 403, origin);
    return jsonResponse({ team: { id, name, owner_uid: claims.sub, seat_limit: entitlement.teamSeats, member_count: 1 } }, 201, origin);
  }
  const inviteMatch = path.match(/^\/api\/teams\/([\w-]+)\/invites$/);
  if (inviteMatch && method === 'POST') {
    if (entitlement.plan !== 'premium') return jsonResponse({ error: 'Convidar membros requer o plano Premium.' }, 403, origin);
    const teamId = inviteMatch[1];
    const team = await env.DB.prepare('SELECT id, owner_uid, seat_limit FROM teams WHERE id=?1').bind(teamId).first();
    if (!team || team.owner_uid !== claims.sub) return jsonResponse({ error: 'Equipa não encontrada ou sem permissões.' }, 404, origin);
    const data = await request.json();
    const email = normalizedEmail(data.email);
    if (!email) return jsonResponse({ error: 'Introduz um endereço de email válido.' }, 400, origin);
    if (email === String(claims.email || '').toLowerCase()) return jsonResponse({ error: 'Já és membro proprietário desta equipa.' }, 400, origin);
    const member = await env.DB.prepare('SELECT 1 AS found FROM team_members WHERE team_id=?1 AND email=?2 LIMIT 1')
      .bind(teamId, email).first();
    if (member) return jsonResponse({ error: 'Este endereço já pertence à equipa.' }, 409, origin);
    const pending = await env.DB.prepare(`SELECT id FROM team_invites
      WHERE team_id=?1 AND email=?2 AND joined_at IS NULL ORDER BY created_at DESC LIMIT 1`)
      .bind(teamId, email).first();
    const token = randomToken();
    const digest = await tokenHash(token);
    const now = Date.now();
    const expires = now + 7 * 24 * 60 * 60 * 1000;
    let regenerated = false;
    if (pending) {
      const rotated = await env.DB.prepare('UPDATE team_invites SET token_hash=?2, expires_at=?3, created_at=?4 WHERE id=?1')
        .bind(pending.id, digest, expires, now).run();
      if (!rotated.meta?.changes) return jsonResponse({ error: 'Não foi possível regenerar o convite. Tenta novamente.' }, 500, origin);
      regenerated = true;
    } else {
      const counts = await env.DB.prepare(`SELECT
        (SELECT COUNT(*) FROM team_members WHERE team_id=?1) AS members,
        (SELECT COUNT(*) FROM team_invites WHERE team_id=?1 AND joined_at IS NULL AND expires_at>?2) AS invites`).bind(teamId, now).first();
      if (Number(counts.members || 0) + Number(counts.invites || 0) >= Number(team.seat_limit)) {
        return jsonResponse({ error: 'A equipa atingiu o limite de lugares do plano.' }, 403, origin);
      }
      const inviteId = crypto.randomUUID();
      const inviteInsert = await env.DB.prepare(`INSERT INTO team_invites (id, team_id, email, token_hash, expires_at, created_at)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE
          (SELECT COUNT(*) FROM team_members WHERE team_id=?2) +
          (SELECT COUNT(*) FROM team_invites WHERE team_id=?2 AND joined_at IS NULL AND expires_at>?6) <
          (SELECT seat_limit FROM teams WHERE id=?2)`)
        .bind(inviteId, teamId, email, digest, expires, now).run();
      if (!inviteInsert.meta?.changes) return jsonResponse({ error: 'A equipa atingiu o limite de lugares do plano.' }, 403, origin);
    }
    const inviteUrl = new URL('team.html', env.APP_BASE_URL || 'https://devilwolfpt.github.io/Account-Services/');
    inviteUrl.searchParams.set('invite', token);
    return jsonResponse({ email, inviteUrl: inviteUrl.toString(), expiresAt: expires, createdAt: now, regenerated }, regenerated ? 200 : 201, origin);
  }
  const joinMatch = path.match(/^\/api\/teams\/join$/);
  if (joinMatch && method === 'POST') {
    const data = await request.json();
    const digest = await tokenHash(String(data.token || ''));
    const email = String(claims.email || '').toLowerCase();
    const invite = await env.DB.prepare(`SELECT id, team_id, email, expires_at, joined_at FROM team_invites WHERE token_hash=?1`).bind(digest).first();
    if (!invite || invite.joined_at || invite.expires_at <= Date.now()) {
      return jsonResponse({ error: 'Este convite expirou ou já foi utilizado. Pede um novo convite.' }, 400, origin);
    }
    if (invite.email !== email) {
      return jsonResponse({ error: 'Este convite pertence a outro endereço. Inicia sessão com o email convidado.' }, 403, origin);
    }
    const team = await env.DB.prepare('SELECT name, seat_limit FROM teams WHERE id=?1').bind(invite.team_id).first();
    if (!team) return jsonResponse({ error: 'A equipa já não existe.' }, 404, origin);
    const existing = await env.DB.prepare('SELECT user_id FROM team_members WHERE team_id=?1 AND (user_id=?2 OR email=?3) LIMIT 1')
      .bind(invite.team_id, claims.sub, email).first();
    if (existing) {
      if (existing.user_id !== claims.sub) {
        return jsonResponse({ error: 'Este endereço já pertence à equipa com outra conta. Inicia sessão com a conta original.' }, 409, origin);
      }
      await env.DB.prepare('UPDATE team_invites SET joined_at=?2, joined_by=?3 WHERE id=?1 AND joined_at IS NULL')
        .bind(invite.id, Date.now(), claims.sub).run();
      return jsonResponse({ joined: true, teamName: team.name, alreadyMember: true }, 200, origin);
    }
    const joinedAt = Date.now();
    const joinResults = await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO team_members (team_id, user_id, email, role, joined_at)
        SELECT ?1, ?2, ?3, 'member', ?4 WHERE
          (SELECT COUNT(*) FROM team_members WHERE team_id=?1) < (SELECT seat_limit FROM teams WHERE id=?1)`)
        .bind(invite.team_id, claims.sub, email, joinedAt),
      env.DB.prepare(`UPDATE team_invites SET joined_at=?2, joined_by=?3 WHERE id=?1 AND joined_at IS NULL
        AND EXISTS (SELECT 1 FROM team_members WHERE team_id=?4 AND user_id=?5)`)
        .bind(invite.id, joinedAt, claims.sub, invite.team_id, claims.sub)
    ]);
    if (!joinResults[0]?.meta?.changes) return jsonResponse({ error: 'A equipa já não tem lugares disponíveis. Pede ao proprietário para libertar um lugar.' }, 403, origin);
    return jsonResponse({ joined: true, teamName: team.name }, 200, origin);
  }
  return jsonResponse({ error: 'Rota de equipa não encontrada.' }, 404, origin);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/stripe/webhook' && request.method === 'POST') {
      try { return await stripeWebhook(request, env); }
      catch (error) {
        console.error('Stripe webhook processing failed:', error?.message || 'unknown error');
        return jsonResponse({ error: 'Não foi possível processar o evento Stripe.' }, 500, '*');
      }
    }
    const origin = request.headers.get('Origin') || '';
    const allowedOrigins = String(env.ALLOWED_ORIGIN || '').split(',').map((item) => item.trim()).filter(Boolean);
    if (!allowedOrigins.includes(origin)) return jsonResponse({ error: 'Origem não autorizada.' }, 403, allowedOrigins[0] || 'null');
    const allowedOrigin = origin;
    if (request.method === 'OPTIONS') return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': allowedOrigin,
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'Authorization, Content-Type',
        'access-control-max-age': '86400',
        'vary': 'Origin'
      }
    });
    try {
      const bearer = request.headers.get('Authorization') || '';
      const idToken = bearer.startsWith('Bearer ') ? bearer.slice(7) : '';
      if (!idToken) return jsonResponse({ error: 'Sessão necessária.' }, 401, allowedOrigin);
      const claims = await verifyFirebaseToken(idToken, env.FIREBASE_PROJECT_ID);
      const isInviteAcceptance = url.pathname === '/api/teams/join' && request.method === 'POST';
      const needsVerifiedEmail = !isInviteAcceptance && (url.pathname === '/api/checkout' || url.pathname === '/api/create' ||
        (url.pathname.startsWith('/api/teams') && request.method === 'POST'));
      if (needsVerifiedEmail && claims.email_verified !== true && !isOwner(claims, env)) {
        return jsonResponse({ error: 'Verifica o teu email antes de usar pagamentos ou equipas.' }, 403, allowedOrigin);
      }

      if (url.pathname === '/api/me' && request.method === 'GET') {
        const entitlement = await getEntitlement(claims.sub, env);
        return jsonResponse({ uid: claims.sub, email: claims.email || null, emailVerified: claims.email_verified === true, entitlement }, 200, allowedOrigin);
      }
      if (url.pathname === '/api/checkout' && request.method === 'POST') {
        const result = await createCheckout(claims, await request.json(), env);
        return jsonResponse(result, 200, allowedOrigin);
      }
      if (url.pathname === '/api/teams' || url.pathname.startsWith('/api/teams/')) {
        return await handleTeams(request, url.pathname, claims, env, allowedOrigin);
      }
      if (url.pathname === '/api/create' && request.method === 'POST') {
        if (!isOwner(claims, env)) return jsonResponse({ error: 'Apenas a conta owner pode criar endereços.' }, 403, allowedOrigin);
        if (claims.email_verified !== true) return jsonResponse({ error: 'Verifica o email da conta owner antes de continuar.' }, 403, allowedOrigin);
        const data = await request.json();
        const input = {
          provider: String(data.provider || ''),
          email: normalizedEmail(data.email),
          displayName: String(data.displayName || '').trim(),
          password: String(data.password || ''),
          forwardTo: data.forwardTo
        };
        if (input.provider === 'zoho') return jsonResponse({ ok: true, result: await createZohoMailbox(input, env) }, 200, allowedOrigin);
        if (input.provider === 'cloudflare') return jsonResponse({ ok: true, result: await createCloudflareForward(input, env) }, 200, allowedOrigin);
        return jsonResponse({ error: 'Escolhe Zoho Mail ou Cloudflare Email Routing.' }, 400, allowedOrigin);
      }
      return jsonResponse({ error: 'Rota não encontrada.' }, 404, allowedOrigin);
    } catch (error) {
      const message = error instanceof SyntaxError ? 'Pedido inválido.' : (error?.message || 'Não foi possível concluir o pedido.');
      const status = message.includes('por configurar') ? 503 : 400;
      return jsonResponse({ error: message }, status, allowedOrigin);
    }
  }
};
