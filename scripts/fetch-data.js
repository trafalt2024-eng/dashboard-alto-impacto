// scripts/fetch-data.js — busca todos os dados da Meta API e salva em public/
import 'dotenv/config'
import https from 'https'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.join(__dirname, '..', 'public')

const TOKEN = process.env.META_ACCESS_TOKEN
const BASE   = 'https://graph.facebook.com/v21.0'

// ── helpers ──────────────────────────────────────────────────────────────────
function get(url, ctx = '') {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      let data = ''
      res.on('data', c => data += c)
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data)
          if (parsed.error) {
            console.error(`[Meta API] ${ctx} → ${parsed.error.message} (code ${parsed.error.code}/${parsed.error.error_subcode||'-'})`)
          }
          resolve(parsed)
        }
        catch (e) { reject(e) }
      })
    }).on('error', reject)
  })
}

// Períodos buscados em todas as queries de insights — adicionar aqui propaga.
const PERIODS = ['last_7d','last_14d','last_30d','last_90d']

function getMsgs(actions) {
  return parseInt((actions||[]).find(a => a.action_type === 'onsite_conversion.messaging_conversation_started_7d')?.value || 0)
}
function getLeads(actions) {
  const lead    = Math.max(
    parseInt((actions||[]).find(a=>a.action_type==='lead')?.value||0),
    parseInt((actions||[]).find(a=>a.action_type==='onsite_conversion.lead')?.value||0)
  )
  const webLead = parseInt((actions||[]).find(a=>a.action_type==='onsite_web_lead')?.value||0)
  return lead + webLead
}
function countLeads(actions) { return getMsgs(actions) + getLeads(actions) }

function log(msg) { process.stdout.write(msg + '\n') }

// ── main ──────────────────────────────────────────────────────────────────────
export async function fetchAll(onProgress) {
  const emit = onProgress || (() => {})
  if (!TOKEN) throw new Error('META_ACCESS_TOKEN não definido. Configure o arquivo .env')

  // 0. Fetch all ad accounts — personal + all Business Managers
  emit('Buscando contas de anúncios vinculadas…')
  const ACCOUNTS = {}

  // Follows paging.next until all pages are consumed
  async function fetchAllPages(url, ctx) {
    const all = []
    let next = url
    while (next) {
      const d = await get(next, ctx)
      ;(d.data || []).forEach(x => all.push(x))
      next = d.paging?.next || null
    }
    return all
  }

  function addAccount(a, bmName) {
    const id = a.id.startsWith('act_') ? a.id : `act_${a.id}`
    if (!ACCOUNTS[id]) {
      ACCOUNTS[id] = {
        name: a.name,
        currency: a.currency || 'BRL',
        status: a.account_status,
        bm: bmName || 'Pessoal',
        isPrepay:    a.is_prepay_account ?? null,
        balance:     a.balance      != null ? Math.round(parseFloat(a.balance))      / 100 : null,
        amountSpent: a.amount_spent != null ? Math.round(parseFloat(a.amount_spent)) / 100 : null,
        spendCap:    a.spend_cap    != null ? Math.round(parseFloat(a.spend_cap))    / 100 : null,
      }
    }
  }

  const ACC_FIELDS = 'id,name,currency,account_status,balance,amount_spent,spend_cap,is_prepay_account'
  // account_statuses: 1=ativa 2=desabilitada 3=débito pendente 7=revisão de risco 8=liquidação pendente 9=período de carência
  const ALL_STATUSES = `&account_statuses=[1,2,3,7,8,9]`

  // Personal ad accounts (with pagination, all statuses)
  const personalAccs = await fetchAllPages(`${BASE}/me/adaccounts?fields=${ACC_FIELDS}${ALL_STATUSES}&limit=500&access_token=${TOKEN}`, 'me/adaccounts')
  for (const a of personalAccs) addAccount(a, 'Pessoal')
  emit(`  ✓ Conta pessoal: ${personalAccs.length} conta(s)`)

  // Business Managers — get ALL pages (removes the old 100-BM cap)
  const allBms = await fetchAllPages(`${BASE}/me/businesses?fields=id,name&limit=500&access_token=${TOKEN}`, 'me/businesses')
  emit(`  ✓ ${allBms.length} Business Manager(s) encontrada(s)`)

  for (const bm of allBms) {
    let bmTotal = 0
    for (const rel of ['owned_ad_accounts', 'client_ad_accounts']) {
      try {
        // ALL_STATUSES garante que contas desabilitadas/com problema de pagamento sejam incluídas
        const accs = await fetchAllPages(`${BASE}/${bm.id}/${rel}?fields=${ACC_FIELDS}${ALL_STATUSES}&limit=500&access_token=${TOKEN}`, `${bm.name}/${rel}`)
        for (const a of accs) addAccount(a, bm.name)
        bmTotal += accs.length
        if (accs.length > 0) emit(`    · ${bm.name} / ${rel === 'owned_ad_accounts' ? 'próprias' : 'clientes'}: ${accs.length} conta(s)`)
      } catch (e) {
        emit(`    ⚠ ${bm.name} / ${rel}: ${e.message}`)
      }
    }
    if (bmTotal === 0) emit(`    · ${bm.name}: sem contas acessíveis`)
  }

  const activeCount = Object.values(ACCOUNTS).filter(a => a.status === 1).length
  emit(`  ✅ Total: ${Object.keys(ACCOUNTS).length} contas (${activeCount} ativas) em ${allBms.length + 1} portfólio(s)`)
  fs.writeFileSync(
    path.join(PUBLIC_DIR, 'accounts.json'),
    JSON.stringify(Object.entries(ACCOUNTS).map(([id, info]) => ({ id, ...info })))
  )

  const accs = Object.keys(ACCOUNTS)

  // 1. Campaign status map
  emit('Buscando status das campanhas…')
  const statusMap = {}
  for (const acc of accs) {
    const url = `${BASE}/${acc}/campaigns?fields=id,name,status,objective,daily_budget,lifetime_budget,start_time,stop_time&limit=500&access_token=${TOKEN}`
    const data = await get(url)
    for (const c of (data.data || [])) {
      statusMap[c.id] = { status: c.status, objective: c.objective, daily_budget: c.daily_budget||null, lifetime_budget: c.lifetime_budget||null }
    }
  }

  const INSIGHT_FIELDS = 'campaign_id,campaign_name,impressions,clicks,spend,reach,frequency,ctr,cpc,cpm,cpp,actions,cost_per_action_type,unique_clicks,unique_ctr'
  const ATT = `&action_attribution_windows=['7d_click','1d_view']`

  // 2. All-time insights
  emit('Buscando métricas históricas (máximo)…')
  const allCampaigns = []
  for (const acc of accs) {
    const url = `${BASE}/${acc}/insights?fields=${INSIGHT_FIELDS}&date_preset=maximum&level=campaign&limit=200${ATT}&access_token=${TOKEN}`
    const data = await get(url)
    for (const c of (data.data || [])) {
      const info = statusMap[c.campaign_id]
      c.account_id   = acc
      c.account_name = ACCOUNTS[acc].name
      c.currency     = ACCOUNTS[acc].currency
      c.status       = info?.status || 'UNKNOWN'
      c.objective    = info?.objective || null
      c.daily_budget = info?.daily_budget || null
      allCampaigns.push(c)
    }
    emit(`  ✓ ${ACCOUNTS[acc].name} — ${data.data?.length||0} campanhas`)
  }
  fs.writeFileSync(path.join(PUBLIC_DIR, 'all_campaigns.json'), JSON.stringify(allCampaigns))

  // 3. Period insights (7d, 14d, 30d)
  emit('Buscando métricas por período…')
  const byPeriod = {}
  for (const period of PERIODS) {
    byPeriod[period] = []
    for (const acc of accs) {
      const url = `${BASE}/${acc}/insights?fields=${INSIGHT_FIELDS}&date_preset=${period}&level=campaign&limit=200${ATT}&access_token=${TOKEN}`
      const data = await get(url, `${ACCOUNTS[acc].name}/${period}/campaigns`)
      for (const c of (data.data || [])) {
        const info = statusMap[c.campaign_id]
        c.account_id   = acc
        c.account_name = ACCOUNTS[acc].name
        c.currency     = ACCOUNTS[acc].currency
        c.status       = info?.status || 'UNKNOWN'
        c.objective    = info?.objective || null
        byPeriod[period].push(c)
      }
    }
    emit(`  ✓ ${period} — ${byPeriod[period].length} registros`)
  }
  fs.writeFileSync(path.join(PUBLIC_DIR, 'campaigns_by_period.json'), JSON.stringify(byPeriod))

  // 4. Daily account-level (7d, 14d, 30d) — uma linha por (data, conta) p/ permitir filtro por cliente
  emit('Buscando dados diários por conta…')
  const dailyData = {}
  for (const period of PERIODS) {
    const rows = []
    for (const acc of accs) {
      const url = `${BASE}/${acc}/insights?fields=actions,spend,impressions&date_preset=${period}&time_increment=1&level=account&limit=100${ATT}&access_token=${TOKEN}`
      const data = await get(url)
      for (const row of (data.data || [])) {
        rows.push({
          date:         row.date_start,
          account_name: ACCOUNTS[acc].name,
          msgs:         getMsgs(row.actions),
          spend:        parseFloat(row.spend||0),
          impressions:  parseInt(row.impressions||0),
        })
      }
    }
    dailyData[period] = rows.sort((a,b) => a.date.localeCompare(b.date))
  }
  fs.writeFileSync(path.join(PUBLIC_DIR, 'daily_data.json'), JSON.stringify(dailyData))

  // 5. Daily campaign-level (last 30d)
  emit('Buscando dados diários por campanha (30 dias)…')
  const CAMP_FIELDS = 'campaign_id,campaign_name,actions,spend,impressions,clicks,ctr,cpc'
  const byCampDate = {}
  for (const acc of accs) {
    const url = `${BASE}/${acc}/insights?fields=${CAMP_FIELDS}&date_preset=last_30d&time_increment=1&level=campaign&limit=500${ATT}&access_token=${TOKEN}`
    const data = await get(url)
    for (const row of (data.data || [])) {
      const date = row.date_start
      if (!byCampDate[date]) byCampDate[date] = []
      byCampDate[date].push({
        campaign_id:   row.campaign_id,
        campaign_name: row.campaign_name,
        account_name:  ACCOUNTS[acc].name,
        currency:      ACCOUNTS[acc].currency,
        msgs:          getMsgs(row.actions),
        leads:         countLeads(row.actions),
        spend:         parseFloat(row.spend||0),
        impressions:   parseInt(row.impressions||0),
        clicks:        parseInt(row.clicks||0),
        ctr:           parseFloat(row.ctr||0),
        cpc:           parseFloat(row.cpc||0),
      })
    }
    emit(`  ✓ ${ACCOUNTS[acc].name}`)
  }
  for (const d of Object.keys(byCampDate)) {
    byCampDate[d].sort((a,b) => b.msgs - a.msgs)
  }
  fs.writeFileSync(path.join(PUBLIC_DIR, 'daily_campaigns.json'), JSON.stringify(byCampDate))

  // 6. Ad-level (creative) insights por período — usado no relatório do cliente
  emit('Buscando criativos (anúncios) por período…')
  const AD_FIELDS = 'ad_id,ad_name,campaign_id,campaign_name,impressions,clicks,spend,ctr,cpc,actions'
  const adsByPeriod = {}
  for (const period of PERIODS) {
    adsByPeriod[period] = []
    for (const acc of accs) {
      const url = `${BASE}/${acc}/insights?fields=${AD_FIELDS}&date_preset=${period}&level=ad&limit=500${ATT}&access_token=${TOKEN}`
      const data = await get(url)
      for (const a of (data.data || [])) {
        adsByPeriod[period].push({
          ad_id:         a.ad_id,
          ad_name:       a.ad_name,
          campaign_id:   a.campaign_id,
          campaign_name: a.campaign_name,
          account_name:  ACCOUNTS[acc].name,
          impressions:   parseInt(a.impressions||0),
          clicks:        parseInt(a.clicks||0),
          spend:         parseFloat(a.spend||0),
          ctr:           parseFloat(a.ctr||0),
          cpc:           parseFloat(a.cpc||0),
          msgs:          getMsgs(a.actions),
          leads:         countLeads(a.actions),
        })
      }
    }
    emit(`  ✓ ${period} — ${adsByPeriod[period].length} criativos`)
  }
  fs.writeFileSync(path.join(PUBLIC_DIR, 'ads_by_period.json'), JSON.stringify(adsByPeriod))

  const updatedAt = new Date().toISOString()
  fs.writeFileSync(path.join(PUBLIC_DIR, 'last_update.json'), JSON.stringify({ updatedAt }))

  emit(`✅ Concluído! ${allCampaigns.length} campanhas atualizadas.`)
  return { updatedAt, totalCampaigns: allCampaigns.length }
}

// Run directly
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fetchAll(log).catch(e => { console.error(e); process.exit(1) })
}
