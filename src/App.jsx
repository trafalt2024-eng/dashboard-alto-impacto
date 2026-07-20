import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, ScatterChart, Scatter, PieChart, Pie, Cell
} from 'recharts'
import html2canvas from 'html2canvas'
import jsPDF from 'jspdf'

// ─── config ───────────────────────────────────────────────────────────────────
const META_TOKEN      = import.meta.env.VITE_META_ACCESS_TOKEN || ''
const ANTHROPIC_KEY   = import.meta.env.VITE_ANTHROPIC_KEY || ''

// ─── helpers ──────────────────────────────────────────────────────────────────
const fmt = (n, d = 2) => Number(parseFloat(n || 0).toFixed(d)).toLocaleString('pt-BR')
const fmtR$ = (n, cur = 'BRL') =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: cur }).format(parseFloat(n || 0))
const fmtPct = n => `${fmt(n, 2)}%`

function getAction(c, type) {
  return parseInt((c.actions || []).find(a => a.action_type === type)?.value || 0)
}
function getCPA(c, type) {
  const v = (c.cost_per_action_type || []).find(a => a.action_type === type)?.value
  return v ? parseFloat(v) : null
}

// Conta apenas conversas por mensagem — métrica "Resultados" do Gerenciador Meta
function countLeads(c) {
  return getAction(c, 'onsite_conversion.messaging_conversation_started_7d')
}

// ─── recommendations ──────────────────────────────────────────────────────────
function generateRecs(c) {
  const recs = []
  const ctr  = parseFloat(c.ctr  || 0)
  const cpc  = parseFloat(c.cpc  || 0)
  const cpm  = parseFloat(c.cpm  || 0)
  const freq = parseFloat(c.frequency || 0)
  const spend = parseFloat(c.spend || 0)
  const imps  = parseInt(c.impressions || 0)
  const leads = countLeads(c)
  const cpl   = leads > 0 ? spend / leads : null

  if (freq > 4)
    recs.push({ type: 'warning', text: `Frequência muito alta (${fmt(freq,1)}x): público saturado. Expanda audiência ou renove os criativos.` })
  else if (freq > 2.5)
    recs.push({ type: 'info', text: `Frequência moderada (${fmt(freq,1)}x): monitore desgaste do criativo. Considere A/B test.` })

  if (ctr < 0.5 && imps > 1000)
    recs.push({ type: 'danger', text: `CTR crítico (${fmtPct(ctr)}): criativos pouco atrativos. Revise copy, imagens e CTA.` })
  else if (ctr < 1.0 && imps > 1000)
    recs.push({ type: 'warning', text: `CTR abaixo da média (${fmtPct(ctr)}): teste novos formatos (reels, carrossel).` })
  else if (ctr > 3.0)
    recs.push({ type: 'success', text: `CTR excelente (${fmtPct(ctr)}): criativo muito eficaz. Escale o orçamento.` })

  if (cpm > 80)
    recs.push({ type: 'warning', text: `CPM alto (${fmtR$(cpm)}): audiência concorrida. Teste públicos lookalike ou mais amplos.` })

  if (cpc > 5 && parseInt(c.clicks||0) > 50)
    recs.push({ type: 'warning', text: `CPC elevado (${fmtR$(cpc)}): otimize o criativo ou refine a segmentação.` })
  else if (cpc > 0 && cpc < 1.5 && parseInt(c.clicks||0) > 50)
    recs.push({ type: 'success', text: `CPC eficiente (${fmtR$(cpc)}): boa relação custo/clique. Mantenha e escale.` })

  if (leads > 0 && cpl) {
    if (cpl > 100)
      recs.push({ type: 'warning', text: `CPL alto (${fmtR$(cpl)}): revise funil de atendimento e segmentação.` })
    else if (cpl < 15)
      recs.push({ type: 'success', text: `CPL excelente (${fmtR$(cpl)}): campanha muito eficiente. Aumente o orçamento.` })
  }

  if (recs.length === 0 && spend > 0)
    recs.push({ type: 'info', text: 'Sem alertas críticos. Continue monitorando as métricas semanalmente.' })

  return recs
}

// ─── colours & theme ──────────────────────────────────────────────────────────
const COLORS = ['#9333ea','#a855f7','#ec4899','#f59e0b','#10b981','#3b82f6','#ef4444','#14b8a6']
const BADGE  = {
  success: { bg:'#052e16', color:'#4ade80', border:'#166534' },
  warning: { bg:'#422006', color:'#fbbf24', border:'#854d0e' },
  danger:  { bg:'#450a0a', color:'#f87171', border:'#991b1b' },
  info:    { bg:'#0c1a2e', color:'#60a5fa', border:'#1e40af' },
}
const TYPE_LABELS = { success:'Escalar', warning:'Atenção', danger:'Urgente', info:'Info' }

// ─── small components ─────────────────────────────────────────────────────────
function Badge({ type, children }) {
  const s = BADGE[type] || BADGE.info
  return (
    <span style={{ background:s.bg, color:s.color, border:`1px solid ${s.border}`,
      borderRadius:6, padding:'2px 8px', fontSize:11, fontWeight:600 }}>
      {children}
    </span>
  )
}

function Kpi({ label, value, sub, color='#9333ea', large }) {
  return (
    <div style={{ background:'#1e2130', borderRadius:12, padding:'18px 22px',
      borderLeft:`4px solid ${color}`, display:'flex', flexDirection:'column', gap:3 }}>
      <span style={{ fontSize:11, color:'#94a3b8', textTransform:'uppercase', letterSpacing:1 }}>{label}</span>
      <span style={{ fontSize: large ? 32 : 26, fontWeight:700, color:'#f1f5f9' }}>{value}</span>
      {sub && <span style={{ fontSize:11, color:'#64748b' }}>{sub}</span>}
    </div>
  )
}

const TOOLTIP_STYLE = { background:'#1e2130', border:'1px solid #334155', color:'#e2e8f0', fontSize:12, borderRadius:8 }

// ─── aggregate helper ─────────────────────────────────────────────────────────
function aggregate(list) {
  const spend  = list.reduce((s,c) => s + parseFloat(c.spend||0), 0)
  const imps   = list.reduce((s,c) => s + parseInt(c.impressions||0), 0)
  const clicks = list.reduce((s,c) => s + parseInt(c.clicks||0), 0)
  const reach  = list.reduce((s,c) => s + parseInt(c.reach||0), 0)
  const leads  = list.reduce((s,c) => s + countLeads(c), 0)
  return {
    spend, imps, clicks, reach, leads,
    ctr:  imps  > 0 ? clicks/imps*100 : 0,
    cpc:  clicks> 0 ? spend/clicks    : 0,
    cpm:  imps  > 0 ? spend/imps*1000 : 0,
    cpl:  leads > 0 ? spend/leads     : null,
    count: list.length,
  }
}

// ─── Markdown renderer for AI analysis ───────────────────────────────────────
function AnalysisRenderer({ text }) {
  if (!text) return null
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:2 }}>
      {text.split('\n').map((line, i) => {
        if (line.startsWith('## ')) {
          return (
            <div key={i} style={{ marginTop:i>0?22:0, marginBottom:8, paddingBottom:6, borderBottom:'1px solid #334155' }}>
              <span style={{ fontSize:14, fontWeight:700, color:'#d8b4fe' }}>{line.slice(3)}</span>
            </div>
          )
        }
        if (line.startsWith('### ')) {
          return <div key={i} style={{ fontSize:13, fontWeight:600, color:'#cbd5e1', marginTop:10, marginBottom:4 }}>{line.slice(4)}</div>
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          const parts = line.slice(2).split(/\*\*(.*?)\*\*/g)
          return (
            <div key={i} style={{ display:'flex', gap:8, marginBottom:3, paddingLeft:8 }}>
              <span style={{ color:'#9333ea', flexShrink:0, marginTop:2 }}>▸</span>
              <span style={{ fontSize:13, color:'#cbd5e1', lineHeight:1.6 }}>
                {parts.map((p,j) => j%2===1 ? <strong key={j} style={{ color:'#f1f5f9' }}>{p}</strong> : p)}
              </span>
            </div>
          )
        }
        if (/^\d+\./.test(line)) {
          const num = line.match(/^\d+/)[0]
          const parts = line.replace(/^\d+\.\s*/, '').split(/\*\*(.*?)\*\*/g)
          return (
            <div key={i} style={{ display:'flex', gap:8, marginBottom:4, paddingLeft:8 }}>
              <span style={{ color:'#9333ea', fontWeight:700, flexShrink:0, fontSize:13 }}>{num}.</span>
              <span style={{ fontSize:13, color:'#cbd5e1', lineHeight:1.6 }}>
                {parts.map((p,j) => j%2===1 ? <strong key={j} style={{ color:'#f1f5f9' }}>{p}</strong> : p)}
              </span>
            </div>
          )
        }
        if (line.trim() === '') return <div key={i} style={{ height:8 }} />
        const parts = line.split(/\*\*(.*?)\*\*/g)
        return (
          <p key={i} style={{ fontSize:13, color:'#94a3b8', lineHeight:1.6, margin:0 }}>
            {parts.map((p,j) => j%2===1 ? <strong key={j} style={{ color:'#e2e8f0' }}>{p}</strong> : p)}
          </p>
        )
      })}
    </div>
  )
}

// ─── REPORT GENERATOR ─────────────────────────────────────────────────────────
function ClientReport({ data, period, accountFilter, dailyData, adsByPeriod, periodLabel: labelProp }) {
  const list = useMemo(() => {
    let l = (data[period] || []).filter(c => parseFloat(c.spend||0) > 0)
    if (accountFilter !== 'all') l = l.filter(c => c.account_name === accountFilter)
    return l
  }, [data, period, accountFilter])

  const t = aggregate(list)

  // Criativos (ad-level) — filtrados por conta e com impressões mínimas
  const adsFiltered = useMemo(() => {
    const all = (adsByPeriod?.[period] || []).filter(a => a.impressions > 0)
    return accountFilter === 'all' ? all : all.filter(a => a.account_name === accountFilter)
  }, [adsByPeriod, period, accountFilter])

  const shortName = (s) => {
    if (!s) return '—'
    return s.length > 28 ? s.slice(0, 26) + '…' : s
  }

  const topByLeads = useMemo(() =>
    [...adsFiltered]
      .filter(a => a.leads > 0)
      .sort((a, b) => b.leads - a.leads)
      .slice(0, 5)
      .map(a => ({ name: shortName(a.ad_name), Conversas: a.leads, _full: a.ad_name })),
  [adsFiltered])

  const topByCTR = useMemo(() =>
    [...adsFiltered]
      .filter(a => a.impressions > 500)
      .sort((a, b) => b.ctr - a.ctr)
      .slice(0, 5)
      .map(a => ({ name: shortName(a.ad_name), CTR: parseFloat(a.ctr.toFixed(2)), _full: a.ad_name })),
  [adsFiltered])

  const creatives = useMemo(() =>
    [...adsFiltered].sort((a, b) => b.ctr - a.ctr).slice(0, 6),
  [adsFiltered])

  // Daily chart data for the selected period — filtra por conta e reagrega por dia.
  // Compatível com formato antigo (sem account_name) e novo.
  const chartDays = useMemo(() => {
    const rows = dailyData[period] || []
    const filtered = accountFilter === 'all'
      ? rows
      : rows.filter(d => d.account_name === accountFilter)
    const byDate = {}
    for (const d of filtered) {
      if (!byDate[d.date]) byDate[d.date] = { date: d.date, msgs: 0 }
      byDate[d.date].msgs += d.msgs || 0
    }
    return Object.values(byDate)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(d => ({
        dia: new Date(d.date + 'T12:00:00').toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit' }),
        Mensagens: d.msgs,
        _raw: d,
      }))
  }, [dailyData, period, accountFilter])

  const maxMsgs   = Math.max(...chartDays.map(d => d.Mensagens), 1)
  const bestDay   = chartDays.reduce((best, d) => d.Mensagens > (best?.Mensagens||0) ? d : best, null)
  const totalMsgs = chartDays.reduce((s, d) => s + d.Mensagens, 0)

  // positives
  const positives = []
  if (t.cpl && t.cpl < 20) positives.push(`Custo por resultado muito competitivo: ${fmtR$(t.cpl)}`)
  if (t.ctr > 1.5) positives.push(`Taxa de cliques acima da média do mercado: ${fmtPct(t.ctr)}`)
  if (t.leads > 0) positives.push(`${t.leads.toLocaleString('pt-BR')} conversas geradas por anúncio no período`)
  if (bestDay && bestDay.Mensagens > 0) positives.push(`Melhor dia de mensagens: ${bestDay.dia} com ${bestDay.Mensagens} conversas`)
  if (t.cpc < 1.0 && t.clicks > 100) positives.push(`Custo por clique eficiente: ${fmtR$(t.cpc)}`)
  if (t.reach > 10000) positives.push(`Alcance de ${t.reach.toLocaleString('pt-BR')} pessoas únicas`)
  if (positives.length === 0 && t.spend > 0) positives.push('Campanha em andamento com dados em acúmulo.')

  const periodLabel = labelProp ?? ({ last_7d:'7 dias', last_14d:'14 dias', last_30d:'30 dias', last_90d:'90 dias' }[period] ?? period)

  // Custom bar label
  const CustomBarLabel = ({ x, y, width, value }) => {
    if (!value) return null
    return (
      <text x={x + width / 2} y={y - 6} fill="#94a3b8" textAnchor="middle" fontSize={11} fontWeight={600}>
        {value}
      </text>
    )
  }

  // Custom tooltip
  const CustomTooltip = ({ active, payload, label }) => {
    if (!active || !payload?.length) return null
    const val = payload[0].value
    return (
      <div style={{ background:'#1e2130', border:'1px solid #334155', borderRadius:10,
        padding:'10px 14px', fontSize:12 }}>
        <p style={{ color:'#94a3b8', marginBottom:4 }}>{label}</p>
        <p style={{ color:'#10b981', fontWeight:700, fontSize:16 }}>{val} mensagens</p>
        {val === maxMsgs && val > 0 && (
          <p style={{ color:'#fbbf24', fontSize:11, marginTop:4 }}>🏆 Melhor dia do período</p>
        )}
      </div>
    )
  }

  return (
    <div style={{ maxWidth:860, margin:'0 auto' }}>
      {/* Header */}
      <div style={{ background:'linear-gradient(135deg,#1e2130,#16213e)', borderRadius:16,
        padding:'28px 36px', marginBottom:24, border:'1px solid #334155' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', flexWrap:'wrap', gap:12 }}>
          <div>
            {/* Logo no relatório */}
            <img src="/logo.png" alt="B Labs" style={{ height:36, marginBottom:12, display:'block' }}
              onError={e=>{ e.target.style.display='none' }} />
            <h2 style={{ fontSize:22, fontWeight:700, color:'#f1f5f9' }}>
              {accountFilter === 'all' ? 'Todas as Contas' : accountFilter}
            </h2>
            <p style={{ color:'#64748b', fontSize:13, marginTop:4 }}>
              Relatório de Performance · Últimos {periodLabel}
            </p>
          </div>
          <div style={{ background:'#9333ea', color:'#fff', borderRadius:8,
            padding:'8px 18px', fontSize:13, fontWeight:600 }}>
            {new Date().toLocaleDateString('pt-BR')}
          </div>
        </div>
      </div>

      {/* Aviso quando não há atividade no período */}
      {t.spend === 0 && totalMsgs === 0 && (
        <div style={{ background:'#1f1d0a', border:'1px solid #92400e', borderRadius:12,
          padding:'14px 18px', marginBottom:20, display:'flex', alignItems:'center', gap:12 }}>
          <span style={{ fontSize:20 }}>⚠️</span>
          <div>
            <p style={{ color:'#fbbf24', fontSize:13, fontWeight:700 }}>
              Sem veiculação de anúncios nos últimos {periodLabel}
            </p>
            <p style={{ color:'#fde68a', fontSize:11, marginTop:2 }}>
              {period === 'last_90d'
                ? 'Esta conta não teve atividade nos últimos 90 dias.'
                : 'Tente um intervalo maior (30 ou 90 dias) para visualizar dados anteriores.'}
            </p>
          </div>
        </div>
      )}

      {/* 3 KPIs */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:16, marginBottom:24 }}>
        <Kpi label="Valor Investido"    value={fmtR$(t.spend)}                                sub={`${t.count} campanhas`}     color="#9333ea" large />
        <Kpi label="Conversas"           value={t.leads.toLocaleString('pt-BR')}               sub="Conversas por mensagem"     color="#10b981" large />
        <Kpi label="Custo por Conversa"  value={t.cpl ? fmtR$(t.cpl) : '—'}                  sub="Investimento ÷ Conversas"   color="#f59e0b" large />
      </div>

      {/* Gráfico de mensagens por dia */}
      <div style={{ background:'#1e2130', borderRadius:14, padding:'24px 24px 16px', marginBottom:24, border:'1px solid #2d3748' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:20, flexWrap:'wrap', gap:8 }}>
          <div>
            <h3 style={{ fontSize:15, fontWeight:700, color:'#f1f5f9' }}>Conversas por Dia</h3>
            <p style={{ fontSize:12, color:'#64748b', marginTop:3 }}>
              Distribuição diária de mensagens iniciadas no período
            </p>
          </div>
          {bestDay && bestDay.Mensagens > 0 && (
            <div style={{ background:'#0a1a0e', border:'1px solid #166534', borderRadius:8, padding:'8px 14px', fontSize:12 }}>
              <span style={{ color:'#64748b' }}>Melhor dia: </span>
              <span style={{ color:'#4ade80', fontWeight:700 }}>{bestDay.dia} — {bestDay.Mensagens} msgs</span>
            </div>
          )}
        </div>

        {chartDays.length === 0 || totalMsgs === 0 ? (
          <div style={{ textAlign:'center', padding:'40px 0', color:'#64748b', fontSize:13 }}>
            Sem dados de mensagens para o período selecionado.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={chartDays} margin={{ top:20, right:10, left:0, bottom:0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#2d3748" vertical={false} />
              <XAxis
                dataKey="dia"
                tick={{ fontSize:12, fill:'#94a3b8' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize:11, fill:'#64748b' }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <Tooltip content={<CustomTooltip />} cursor={{ fill:'rgba(99,102,241,0.08)' }} />
              <Bar dataKey="Mensagens" radius={[6,6,0,0]} label={<CustomBarLabel />}>
                {chartDays.map((d, i) => (
                  <Cell
                    key={i}
                    fill={d.Mensagens === maxMsgs && d.Mensagens > 0 ? '#10b981' : '#9333ea'}
                    opacity={d.Mensagens === 0 ? 0.25 : 1}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}

        {/* Legenda */}
        <div style={{ display:'flex', gap:20, marginTop:12, justifyContent:'center' }}>
          <div style={{ display:'flex', alignItems:'center', gap:6, fontSize:11, color:'#94a3b8' }}>
            <span style={{ width:12, height:12, borderRadius:3, background:'#9333ea', display:'inline-block' }}/>
            Dias normais
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:6, fontSize:11, color:'#94a3b8' }}>
            <span style={{ width:12, height:12, borderRadius:3, background:'#10b981', display:'inline-block' }}/>
            Melhor dia
          </div>
        </div>
      </div>

      {/* Top criativos — gráficos lado a lado */}
      {(topByLeads.length > 0 || topByCTR.length > 0) && (
        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:16, marginBottom:20 }}>
          {/* Top por conversas */}
          <div style={{ background:'#1e2130', border:'1px solid #2d3748', borderRadius:12, padding:'18px 20px' }}>
            <h3 style={{ fontSize:13, fontWeight:700, color:'#10b981', marginBottom:4 }}>🏆 Mais Conversas</h3>
            <p style={{ fontSize:10, color:'#64748b', marginBottom:12 }}>Top criativos por conversas geradas</p>
            {topByLeads.length === 0 ? (
              <p style={{ color:'#64748b', fontSize:12 }}>Sem conversas no período.</p>
            ) : (
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={topByLeads} layout="vertical" margin={{ top:0, right:30, left:0, bottom:0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#2d3748" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize:10, fill:'#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="name" tick={{ fontSize:10, fill:'#94a3b8' }} width={130} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={{ fill:'rgba(16,185,129,0.08)' }}
                    contentStyle={{ background:'#0f1117', border:'1px solid #334155', borderRadius:8, fontSize:12 }}
                    formatter={(v) => [v, 'Conversas']}
                    labelFormatter={(_, p) => p?.[0]?.payload?._full || ''}
                  />
                  <Bar dataKey="Conversas" fill="#10b981" radius={[0,4,4,0]} label={{ position:'right', fill:'#4ade80', fontSize:11, fontWeight:700 }} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Top por CTR */}
          <div style={{ background:'#1e2130', border:'1px solid #2d3748', borderRadius:12, padding:'18px 20px' }}>
            <h3 style={{ fontSize:13, fontWeight:700, color:'#3b82f6', marginBottom:4 }}>📈 Melhor CTR</h3>
            <p style={{ fontSize:10, color:'#64748b', marginBottom:12 }}>Top criativos por taxa de cliques (mín. 500 impressões)</p>
            {topByCTR.length === 0 ? (
              <p style={{ color:'#64748b', fontSize:12 }}>Sem dados suficientes.</p>
            ) : (
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={topByCTR} layout="vertical" margin={{ top:0, right:36, left:0, bottom:0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#2d3748" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize:10, fill:'#64748b' }} axisLine={false} tickLine={false} unit="%" />
                  <YAxis type="category" dataKey="name" tick={{ fontSize:10, fill:'#94a3b8' }} width={130} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={{ fill:'rgba(59,130,246,0.08)' }}
                    contentStyle={{ background:'#0f1117', border:'1px solid #334155', borderRadius:8, fontSize:12 }}
                    formatter={(v) => [`${v}%`, 'CTR']}
                    labelFormatter={(_, p) => p?.[0]?.payload?._full || ''}
                  />
                  <Bar dataKey="CTR" fill="#3b82f6" radius={[0,4,4,0]} label={{ position:'right', formatter:(v)=>`${v}%`, fill:'#60a5fa', fontSize:11, fontWeight:700 }} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      )}

      {/* CTR por Criativo */}
      {creatives.length > 0 && (
        <div style={{ background:'#1e2130', border:'1px solid #2d3748', borderRadius:12, padding:'18px 22px', marginBottom:20 }}>
          <div style={{ marginBottom:12 }}>
            <h3 style={{ fontSize:14, fontWeight:700, color:'#f1f5f9' }}>📊 Performance por Criativo</h3>
            <p style={{ fontSize:11, color:'#64748b', marginTop:3 }}>
              Top {creatives.length} anúncios ordenados por CTR (taxa de cliques)
            </p>
          </div>
          <div style={{ overflowX:'auto' }}>
            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:11 }}>
              <thead>
                <tr style={{ borderBottom:'1px solid #334155' }}>
                  {['Criativo','Campanha','Impressões','Cliques','CTR'].map((h,i)=>(
                    <th key={h} style={{ padding:'8px 10px', textAlign: i>=2?'right':'left',
                      color:'#94a3b8', fontWeight:600, fontSize:10, textTransform:'uppercase', letterSpacing:0.5 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {creatives.map((a, i) => (
                  <tr key={a.ad_id || i} style={{ borderBottom:'1px solid #1e293b' }}>
                    <td style={{ padding:'8px 10px', color:'#e2e8f0', maxWidth:220, overflow:'hidden',
                      textOverflow:'ellipsis', whiteSpace:'nowrap' }} title={a.ad_name}>
                      {a.ad_name || '—'}
                    </td>
                    <td style={{ padding:'8px 10px', color:'#94a3b8', maxWidth:180, overflow:'hidden',
                      textOverflow:'ellipsis', whiteSpace:'nowrap' }} title={a.campaign_name}>
                      {a.campaign_name || '—'}
                    </td>
                    <td style={{ padding:'8px 10px', color:'#cbd5e1', textAlign:'right' }}>
                      {a.impressions.toLocaleString('pt-BR')}
                    </td>
                    <td style={{ padding:'8px 10px', color:'#cbd5e1', textAlign:'right' }}>
                      {a.clicks.toLocaleString('pt-BR')}
                    </td>
                    <td style={{ padding:'8px 10px', textAlign:'right', fontWeight:700,
                      color: a.ctr > 2 ? '#4ade80' : a.ctr > 1 ? '#fbbf24' : '#f87171' }}>
                      {fmtPct(a.ctr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Destaques Positivos */}
      <div style={{ background:'#0a1a0e', border:'1px solid #166534', borderRadius:12, padding:'20px 24px' }}>
        <h3 style={{ fontSize:14, fontWeight:700, color:'#4ade80', marginBottom:14 }}>✅ Destaques Positivos</h3>
        <ul style={{ listStyle:'none', display:'flex', flexDirection:'column', gap:10 }}>
          {positives.map((p,i) => (
            <li key={i} style={{ display:'flex', gap:10, alignItems:'flex-start' }}>
              <span style={{ color:'#4ade80', fontSize:16, flexShrink:0 }}>•</span>
              <span style={{ color:'#dcfce7', fontSize:14, lineHeight:1.6 }}>{p}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function ManagerReport({ data, period, allTime, accountFilter, periodLabel: labelProp }) {
  const list = useMemo(() => {
    let l = (data[period] || []).filter(c => parseFloat(c.spend||0) > 0)
    if (accountFilter !== 'all') l = l.filter(c => c.account_name === accountFilter)
    return l
  }, [data, period, accountFilter])

  const t = aggregate(list)

  // Compare with all-time totals
  const allList = useMemo(() => {
    let l = (allTime || []).filter(c => parseFloat(c.spend||0) > 0)
    if (accountFilter !== 'all') l = l.filter(c => c.account_name === accountFilter)
    return l
  }, [allTime, accountFilter])
  const tAll = aggregate(allList)

  const periodLabel = labelProp ?? ({ last_7d:'7 dias', last_14d:'14 dias', last_30d:'30 dias', last_90d:'90 dias' }[period] ?? period)

  // by account in period
  const byAcc = useMemo(() => {
    const m = {}
    list.forEach(c => {
      const a = c.account_name
      if (!m[a]) m[a] = { name:a, spend:0, leads:0, clicks:0, imps:0, campaigns:0 }
      m[a].spend    += parseFloat(c.spend||0)
      m[a].leads    += countLeads(c)
      m[a].clicks   += parseInt(c.clicks||0)
      m[a].imps     += parseInt(c.impressions||0)
      m[a].campaigns++
    })
    return Object.values(m).sort((a,b)=>b.spend-a.spend)
  }, [list])

  // top performers
  const topLeads = [...list].filter(c=>countLeads(c)>0)
    .sort((a,b)=>countLeads(b)-countLeads(a)).slice(0,5)
  const needsAttention = list.filter(c=>{
    const recs = generateRecs(c)
    return recs.some(r=>r.type==='danger'||r.type==='warning')
  }).slice(0,8)

  return (
    <div style={{ maxWidth:1100, margin:'0 auto', display:'flex', flexDirection:'column', gap:24 }}>
      {/* Header */}
      <div style={{ background:'linear-gradient(135deg,#1e2130,#0f172a)', borderRadius:16,
        padding:'24px 32px', border:'1px solid #334155', display:'flex', justifyContent:'space-between', flexWrap:'wrap', gap:12 }}>
        <div>
          <h2 style={{ fontSize:20, fontWeight:700, color:'#f1f5f9' }}>
            Relatório Gerencial — {accountFilter === 'all' ? 'Todas as Contas' : accountFilter}
          </h2>
          <p style={{ color:'#64748b', fontSize:13, marginTop:3 }}>Últimos {periodLabel} · {new Date().toLocaleDateString('pt-BR')}</p>
        </div>
        <div style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
          <div style={{ background:'#1a1f2e', borderRadius:8, padding:'8px 14px', fontSize:12 }}>
            <span style={{ color:'#64748b' }}>vs. total histórico:</span>
            <span style={{ color:'#9333ea', fontWeight:700, marginLeft:6 }}>
              {tAll.spend > 0 ? ((t.spend/tAll.spend)*100).toFixed(1)+'% do gasto' : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Full KPI grid */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(180px,1fr))', gap:14 }}>
        <Kpi label="Gasto no Período"   value={fmtR$(t.spend)}                       color="#9333ea" />
        <Kpi label="Impressões"         value={t.imps.toLocaleString('pt-BR')}        color="#a855f7" />
        <Kpi label="Cliques"            value={t.clicks.toLocaleString('pt-BR')}      color="#ec4899" />
        <Kpi label="Alcance"            value={t.reach.toLocaleString('pt-BR')}       color="#f59e0b" />
        <Kpi label="Conversas"           value={t.leads.toLocaleString('pt-BR')}       color="#10b981" />
        <Kpi label="CTR"                value={fmtPct(t.ctr)}                         color="#3b82f6" />
        <Kpi label="CPC Médio"          value={fmtR$(t.cpc)}                          color="#f97316" />
        <Kpi label="CPM Médio"          value={fmtR$(t.cpm)}                          color="#a855f7" />
        <Kpi label="Custo/Conversa"      value={t.cpl ? fmtR$(t.cpl) : '—'}          sub={t.leads>0?`${t.leads} conversas`:undefined} color="#14b8a6" />
        <Kpi label="Campanhas"          value={t.count}                               color="#64748b" />
      </div>

      {/* By account */}
      {byAcc.length > 1 && (
        <div>
          <h3 style={{ fontSize:14, fontWeight:600, color:'#94a3b8', marginBottom:12 }}>Por Conta no Período</h3>
          <div style={{ overflowX:'auto' }}>
            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
              <thead>
                <tr style={{ background:'#1e2130', borderBottom:'2px solid #334155' }}>
                  {['Conta','Gasto','Conversas','Custo/Conv.','CTR','CPC','Camp.'].map(h=>(
                    <th key={h} style={{ padding:'10px 14px', textAlign:'left', color:'#94a3b8', fontWeight:600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {byAcc.map((a,i)=>{
                  const ctr = a.imps > 0 ? a.clicks/a.imps*100 : 0
                  const cpc = a.clicks > 0 ? a.spend/a.clicks : 0
                  const cpl = a.leads > 0 ? a.spend/a.leads : null
                  return (
                    <tr key={i} style={{ background:i%2===0?'#13161e':'#1e2130', borderBottom:'1px solid #1a1f2e' }}>
                      <td style={{ padding:'10px 14px', fontWeight:600, color:'#f1f5f9' }}>
                        <span style={{ display:'inline-block', width:8, height:8, borderRadius:'50%',
                          background:COLORS[i%COLORS.length], marginRight:8 }}/>
                        {a.name}
                      </td>
                      <td style={{ padding:'10px 14px', color:'#9333ea', fontWeight:600 }}>{fmtR$(a.spend)}</td>
                      <td style={{ padding:'10px 14px', color: a.leads>0?'#4ade80':'#64748b', fontWeight:600 }}>{a.leads||'—'}</td>
                      <td style={{ padding:'10px 14px' }}>{cpl ? fmtR$(cpl) : '—'}</td>
                      <td style={{ padding:'10px 14px', color: ctr>2?'#4ade80':ctr>1?'#fbbf24':'#f87171' }}>{fmtPct(ctr)}</td>
                      <td style={{ padding:'10px 14px' }}>{fmtR$(cpc)}</td>
                      <td style={{ padding:'10px 14px', color:'#64748b' }}>{a.campaigns}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2-col: top performers + needs attention */}
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:20 }}>
        {/* Top leads */}
        <div style={{ background:'#1e2130', borderRadius:12, padding:20 }}>
          <h3 style={{ fontSize:13, fontWeight:600, color:'#4ade80', marginBottom:14 }}>🏆 Mais Conversas no Período</h3>
          {topLeads.length === 0
            ? <p style={{ color:'#64748b', fontSize:13 }}>Nenhuma campanha com conversas registradas.</p>
            : topLeads.map((c,i) => {
              const leads = countLeads(c)
              const cpl   = leads > 0 ? parseFloat(c.spend||0)/leads : null
              return (
                <div key={i} style={{ display:'flex', justifyContent:'space-between',
                  padding:'8px 0', borderBottom:'1px solid #1a1f2e', gap:8, flexWrap:'wrap' }}>
                  <span style={{ fontSize:12, color:'#e2e8f0', flex:1 }}>{c.campaign_name?.slice(0,42)}{c.campaign_name?.length>42?'…':''}</span>
                  <div style={{ display:'flex', gap:12 }}>
                    <span style={{ fontSize:12, color:'#4ade80', fontWeight:700 }}>{leads} conversas</span>
                    <span style={{ fontSize:12, color:'#94a3b8' }}>{cpl?fmtR$(cpl):''}</span>
                  </div>
                </div>
              )
            })}
        </div>

        {/* Needs attention */}
        <div style={{ background:'#1e2130', borderRadius:12, padding:20 }}>
          <h3 style={{ fontSize:13, fontWeight:600, color:'#fbbf24', marginBottom:14 }}>⚠️ Requer Atenção</h3>
          {needsAttention.length === 0
            ? <p style={{ color:'#4ade80', fontSize:13 }}>Nenhum alerta crítico no período! ✅</p>
            : needsAttention.map((c,i) => {
              const recs = generateRecs(c).filter(r=>r.type==='danger'||r.type==='warning')
              return (
                <div key={i} style={{ padding:'8px 0', borderBottom:'1px solid #1a1f2e' }}>
                  <p style={{ fontSize:12, color:'#f1f5f9', marginBottom:4 }}>{c.campaign_name?.slice(0,42)}{c.campaign_name?.length>42?'…':''}</p>
                  {recs.slice(0,1).map((r,j) => (
                    <p key={j} style={{ fontSize:11, color:'#fbbf24' }}>{r.text}</p>
                  ))}
                </div>
              )
            })}
        </div>
      </div>

      {/* Full campaign table */}
      <div>
        <h3 style={{ fontSize:14, fontWeight:600, color:'#94a3b8', marginBottom:12 }}>Todas as Campanhas do Período</h3>
        <div style={{ overflowX:'auto' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
            <thead>
              <tr style={{ background:'#1e2130', borderBottom:'2px solid #334155' }}>
                {['Campanha','Conta','Gasto','Conversas','Custo/Conv.','Impressões','CTR','CPC','CPM','Freq.','Situação'].map(h=>(
                  <th key={h} style={{ padding:'10px 12px', textAlign:'left', color:'#94a3b8', fontWeight:600, whiteSpace:'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...list].sort((a,b)=>parseFloat(b.spend||0)-parseFloat(a.spend||0)).map((c,i)=>{
                const leads = countLeads(c)
                const cpl   = leads > 0 ? parseFloat(c.spend||0)/leads : null
                const topRec = generateRecs(c)[0]
                return (
                  <tr key={i} style={{ background:i%2===0?'#13161e':'#1e2130', borderBottom:'1px solid #1a1f2e' }}>
                    <td style={{ padding:'9px 12px', maxWidth:240, color:'#f1f5f9' }}>{c.campaign_name}</td>
                    <td style={{ padding:'9px 12px', color:'#94a3b8', whiteSpace:'nowrap' }}>{c.account_name}</td>
                    <td style={{ padding:'9px 12px', color:'#9333ea', fontWeight:600, whiteSpace:'nowrap' }}>{fmtR$(c.spend,c.currency)}</td>
                    <td style={{ padding:'9px 12px', color:leads>0?'#4ade80':'#64748b', fontWeight:600 }}>{leads||'—'}</td>
                    <td style={{ padding:'9px 12px', whiteSpace:'nowrap' }}>{cpl?fmtR$(cpl,c.currency):'—'}</td>
                    <td style={{ padding:'9px 12px', whiteSpace:'nowrap' }}>{parseInt(c.impressions||0).toLocaleString('pt-BR')}</td>
                    <td style={{ padding:'9px 12px', color:parseFloat(c.ctr||0)>2?'#4ade80':parseFloat(c.ctr||0)>1?'#fbbf24':'#f87171', whiteSpace:'nowrap' }}>{fmtPct(c.ctr)}</td>
                    <td style={{ padding:'9px 12px', whiteSpace:'nowrap' }}>{fmtR$(c.cpc,c.currency)}</td>
                    <td style={{ padding:'9px 12px', whiteSpace:'nowrap' }}>{fmtR$(c.cpm,c.currency)}</td>
                    <td style={{ padding:'9px 12px', color:parseFloat(c.frequency||0)>4?'#f87171':parseFloat(c.frequency||0)>2.5?'#fbbf24':'#4ade80', whiteSpace:'nowrap' }}>
                      {fmt(c.frequency,1)}x
                    </td>
                    <td style={{ padding:'9px 12px' }}>{topRec && <Badge type={topRec.type}>{TYPE_LABELS[topRec.type]}</Badge>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ─── REPORT TAB (with PDF export) ────────────────────────────────────────────
function ReportTab({ byPeriod: byPeriodProp, allTime: allTimeProp, dailyData: dailyDataProp,
  adsByPeriod: adsByPeriodProp, accFilter, setAccFilter, accounts, linkedAccounts }) {

  const [reportPeriod, setReportPeriod] = useState('last_7d')
  const [reportView,   setReportView]   = useState('client')
  const [exporting,    setExporting]    = useState(false)
  const [fetching,     setFetching]     = useState(false)
  const [freshData,    setFreshData]    = useState(null)   // { byPeriod, allTime, dailyData, adsByPeriod }
  const [customData,   setCustomData]   = useState(null)
  const [customFrom,   setCustomFrom]   = useState(() => { const d = new Date(); d.setDate(d.getDate()-30); return d.toISOString().slice(0,10) })
  const [customTo,     setCustomTo]     = useState(() => new Date().toISOString().slice(0,10))
  const [fetchingCust, setFetchingCust] = useState(false)
  const reportRef = useRef(null)

  // Fresh data overrides stale props; falls back to props if fetch never ran
  const byPeriod    = { ...(freshData?.byPeriod    ?? byPeriodProp),    ...(customData ? { custom: customData.byPeriod.custom }    : {}) }
  const allTime     = freshData?.allTime     ?? allTimeProp
  const dailyData   = { ...(freshData?.dailyData   ?? dailyDataProp),   ...(customData ? { custom: customData.dailyData.custom }   : {}) }
  const adsByPeriod = { ...(freshData?.adsByPeriod ?? adsByPeriodProp), ...(customData ? { custom: customData.adsByPeriod.custom } : {}) }

  const activeAccs = useMemo(() => linkedAccounts || [], [linkedAccounts])

  async function fetchReportData() {
    if (fetching || !activeAccs.length) return
    setFetching(true)
    try {
      const API = 'https://graph.facebook.com/v21.0'
      const PERIODS = ['last_7d', 'last_14d', 'last_30d', 'last_90d']
      const INS = 'campaign_id,campaign_name,impressions,clicks,spend,reach,frequency,ctr,cpc,cpm,cpp,actions,cost_per_action_type,unique_clicks,unique_ctr'
      const AD_F = 'ad_id,ad_name,campaign_id,campaign_name,impressions,clicks,spend,ctr,cpc,actions'
      const ATT = `&action_attribution_windows=['7d_click','1d_view']`

      async function apiFetch(url) {
        const r = await fetch(url)
        const d = await r.json()
        if (d.error) throw new Error(d.error.message)
        return d
      }
      function parseMsgs(actions) {
        return parseInt((actions||[]).find(a=>a.action_type==='onsite_conversion.messaging_conversation_started_7d')?.value||0)
      }

      const newAllTime  = []
      const newByPeriod = Object.fromEntries(PERIODS.map(p => [p, []]))
      const dailyRows   = Object.fromEntries(PERIODS.map(p => [p, []]))
      const newAds      = Object.fromEntries(PERIODS.map(p => [p, []]))

      async function processAcc(acc) {
        const safeAll = async (startUrl) => {
          const all = []
          let next = startUrl
          while (next) {
            let d = null
            for (let attempt = 0; attempt < 2 && !d; attempt++) {
              try { d = await apiFetch(next) }
              catch { if (attempt === 0) await new Promise(r => setTimeout(r, 2500)) }
            }
            if (!d) break
            ;(d.data || []).forEach(x => all.push(x))
            next = d.paging?.next || null
            if (all.length > 5000) break
          }
          return { data: all }
        }
        const [statusD, histD, ...rest] = await Promise.all([
          safeAll(`${API}/${acc.id}/campaigns?fields=id,status,objective,daily_budget&limit=500&access_token=${META_TOKEN}`),
          safeAll(`${API}/${acc.id}/insights?fields=${INS}&date_preset=maximum&level=campaign&limit=500${ATT}&access_token=${META_TOKEN}`),
          ...PERIODS.flatMap(p => [
            safeAll(`${API}/${acc.id}/insights?fields=${INS}&date_preset=${p}&level=campaign&limit=500${ATT}&access_token=${META_TOKEN}`),
            safeAll(`${API}/${acc.id}/insights?fields=actions,spend,impressions&date_preset=${p}&time_increment=1&level=account&limit=200${ATT}&access_token=${META_TOKEN}`),
            safeAll(`${API}/${acc.id}/insights?fields=${AD_F}&date_preset=${p}&level=ad&limit=500${ATT}&access_token=${META_TOKEN}`),
          ]),
        ])

        const accStatus = {}
        ;(statusD.data||[]).forEach(c => { accStatus[c.id] = { status:c.status, objective:c.objective } })

        ;(histD.data||[]).forEach(c => {
          const info = accStatus[c.campaign_id]
          newAllTime.push({ ...c, account_id:acc.id, account_name:acc.name, currency:acc.currency,
            status:info?.status||'UNKNOWN', objective:info?.objective||null })
        })

        PERIODS.forEach((p, pi) => {
          const periodD = rest[pi * 3]
          const dailyD  = rest[pi * 3 + 1]
          const adsD    = rest[pi * 3 + 2]

          ;(periodD.data||[]).forEach(c => {
            const info = accStatus[c.campaign_id]
            newByPeriod[p].push({ ...c, account_id:acc.id, account_name:acc.name, currency:acc.currency,
              status:info?.status||'UNKNOWN', objective:info?.objective||null })
          })
          ;(dailyD.data||[]).forEach(row => {
            dailyRows[p].push({ date:row.date_start, account_name:acc.name,
              msgs:parseMsgs(row.actions), spend:parseFloat(row.spend||0), impressions:parseInt(row.impressions||0) })
          })
          ;(adsD.data||[]).forEach(a => {
            newAds[p].push({
              ad_id:a.ad_id, ad_name:a.ad_name, campaign_id:a.campaign_id, campaign_name:a.campaign_name,
              account_name:acc.name, impressions:parseInt(a.impressions||0), clicks:parseInt(a.clicks||0),
              spend:parseFloat(a.spend||0), ctr:parseFloat(a.ctr||0), cpc:parseFloat(a.cpc||0),
              msgs:parseMsgs(a.actions),
              leads: parseMsgs(a.actions),
            })
          })
        })
      }

      const CONCURRENCY = 5
      for (let i = 0; i < activeAccs.length; i += CONCURRENCY) {
        await Promise.all(activeAccs.slice(i, i + CONCURRENCY).map(processAcc))
      }

      for (const p of PERIODS) dailyRows[p].sort((a,b) => a.date.localeCompare(b.date))

      setFreshData({ byPeriod:newByPeriod, allTime:newAllTime, dailyData:dailyRows, adsByPeriod:newAds })
    } catch (err) {
      console.error('ReportTab fetch error:', err)
    } finally {
      setFetching(false)
    }
  }

  async function fetchCustomRange() {
    if (fetching || fetchingCust || !activeAccs.length || !customFrom || !customTo) return
    setFetchingCust(true)
    try {
      const API = 'https://graph.facebook.com/v21.0'
      const timeRange = encodeURIComponent(JSON.stringify({ since: customFrom, until: customTo }))
      const INS = 'campaign_id,campaign_name,impressions,clicks,spend,reach,frequency,ctr,cpc,cpm,cpp,actions,cost_per_action_type,unique_clicks,unique_ctr'
      const AD_F = 'ad_id,ad_name,campaign_id,campaign_name,impressions,clicks,spend,ctr,cpc,actions'
      const ATT = `&action_attribution_windows=['7d_click','1d_view']`

      async function apiFetch(url) {
        const r = await fetch(url)
        const d = await r.json()
        if (d.error) throw new Error(d.error.message)
        return d
      }
      function parseMsgs(actions) {
        return parseInt((actions||[]).find(a=>a.action_type==='onsite_conversion.messaging_conversation_started_7d')?.value||0)
      }

      const customCamps = []
      const customDaily = []
      const customAds   = []

      async function processAcc(acc) {
        const safeAll = async (startUrl) => {
          const all = []
          let next = startUrl
          while (next) {
            let d = null
            for (let attempt = 0; attempt < 2 && !d; attempt++) {
              try { d = await apiFetch(next) }
              catch { if (attempt === 0) await new Promise(r => setTimeout(r, 2500)) }
            }
            if (!d) break
            ;(d.data || []).forEach(x => all.push(x))
            next = d.paging?.next || null
            if (all.length > 5000) break
          }
          return { data: all }
        }
        const [statusD, periodD, dailyD, adsD] = await Promise.all([
          safeAll(`${API}/${acc.id}/campaigns?fields=id,status,objective,daily_budget&limit=500&access_token=${META_TOKEN}`),
          safeAll(`${API}/${acc.id}/insights?fields=${INS}&time_range=${timeRange}&level=campaign&limit=500${ATT}&access_token=${META_TOKEN}`),
          safeAll(`${API}/${acc.id}/insights?fields=actions,spend,impressions&time_range=${timeRange}&time_increment=1&level=account&limit=200${ATT}&access_token=${META_TOKEN}`),
          safeAll(`${API}/${acc.id}/insights?fields=${AD_F}&time_range=${timeRange}&level=ad&limit=500${ATT}&access_token=${META_TOKEN}`),
        ])
        const accStatus = {}
        ;(statusD.data||[]).forEach(c => { accStatus[c.id] = { status:c.status, objective:c.objective } })
        ;(periodD.data||[]).forEach(c => {
          const info = accStatus[c.campaign_id]
          customCamps.push({ ...c, account_id:acc.id, account_name:acc.name, currency:acc.currency,
            status:info?.status||'UNKNOWN', objective:info?.objective||null })
        })
        ;(dailyD.data||[]).forEach(row => {
          customDaily.push({ date:row.date_start, account_name:acc.name,
            msgs:parseMsgs(row.actions), spend:parseFloat(row.spend||0), impressions:parseInt(row.impressions||0) })
        })
        ;(adsD.data||[]).forEach(a => {
          customAds.push({
            ad_id:a.ad_id, ad_name:a.ad_name, campaign_id:a.campaign_id, campaign_name:a.campaign_name,
            account_name:acc.name, impressions:parseInt(a.impressions||0), clicks:parseInt(a.clicks||0),
            spend:parseFloat(a.spend||0), ctr:parseFloat(a.ctr||0), cpc:parseFloat(a.cpc||0),
            msgs:parseMsgs(a.actions),
            leads: Math.max(
              parseInt((a.actions||[]).find(x=>x.action_type==='lead')?.value||0),
              parseInt((a.actions||[]).find(x=>x.action_type==='onsite_conversion.lead')?.value||0)
            ) + parseMsgs(a.actions),
          })
        })
      }

      const CONCURRENCY = 5
      for (let i = 0; i < activeAccs.length; i += CONCURRENCY) {
        await Promise.all(activeAccs.slice(i, i + CONCURRENCY).map(processAcc))
      }
      customDaily.sort((a,b) => a.date.localeCompare(b.date))
      setCustomData({ byPeriod:{ custom:customCamps }, dailyData:{ custom:customDaily }, adsByPeriod:{ custom:customAds } })
    } catch (err) {
      console.error('Custom range fetch error:', err)
    } finally {
      setFetchingCust(false)
    }
  }

  // Só auto-fetch se não tiver dados nas props (handleRefresh não rodou ainda)
  const hasFetched = useRef(false)
  useEffect(() => {
    if (!hasFetched.current && activeAccs.length > 0 && allTimeProp.length === 0) {
      hasFetched.current = true
      fetchReportData()
    }
  }, [activeAccs.length, allTimeProp.length])

  const hasFresh = !!freshData

  // Derive accounts from fresh data when available, so the dropdown stays in sync
  const freshAccounts = useMemo(() => {
    const src = freshData?.allTime ?? allTime
    const s   = new Set(src.map(c => c.account_name))
    const sorted = [...s].sort((a, b) =>
      acctSortKey(a).localeCompare(acctSortKey(b), 'pt-BR')
    )
    return ['all', ...sorted]
  }, [freshData, allTime])

  const periodLabel = reportPeriod === 'custom'
    ? `${customFrom} a ${customTo}`
    : ({ last_7d:'7 dias', last_14d:'14 dias', last_30d:'30 dias', last_90d:'90 dias' }[reportPeriod] ?? reportPeriod)
  const viewLabel   = reportView === 'client' ? 'Cliente' : 'Gestor'
  const accountSlug = accFilter === 'all' ? 'Todas-Contas' : accFilter.replace(/\s+/g,'-')

  async function downloadPDF() {
    const el = reportRef.current
    if (!el) return
    setExporting(true)
    try {
      // Temporarily switch to light-friendly colours for PDF rendering
      const originalBg = document.body.style.background
      document.body.style.background = '#fff'

      const canvas = await html2canvas(el, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#0f1117',
        logging: false,
      })

      document.body.style.background = originalBg

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })

      const pageW  = pdf.internal.pageSize.getWidth()
      const pageH  = pdf.internal.pageSize.getHeight()
      const margin = 10

      // Header bar
      pdf.setFillColor(30, 33, 48)
      pdf.rect(0, 0, pageW, 18, 'F')

      // Logo (client report only) — preserves aspect ratio
      if (reportView === 'client') {
        try {
          const logoUrl = window.location.origin + '/' + encodeURIComponent('Byte Labs.png')
          const logoRes = await fetch(logoUrl)
          if (logoRes.ok) {
            const blob = await logoRes.blob()
            const dataUrl = await new Promise(resolve => {
              const reader = new FileReader()
              reader.onload = () => resolve(reader.result)
              reader.readAsDataURL(blob)
            })
            const img = new Image()
            await new Promise((resolve, reject) => {
              img.onload = resolve
              img.onerror = reject
              img.src = dataUrl
            })
            const maxH = 13
            const maxW = 55
            const ratio = img.width / img.height
            let logoH = maxH
            let logoW = logoH * ratio
            if (logoW > maxW) { logoW = maxW; logoH = logoW / ratio }
            pdf.addImage(dataUrl, 'PNG', margin, (18 - logoH) / 2, logoW, logoH)
          }
        } catch (_) { /* logo not available */ }
      }

      // Title
      pdf.setTextColor(241, 245, 249)
      pdf.setFontSize(10)
      pdf.text(`Relatório ${viewLabel} · Últimos ${periodLabel} · ${accountSlug}`, pageW - margin, 11, { align:'right' })

      // Date
      pdf.setFontSize(8)
      pdf.setTextColor(100, 116, 139)
      pdf.text(new Date().toLocaleDateString('pt-BR', { day:'2-digit', month:'long', year:'numeric' }), pageW - margin, 16, { align:'right' })

      // Content — preenche a folha inteira (estica para evitar margens em branco)
      const contentY = 18
      const footerH  = 8
      const availH   = pageH - contentY - footerH
      const availW   = pageW

      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, contentY, availW, availH)

      // Footer (single page)
      pdf.setFillColor(30, 33, 48)
      pdf.rect(0, pageH - footerH, pageW, footerH, 'F')
      pdf.setFontSize(7)
      pdf.setTextColor(100, 116, 139)
      pdf.text('B Labs · Meta Ads Dashboard', margin, pageH - 2)
      pdf.text(new Date().toLocaleDateString('pt-BR'), pageW - margin, pageH - 2, { align:'right' })

      const filename = `Relatorio-${viewLabel}-${accountSlug}-${periodLabel}-${new Date().toLocaleDateString('pt-BR').replace(/\//g,'-')}.pdf`
      pdf.save(filename)
    } catch (err) {
      alert('Erro ao gerar PDF: ' + err.message)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:20 }}>

      {/* Status bar — loading / fresh / stale */}
      {(fetching || fetchingCust) && (
        <div style={{ display:'flex', alignItems:'center', gap:10, background:'#1a1f35',
          border:'1px solid #334155', borderRadius:10, padding:'10px 16px' }}>
          <div style={{ width:14, height:14, border:'2px solid #334155', borderTop:'2px solid #9333ea',
            borderRadius:'50%', animation:'spin 0.8s linear infinite', flexShrink:0 }}/>
          <span style={{ fontSize:12, color:'#94a3b8' }}>
            {fetchingCust ? 'Buscando período personalizado da Meta API…' : 'Buscando dados atualizados da Meta API…'} isso pode levar alguns instantes.
          </span>
        </div>
      )}

      {/* Controls */}
      <div style={{ display:'flex', gap:12, alignItems:'center', flexWrap:'wrap',
        background:'#1e2130', borderRadius:12, padding:'16px 20px' }}>

        {/* Period */}
        <div style={{ display:'flex', gap:1, background:'#0f1117', borderRadius:8, padding:3 }}>
          {[['last_7d','7 dias'],['last_14d','14 dias'],['last_30d','30 dias'],['last_90d','90 dias'],['custom','Personalizado']].map(([v,l])=>(
            <button key={v} onClick={()=>setReportPeriod(v)} style={{
              padding:'7px 18px', borderRadius:6, border:'none', cursor:'pointer', fontSize:13, fontWeight:500,
              background: reportPeriod===v ? '#9333ea' : 'transparent',
              color: reportPeriod===v ? '#fff' : '#94a3b8', transition:'all 0.15s'
            }}>{l}</button>
          ))}
        </div>

        {/* Custom date range inputs */}
        {reportPeriod === 'custom' && (
          <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
            <input type="date" value={customFrom} max={customTo}
              onChange={e => setCustomFrom(e.target.value)}
              style={{ background:'#0f1117', border:'1px solid #334155', borderRadius:6,
                padding:'6px 10px', color:'#f1f5f9', fontSize:12 }} />
            <span style={{ color:'#64748b', fontSize:12 }}>até</span>
            <input type="date" value={customTo} min={customFrom}
              max={new Date().toISOString().slice(0,10)}
              onChange={e => setCustomTo(e.target.value)}
              style={{ background:'#0f1117', border:'1px solid #334155', borderRadius:6,
                padding:'6px 10px', color:'#f1f5f9', fontSize:12 }} />
            <button onClick={fetchCustomRange} disabled={fetchingCust || fetching}
              style={{
                display:'flex', alignItems:'center', gap:6,
                background:'#131720', border:`1px solid ${fetchingCust ? '#334155' : '#9333ea'}`,
                color: fetchingCust ? '#64748b' : '#d8b4fe',
                borderRadius:8, padding:'6px 14px', cursor: fetchingCust ? 'not-allowed' : 'pointer',
                fontSize:12, fontWeight:600, transition:'all 0.2s',
              }}>
              <span style={{ display:'inline-block', animation: fetchingCust ? 'spin 0.8s linear infinite' : 'none' }}>↻</span>
              {fetchingCust ? 'Buscando…' : 'Buscar'}
            </button>
            {customData && !fetchingCust && (
              <span style={{ fontSize:11, color:'#4ade80' }}>● dados carregados</span>
            )}
          </div>
        )}

        {/* View */}
        <div style={{ display:'flex', gap:1, background:'#0f1117', borderRadius:8, padding:3 }}>
          {[['client','👤 Cliente'],['manager','🎯 Gestor']].map(([v,l])=>(
            <button key={v} onClick={()=>setReportView(v)} style={{
              padding:'7px 18px', borderRadius:6, border:'none', cursor:'pointer', fontSize:13, fontWeight:500,
              background: reportView===v ? (v==='client' ? '#10b981' : '#9333ea') : 'transparent',
              color: reportView===v ? '#fff' : '#94a3b8', transition:'all 0.15s'
            }}>{l}</button>
          ))}
        </div>

        {/* Account */}
        <AccountPicker
          value={accFilter}
          onChange={v => setAccFilter(v)}
          accounts={freshAccounts}
        />

        {/* Refresh button */}
        <button
          onClick={fetchReportData}
          disabled={fetching}
          title="Buscar dados atualizados da Meta API"
          style={{
            display:'flex', alignItems:'center', gap:6,
            background:'#131720', border:`1px solid ${fetching ? '#334155' : '#9333ea'}`,
            color: fetching ? '#64748b' : '#d8b4fe',
            borderRadius:8, padding:'7px 14px', cursor: fetching ? 'not-allowed' : 'pointer',
            fontSize:12, fontWeight:600, transition:'all 0.2s',
          }}>
          <span style={{ display:'inline-block', animation: fetching ? 'spin 0.8s linear infinite' : 'none' }}>↻</span>
          {fetching ? 'Atualizando…' : hasFresh ? 'Atualizar' : 'Atualizar relatório'}
        </button>

        {hasFresh && !fetching && (
          <span style={{ fontSize:11, color:'#4ade80' }}>● dados em tempo real</span>
        )}

        {/* PDF button */}
        <button
          onClick={downloadPDF}
          disabled={exporting || fetching}
          style={{
            marginLeft:'auto',
            display:'flex', alignItems:'center', gap:8,
            background: (exporting||fetching) ? '#334155' : 'linear-gradient(135deg,#9333ea,#a855f7)',
            border:'none', borderRadius:9, padding:'9px 20px',
            color:'#fff', fontSize:13, fontWeight:600,
            cursor: (exporting||fetching) ? 'not-allowed' : 'pointer',
            boxShadow: (exporting||fetching) ? 'none' : '0 4px 14px rgba(99,102,241,0.4)',
            transition:'all 0.2s', opacity: (exporting||fetching) ? 0.7 : 1
          }}>
          {exporting
            ? <><span style={{ animation:'spin 1s linear infinite', display:'inline-block' }}>⟳</span> Gerando…</>
            : <><span>⬇</span> Baixar PDF</>
          }
        </button>
      </div>

      {/* Report content — ref for PDF capture */}
      <div ref={reportRef} style={{ background:'#13161e', borderRadius:16, padding:'28px 32px', border:'1px solid #2d3748',
        opacity: fetching ? 0.5 : 1, transition:'opacity 0.3s', pointerEvents: fetching ? 'none' : 'auto' }}>
        {reportView === 'client'
          ? <ClientReport  data={byPeriod} period={reportPeriod} accountFilter={accFilter} dailyData={dailyData} adsByPeriod={adsByPeriod} periodLabel={periodLabel}/>
          : <ManagerReport data={byPeriod} period={reportPeriod} allTime={allTime} accountFilter={accFilter} periodLabel={periodLabel}/>
        }
      </div>
    </div>
  )
}

// ─── DAILY VIEW COMPONENT ────────────────────────────────────────────────────
function DailyView({ dailyCampaigns, accFilter }) {
  const availableDates = useMemo(
    () => Object.keys(dailyCampaigns).sort((a,b) => b.localeCompare(a)),
    [dailyCampaigns]
  )

  // Default: last available date
  const [selectedDates, setSelectedDates] = useState(() => {
    const keys = Object.keys(dailyCampaigns).sort()
    return keys.length ? new Set([keys[keys.length - 1]]) : new Set()
  })
  const [calMonth, setCalMonth] = useState(() => {
    const keys = Object.keys(dailyCampaigns).sort()
    return keys.length ? keys[keys.length - 1].slice(0, 7) : new Date().toISOString().slice(0, 7)
  })
  const [msgSearch, setMsgSearch] = useState('')
  const [sortCol, setSortCol]     = useState('msgs')
  const [sortD, setSortD]         = useState('desc')
  const [calCollapsed, setCalCollapsed] = useState(false)

  // Calendar helpers
  const [calY, calM] = calMonth.split('-').map(Number)
  const firstDay  = new Date(calY, calM - 1, 1).getDay()   // 0=Sun
  const daysInMonth = new Date(calY, calM, 0).getDate()
  const prevMonth = () => {
    const d = new Date(calY, calM - 2, 1)
    setCalMonth(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`)
  }
  const nextMonth = () => {
    const d = new Date(calY, calM, 1)
    setCalMonth(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`)
  }
  const isoDay = (day) => `${calMonth}-${String(day).padStart(2,'0')}`
  const hasData = (day) => !!dailyCampaigns[isoDay(day)]
  const isSelected = (day) => selectedDates.has(isoDay(day))

  function toggleDay(day) {
    const iso = isoDay(day)
    if (!hasData(day)) return
    setSelectedDates(prev => {
      const next = new Set(prev)
      next.has(iso) ? next.delete(iso) : next.add(iso)
      return next
    })
  }
  function clearSelection() { setSelectedDates(new Set()) }
  function selectAll() {
    const allInMonth = Array.from({ length: daysInMonth }, (_, i) => isoDay(i+1)).filter(d => dailyCampaigns[d])
    setSelectedDates(new Set(allInMonth))
  }

  // Merge selected days into campaign rows
  const rows = useMemo(() => {
    const map = {}
    selectedDates.forEach(date => {
      const camps = dailyCampaigns[date] || []
      camps.forEach(c => {
        if (accFilter !== 'all' && c.account_name !== accFilter) return
        const id = c.campaign_id
        if (!map[id]) map[id] = { ...c, msgs:0, leads:0, spend:0, impressions:0, clicks:0, days:0 }
        map[id].msgs        += c.msgs
        map[id].leads       += c.leads
        map[id].spend       += c.spend
        map[id].impressions += c.impressions
        map[id].clicks      += c.clicks
        map[id].days++
      })
    })
    return Object.values(map)
      .filter(r => r.campaign_name?.toLowerCase().includes(msgSearch.toLowerCase()))
      .sort((a,b) => sortD === 'desc' ? b[sortCol]-a[sortCol] : a[sortCol]-b[sortCol])
  }, [selectedDates, dailyCampaigns, accFilter, msgSearch, sortCol, sortD])

  const totals = useMemo(() => rows.reduce((s,r) => ({
    msgs:  s.msgs  + r.msgs,
    spend: s.spend + r.spend,
    impressions: s.impressions + r.impressions,
    clicks: s.clicks + r.clicks,
  }), { msgs:0, spend:0, impressions:0, clicks:0 }), [rows])

  const maxMsgs = Math.max(...rows.map(r => r.msgs), 1)

  const selectedArr = Array.from(selectedDates).sort()
  const dateLabel = selectedArr.length === 0
    ? 'Nenhum dia selecionado'
    : selectedArr.length === 1
      ? new Date(selectedArr[0]+'T12:00').toLocaleDateString('pt-BR',{weekday:'long',day:'2-digit',month:'long'})
      : `${selectedArr.length} dias selecionados`

  const MONTH_NAMES = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']
  const DAY_NAMES   = ['D','S','T','Q','Q','S','S']

  function thClick(col) {
    if (sortCol === col) setSortD(d => d==='desc'?'asc':'desc')
    else { setSortCol(col); setSortD('desc') }
  }

  return (
    <div style={{ display:'flex', gap:20, alignItems:'flex-start', flexWrap:'wrap' }}>

      {/* ── Calendar ── */}
      <div style={{ background:'#1e2130', borderRadius:14, padding:20, minWidth:280, border:'1px solid #2d3748', flexShrink:0 }}>
        {/* Month nav */}
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom: calCollapsed ? 0 : 16 }}>
          <button onClick={prevMonth} style={{ background:'#334155', border:'none', color:'#e2e8f0',
            borderRadius:6, padding:'4px 10px', cursor:'pointer', fontSize:14 }}>‹</button>
          <span style={{ fontSize:14, fontWeight:700, color:'#f1f5f9' }}>
            {MONTH_NAMES[calM-1]} {calY}
          </span>
          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
            <button onClick={nextMonth} style={{ background:'#334155', border:'none', color:'#e2e8f0',
              borderRadius:6, padding:'4px 10px', cursor:'pointer', fontSize:14 }}>›</button>
            <button onClick={() => setCalCollapsed(c => !c)}
              title={calCollapsed ? 'Expandir calendário' : 'Minimizar calendário'}
              style={{ background:'#1e2130', border:'1px solid #334155', color:'#94a3b8',
                borderRadius:6, padding:'4px 8px', cursor:'pointer', fontSize:12, lineHeight:1 }}>
              {calCollapsed ? '▼' : '▲'}
            </button>
          </div>
        </div>

        {!calCollapsed && (<>
        {/* Day headers */}
        <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', gap:3, marginBottom:6 }}>
          {DAY_NAMES.map((d,i) => (
            <div key={i} style={{ textAlign:'center', fontSize:11, color:'#64748b', fontWeight:600, padding:'2px 0' }}>{d}</div>
          ))}
        </div>

        {/* Grid */}
        <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', gap:3 }}>
          {/* Empty cells before month start (Sunday=0) */}
          {Array.from({ length: firstDay }).map((_,i) => <div key={'e'+i} />)}
          {Array.from({ length: daysInMonth }, (_,i) => i+1).map(day => {
            const iso     = isoDay(day)
            const active  = hasData(day)
            const sel     = isSelected(day)
            const dayMsgs = active ? (dailyCampaigns[iso]||[]).reduce((s,c)=>s+c.msgs,0) : 0
            return (
              <div key={day} onClick={() => toggleDay(day)}
                title={active ? `${dayMsgs} msgs` : 'Sem dados'}
                style={{
                  borderRadius:7, padding:'6px 2px', textAlign:'center', cursor: active ? 'pointer' : 'default',
                  background: sel ? '#9333ea' : active ? '#2d3748' : 'transparent',
                  border: sel ? '1.5px solid #c084fc' : active ? '1.5px solid #334155' : '1.5px solid transparent',
                  transition:'all 0.12s', position:'relative',
                }}>
                <span style={{ fontSize:12, fontWeight: sel ? 700 : 400, color: sel ? '#fff' : active ? '#e2e8f0' : '#334155' }}>
                  {day}
                </span>
                {active && dayMsgs > 0 && (
                  <div style={{ fontSize:9, color: sel?'#e9d5ff':'#10b981', fontWeight:700, marginTop:1 }}>
                    {dayMsgs}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Actions */}
        <div style={{ display:'flex', gap:6, marginTop:14 }}>
          <button onClick={selectAll} style={{ flex:1, background:'#334155', border:'none', color:'#e2e8f0',
            borderRadius:6, padding:'6px 0', cursor:'pointer', fontSize:11, fontWeight:500 }}>
            Selecionar mês
          </button>
          <button onClick={clearSelection} style={{ flex:1, background:'#1a1f2e', border:'1px solid #334155',
            color:'#94a3b8', borderRadius:6, padding:'6px 0', cursor:'pointer', fontSize:11, fontWeight:500 }}>
            Limpar
          </button>
        </div>

        {/* Legend */}
        <div style={{ marginTop:14, display:'flex', flexDirection:'column', gap:5 }}>
          <p style={{ fontSize:11, color:'#64748b', fontWeight:600, marginBottom:2 }}>LEGENDA</p>
          {[
            { bg:'#9333ea', border:'#c084fc', label:'Dia selecionado' },
            { bg:'#2d3748', border:'#334155', label:'Dia com dados' },
            { bg:'transparent', border:'transparent', label:'Sem dados / fora do período', color:'#334155' },
          ].map((l,i) => (
            <div key={i} style={{ display:'flex', alignItems:'center', gap:8 }}>
              <div style={{ width:14, height:14, borderRadius:4, background:l.bg, border:`1.5px solid ${l.border}`, flexShrink:0 }} />
              <span style={{ fontSize:11, color: l.color || '#94a3b8' }}>{l.label}</span>
            </div>
          ))}
          <div style={{ display:'flex', alignItems:'center', gap:8, marginTop:2 }}>
            <span style={{ fontSize:10, color:'#10b981', fontWeight:700 }}>42</span>
            <span style={{ fontSize:11, color:'#94a3b8' }}>= mensagens no dia</span>
          </div>
        </div>
        </>)}
      </div>

      {/* ── Table ── */}
      <div style={{ flex:1, minWidth:0, display:'flex', flexDirection:'column', gap:12 }}>

        {/* Header + search */}
        <div style={{ display:'flex', gap:10, alignItems:'center', flexWrap:'wrap', justifyContent:'space-between' }}>
          <div>
            <h3 style={{ fontSize:15, fontWeight:700, color:'#f1f5f9' }}>
              {dateLabel}
            </h3>
            <p style={{ fontSize:12, color:'#64748b', marginTop:2 }}>
              {rows.length} campanha{rows.length!==1?'s':''} · {totals.msgs} msgs · {fmtR$(totals.spend)} investido
            </p>
          </div>
          <input
            placeholder="Buscar campanha…"
            value={msgSearch}
            onChange={e=>setMsgSearch(e.target.value)}
            style={{ background:'#1e2130', border:'1px solid #334155', color:'#e2e8f0',
              borderRadius:8, padding:'8px 12px', fontSize:12, width:220 }}
          />
        </div>

        {selectedDates.size === 0 ? (
          <div style={{ background:'#1e2130', borderRadius:12, padding:'48px 24px', textAlign:'center' }}>
            <p style={{ fontSize:32, marginBottom:12 }}>📅</p>
            <p style={{ color:'#94a3b8', fontSize:14 }}>Selecione um ou mais dias no calendário</p>
            <p style={{ color:'#64748b', fontSize:12, marginTop:6 }}>Os dias em destaque possuem dados disponíveis</p>
          </div>
        ) : rows.length === 0 ? (
          <div style={{ background:'#1e2130', borderRadius:12, padding:'32px 24px', textAlign:'center' }}>
            <p style={{ color:'#94a3b8', fontSize:13 }}>Nenhuma campanha com dados no(s) dia(s) selecionado(s).</p>
          </div>
        ) : (
          <div style={{ overflowX:'auto' }}>
            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
              <thead>
                <tr style={{ background:'#1e2130', borderBottom:'2px solid #334155' }}>
                  <th style={{ padding:'10px 12px', textAlign:'left', color:'#94a3b8', fontWeight:600 }}>Campanha</th>
                  <th style={{ padding:'10px 12px', textAlign:'left', color:'#94a3b8', fontWeight:600, whiteSpace:'nowrap' }}>Conta</th>
                  {[
                    ['msgs','Mensagens'],['spend','Gasto'],['impressions','Impressões'],
                    ['clicks','Cliques'],
                  ].map(([col,label]) => (
                    <th key={col} onClick={()=>thClick(col)} style={{
                      padding:'10px 12px', textAlign:'left', cursor:'pointer', whiteSpace:'nowrap', userSelect:'none',
                      color: sortCol===col?'#9333ea':'#94a3b8', fontWeight:600
                    }}>
                      {label}{sortCol===col?(sortD==='desc'?' ↓':' ↑'):''}
                    </th>
                  ))}
                  {selectedArr.length > 1 && (
                    <th style={{ padding:'10px 12px', textAlign:'left', color:'#94a3b8', fontWeight:600, whiteSpace:'nowrap' }}>Dias ativos</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((r,i) => {
                  const barW = Math.round((r.msgs / maxMsgs) * 100)
                  return (
                    <tr key={r.campaign_id+i}
                      style={{ background:i%2===0?'#13161e':'#1e2130', borderBottom:'1px solid #1a1f2e' }}>
                      <td style={{ padding:'10px 12px', color:'#f1f5f9', fontWeight:500, maxWidth:260 }}>
                        {r.campaign_name}
                      </td>
                      <td style={{ padding:'10px 12px', color:'#94a3b8', whiteSpace:'nowrap' }}>{r.account_name}</td>
                      <td style={{ padding:'10px 12px', minWidth:140 }}>
                        <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                          <div style={{ flex:1, background:'#2d3748', borderRadius:4, height:6, minWidth:60 }}>
                            <div style={{ width:`${barW}%`, height:'100%', borderRadius:4,
                              background: r.msgs >= maxMsgs ? '#10b981' : '#9333ea', transition:'width 0.3s' }} />
                          </div>
                          <span style={{ fontWeight:700, color: r.msgs>0?'#4ade80':'#64748b', minWidth:24, textAlign:'right' }}>
                            {r.msgs}
                          </span>
                        </div>
                      </td>
                      <td style={{ padding:'10px 12px', color:'#9333ea', fontWeight:600, whiteSpace:'nowrap' }}>
                        {fmtR$(r.spend, r.currency)}
                      </td>
                      <td style={{ padding:'10px 12px', whiteSpace:'nowrap' }}>
                        {r.impressions.toLocaleString('pt-BR')}
                      </td>
                      <td style={{ padding:'10px 12px', whiteSpace:'nowrap' }}>{r.clicks}</td>
                      {selectedArr.length > 1 && (
                        <td style={{ padding:'10px 12px', color:'#94a3b8', whiteSpace:'nowrap' }}>
                          {r.days}d
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
              {/* Totals row */}
              <tfoot>
                <tr style={{ background:'#1a1f2e', borderTop:'2px solid #334155' }}>
                  <td colSpan={2} style={{ padding:'10px 12px', color:'#94a3b8', fontWeight:600, fontSize:11 }}>
                    TOTAL ({rows.length} campanhas)
                  </td>
                  <td style={{ padding:'10px 12px' }}>
                    <span style={{ fontWeight:700, color:'#4ade80' }}>{totals.msgs}</span>
                  </td>
                  <td style={{ padding:'10px 12px', color:'#9333ea', fontWeight:700 }}>{fmtR$(totals.spend)}</td>
                  <td style={{ padding:'10px 12px', color:'#94a3b8' }}>{totals.impressions.toLocaleString('pt-BR')}</td>
                  <td style={{ padding:'10px 12px', color:'#94a3b8' }}>{totals.clicks}</td>
                  {selectedArr.length > 1 && <td />}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── ACCOUNT SORT KEY — ignora prefixos tipo "CA-", "[CN01] -" ───────────────
function acctSortKey(name) {
  if (!name || name === 'all') return ''
  return name
    .replace(/^\[.*?\]\s*[-–]\s*/i, '')
    .replace(/^ca\s*[-–]\s*/i, '')
    .trim()
    .toLowerCase()
}

// ─── ACCOUNT PICKER — dropdown pesquisável ─────────────────────────────────────
function AccountPicker({ value, onChange, accounts, style = {} }) {
  const [search, setSearch] = useState('')
  const [open, setOpen]     = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    function handle(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', handle)
    return () => document.removeEventListener('mousedown', handle)
  }, [])

  const label    = value === 'all' ? 'Todas as contas' : value
  const q        = search.toLowerCase()
  const filtered = accounts.filter(a =>
    a === 'all'
      ? !q
      : a.toLowerCase().includes(q) || acctSortKey(a).includes(q)
  )

  return (
    <div ref={ref} style={{ position:'relative', ...style }}>
      <button onClick={() => { setOpen(o => !o); setSearch('') }}
        style={{ background:'#131720', color:'#e2e8f0', border:'1px solid #334155',
          borderRadius:8, padding:'6px 12px', fontSize:12, cursor:'pointer',
          display:'flex', alignItems:'center', gap:6, maxWidth:220, width:'100%' }}>
        <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', flex:1, textAlign:'left' }}>
          {label}
        </span>
        <span style={{ fontSize:9, color:'#64748b', flexShrink:0 }}>▼</span>
      </button>

      {open && (
        <div style={{ position:'absolute', top:'calc(100% + 4px)', right:0, zIndex:300,
          background:'#1e2130', border:'1px solid #334155', borderRadius:10,
          boxShadow:'0 8px 32px rgba(0,0,0,0.6)', minWidth:260, maxWidth:340 }}>

          <div style={{ padding:'8px 10px', borderBottom:'1px solid #2d3748' }}>
            <input
              autoFocus
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Buscar conta…"
              style={{ width:'100%', boxSizing:'border-box', background:'#131720',
                border:'1px solid #334155', color:'#e2e8f0', borderRadius:6,
                padding:'6px 10px', fontSize:12, outline:'none' }}
            />
          </div>

          <div style={{ maxHeight:280, overflowY:'auto' }}>
            {filtered.length === 0 && (
              <div style={{ padding:'10px 14px', fontSize:12, color:'#64748b' }}>
                Nenhuma conta encontrada
              </div>
            )}
            {filtered.map(a => (
              <button key={a}
                onClick={() => { onChange(a); setOpen(false); setSearch('') }}
                style={{ display:'block', width:'100%', textAlign:'left', cursor:'pointer',
                  background: value === a ? 'rgba(147,51,234,0.15)' : 'transparent',
                  border:'none', borderLeft: value === a ? '2px solid #9333ea' : '2px solid transparent',
                  color: value === a ? '#d8b4fe' : '#e2e8f0',
                  padding:'8px 14px', fontSize:12 }}>
                {a === 'all' ? 'Todas as contas' : a}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── AUTH ─────────────────────────────────────────────────────────────────────
const USERS = [
  { username: 'Admin', password: 'Alto2026' },
]

function LoginScreen({ onLogin }) {
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [error, setError] = useState('')

  function handleSubmit(e) {
    e.preventDefault()
    const match = USERS.find(u => u.username === user && u.password === pass)
    if (match) {
      onLogin(match.username)
    } else {
      setError('Usuário ou senha incorretos.')
    }
  }

  return (
    <div style={{ minHeight:'100vh', background:'#0f1117', display:'flex', alignItems:'center', justifyContent:'center' }}>
      <div style={{ background:'#1e2130', borderRadius:16, padding:'40px 48px', width:'100%', maxWidth:380,
        border:'1px solid #2d3748', boxShadow:'0 0 40px rgba(0,0,0,0.5)' }}>
        <div style={{ textAlign:'center', marginBottom:32 }}>
          <img src="/logo.png" alt="Logo"
            style={{ height:56, width:'auto', maxWidth:200, objectFit:'contain', display:'block', margin:'0 auto 16px' }}
            onError={e => { e.target.style.display='none' }} />
          <h1 style={{ fontSize:20, fontWeight:700, color:'#f1f5f9', margin:0 }}>Meta Ads Dashboard</h1>
          <p style={{ fontSize:13, color:'#64748b', marginTop:6, marginBottom:0 }}>Faça login para continuar</p>
        </div>
        <form onSubmit={handleSubmit} style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <div>
            <label style={{ fontSize:12, color:'#94a3b8', fontWeight:500, display:'block', marginBottom:6 }}>Usuário</label>
            <input
              type="text"
              value={user}
              onChange={e => { setUser(e.target.value); setError('') }}
              autoFocus
              style={{ width:'100%', boxSizing:'border-box', background:'#131720', border:'1px solid #334155',
                color:'#e2e8f0', borderRadius:8, padding:'10px 14px', fontSize:14, outline:'none' }}
            />
          </div>
          <div>
            <label style={{ fontSize:12, color:'#94a3b8', fontWeight:500, display:'block', marginBottom:6 }}>Senha</label>
            <input
              type="password"
              value={pass}
              onChange={e => { setPass(e.target.value); setError('') }}
              style={{ width:'100%', boxSizing:'border-box', background:'#131720', border:'1px solid #334155',
                color:'#e2e8f0', borderRadius:8, padding:'10px 14px', fontSize:14, outline:'none' }}
            />
          </div>
          {error && (
            <p style={{ fontSize:12, color:'#f87171', margin:0, textAlign:'center' }}>{error}</p>
          )}
          <button type="submit"
            style={{ background:'#9333ea', color:'#fff', border:'none', borderRadius:8, padding:'11px',
              fontSize:14, fontWeight:600, cursor:'pointer', marginTop:4 }}>
            Entrar
          </button>
        </form>
      </div>
    </div>
  )
}

// ─── MAIN APP ─────────────────────────────────────────────────────────────────
export default function App() {
  const [loggedUser, setLoggedUser] = useState(null)

  const [allTime, setAllTime]     = useState([])
  const [byPeriod, setByPeriod]   = useState({})
  const [loading, setLoading]     = useState(true)
  const [search, setSearch]       = useState('')
  const [accFilter, setAccFilter] = useState('all')
  const [sortBy, setSortBy]       = useState('spend')
  const [sortDir, setSortDir]     = useState('desc')
  const [tab, setTab]             = useState('overview')
  const [expanded, setExpanded]   = useState(null)
  const [reportPeriod, setReportPeriod] = useState('last_7d')
  const [reportView, setReportView]     = useState('client')
  const [campPeriod, setCampPeriod]     = useState('all')
  const [campView, setCampView]         = useState('list') // 'list' | 'daily'
  const [pausingId, setPausingId]       = useState(null)   // campaign_id being paused
  const [pausedIds, setPausedIds]       = useState({})     // { campaign_id: true } optimistic
  const [aiTarget, setAiTarget]         = useState(null)   // campaign receiving AI suggestion
  const [aiSuggestions, setAiSuggestions] = useState({})
  const [aiLoading, setAiLoading]         = useState(null)
  const [dailyData, setDailyData]           = useState({})
  const [dailyCampaigns, setDailyCampaigns] = useState({})
  const [adsByPeriod, setAdsByPeriod]       = useState({})
  const [lastUpdate, setLastUpdate]         = useState(null)
  const [refreshing, setRefreshing]         = useState(false)
  const [refreshLog, setRefreshLog]         = useState([])
  const [showRefreshLog, setShowRefreshLog] = useState(false)
  const [linkedAccounts, setLinkedAccounts] = useState([])
  const [showAccounts, setShowAccounts]     = useState(false)
  const [aiAnalysis, setAiAnalysis]         = useState('')
  const [analyzing, setAnalyzing]           = useState(false)
  const [analysisTime, setAnalysisTime]     = useState(null)
  const [recAccFilter, setRecAccFilter]     = useState('all')
  const [overviewPeriod, setOverviewPeriod] = useState('all')
  const [liveBalances, setLiveBalances]       = useState({})
  const [loadingBalances, setLoadingBalances] = useState(false)
  const [balanceFetchedAt, setBalanceFetchedAt] = useState(null)
  const balanceFetchRef    = useRef(null)
  const autoRefreshedRef   = useRef(false)

  useEffect(() => {
    if (loggedUser && !autoRefreshedRef.current) {
      autoRefreshedRef.current = true
      handleRefresh()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedUser])

  async function fetchLiveBalances(accounts, force = false) {
    if (!accounts.length) return
    // Cooldown: skip if fetched < 90s ago, unless forced
    const now = Date.now()
    if (!force && balanceFetchRef.current && now - balanceFetchRef.current < 90_000) return
    if (loadingBalances) return
    balanceFetchRef.current = now
    setLoadingBalances(true)
    const results = {}
    await Promise.all(
      accounts.map(async acc => {
        try {
          const res  = await fetch(`https://graph.facebook.com/v21.0/${acc.id}?fields=balance,amount_spent,spend_cap,currency,is_prepay_account&access_token=${META_TOKEN}`)
          const data = await res.json()
          if (!data.error) {
            results[acc.id] = {
              balance:     data.balance      != null ? parseFloat(data.balance)      / 100 : null,
              amountSpent: data.amount_spent != null ? parseFloat(data.amount_spent) / 100 : null,
              spendCap:    data.spend_cap    != null ? parseFloat(data.spend_cap)    / 100 : null,
              isPrepay:    data.is_prepay_account ?? null,
            }
          }
        } catch {}
      })
    )
    setLiveBalances(prev => ({ ...prev, ...results }))
    setBalanceFetchedAt(new Date())
    setLoadingBalances(false)
  }

  function loadAllData() {
    const bust = `?t=${Date.now()}`
    const safeJson = (url, fallback) =>
      fetch(url).then(r => r.ok ? r.json() : fallback).catch(() => fallback)
    return Promise.all([
      safeJson('/all_campaigns.json'      + bust, []),
      safeJson('/campaigns_by_period.json'+ bust, {}),
      safeJson('/daily_data.json'         + bust, {}),
      safeJson('/daily_campaigns.json'    + bust, {}),
      safeJson('/ads_by_period.json'      + bust, {}),
      safeJson('/last_update.json'        + bust, null),
      safeJson('/accounts.json'           + bust, []),
    ]).then(([all, period, daily, dailyCamp, ads, upd, accs]) => {
      setAllTime(all)
      setByPeriod(period)
      setDailyData(daily)
      setDailyCampaigns(dailyCamp)
      setAdsByPeriod(ads)
      if (upd?.updatedAt) setLastUpdate(new Date(upd.updatedAt))
      if (Array.isArray(accs)) setLinkedAccounts(accs)
    })
  }

  useEffect(() => {
    loadAllData().catch(() => {}).finally(() => setLoading(false))
  }, [])

  // Refresh balance every time the user opens the campaigns tab (respects 90s cooldown)
  useEffect(() => {
    if (tab === 'campaigns' && linkedAccounts.length > 0) {
      fetchLiveBalances(linkedAccounts)
    }
  }, [tab, linkedAccounts])

  async function handleRefresh() {
    setRefreshing(true)
    setRefreshLog([])
    setShowRefreshLog(true)

    const emit  = msg => setRefreshLog(prev => [...prev, msg])
    const API   = 'https://graph.facebook.com/v21.0'
    const PERIODS = ['last_7d', 'last_14d', 'last_30d', 'last_90d']
    const INS_FIELDS = 'campaign_id,campaign_name,impressions,clicks,spend,reach,frequency,ctr,cpc,cpm,cpp,actions,cost_per_action_type,unique_clicks,unique_ctr'
    const ATT = `&action_attribution_windows=['7d_click','1d_view']`

    async function apiFetch(url) {
      const r = await fetch(url)
      const d = await r.json()
      if (d.error) throw new Error(d.error.message)
      return d
    }

    function parseMsgs(actions) {
      return parseInt((actions||[]).find(a=>a.action_type==='onsite_conversion.messaging_conversation_started_7d')?.value||0)
    }
    function parseLeads(actions) {
      return parseInt((actions||[]).find(a=>a.action_type==='onsite_conversion.messaging_conversation_started_7d')?.value||0)
    }

    try {
      // ── 0. Contas ────────────────────────────────────────────────
      emit('Buscando contas de anúncios…')
      const accsMap = {}

      // Follows paging.next until all pages are consumed
      async function fetchAllPages(url) {
        const all = []
        let next = url
        while (next) {
          const d = await apiFetch(next)
          ;(d.data || []).forEach(x => all.push(x))
          next = d.paging?.next || null
        }
        return all
      }

      function addAcc(a) {
        const id = a.id.startsWith('act_') ? a.id : `act_${a.id}`
        if (!accsMap[id]) accsMap[id] = {
          id, name: a.name, currency: a.currency||'BRL',
          status: a.account_status, bm: a.business?.name?.trim() || 'Pessoal',
          isPrepay:    a.is_prepay_account ?? null,
          balance:     a.balance      != null ? parseFloat(a.balance)      / 100 : null,
          amountSpent: a.amount_spent != null ? parseFloat(a.amount_spent) / 100 : null,
          spendCap:    a.spend_cap    != null ? parseFloat(a.spend_cap)    / 100 : null,
        }
      }

      // Todas as contas de anúncio visíveis ao token — o campo `business` já traz o BM dono de cada conta,
      // então não depende de me/businesses (que não retorna nada pra tokens de System User).
      const ACC_FIELDS = 'id,name,currency,account_status,balance,amount_spent,spend_cap,is_prepay_account,business'
      // account_statuses: 1=ativa 2=desabilitada 3=débito pendente 7=revisão de risco 8=liquidação pendente 9=período de carência
      const ALL_STATUSES = `&account_statuses=[1,2,3,7,8,9]`
      const rawAccs = await fetchAllPages(`${API}/me/adaccounts?fields=${ACC_FIELDS}${ALL_STATUSES}&limit=500&access_token=${META_TOKEN}`)
      rawAccs.forEach(a => addAcc(a))
      const bmNames = new Set(Object.values(accsMap).map(a => a.bm))
      emit(`  ✓ ${rawAccs.length} conta(s) em ${bmNames.size} portfólio(s): ${[...bmNames].join(', ')}`)

      const allAccs    = Object.values(accsMap)
      const activeAccs = allAccs.filter(a => a.status !== 2)
      setLinkedAccounts(allAccs)
      setLiveBalances(Object.fromEntries(allAccs.map(a => [a.id, { balance: a.balance, amountSpent: a.amountSpent, spendCap: a.spendCap }])))
      emit(`  ✅ ${allAccs.length} conta(s) total | ${activeAccs.length} ativa(s) em ${bmNames.size} portfólio(s)`)

      // ── 1–6. Todos os dados em paralelo por conta ────────────────
      const CAMP_F = 'campaign_id,campaign_name,actions,spend,impressions,clicks,ctr,cpc'
      const AD_F   = 'ad_id,ad_name,campaign_id,campaign_name,impressions,clicks,spend,ctr,cpc,actions'

      const allCampaigns = []
      const newByPeriod  = Object.fromEntries(PERIODS.map(p => [p, []]))
      const dailyRows    = Object.fromEntries(PERIODS.map(p => [p, []]))
      const byCampDate   = {}
      const newAds       = Object.fromEntries(PERIODS.map(p => [p, []]))

      let done = 0
      emit(`Buscando dados de ${activeAccs.length} conta(s) em paralelo…`)

      async function processAcc(acc) {
        // Paginação automática + retry em falha transitória
        const safeAll = async (startUrl) => {
          const all = []
          let next = startUrl
          while (next) {
            let d = null
            for (let attempt = 0; attempt < 2 && !d; attempt++) {
              try { d = await apiFetch(next) }
              catch { if (attempt === 0) await new Promise(r => setTimeout(r, 2500)) }
            }
            if (!d) break
            ;(d.data || []).forEach(x => all.push(x))
            next = d.paging?.next || null
            if (all.length > 5000) break
          }
          return { data: all }
        }
        const [statusD, histD, ...rest] = await Promise.all([
          safeAll(`${API}/${acc.id}/campaigns?fields=id,status,objective,daily_budget,lifetime_budget&limit=500&access_token=${META_TOKEN}`),
          safeAll(`${API}/${acc.id}/insights?fields=${INS_FIELDS}&date_preset=maximum&level=campaign&limit=500${ATT}&access_token=${META_TOKEN}`),
          ...PERIODS.flatMap(p => [
            safeAll(`${API}/${acc.id}/insights?fields=${INS_FIELDS}&date_preset=${p}&level=campaign&limit=500${ATT}&access_token=${META_TOKEN}`),
            safeAll(`${API}/${acc.id}/insights?fields=actions,spend,impressions&date_preset=${p}&time_increment=1&level=account&limit=200${ATT}&access_token=${META_TOKEN}`),
            safeAll(`${API}/${acc.id}/insights?fields=${AD_F}&date_preset=${p}&level=ad&limit=500${ATT}&access_token=${META_TOKEN}`),
          ]),
          safeAll(`${API}/${acc.id}/insights?fields=${CAMP_F}&date_preset=last_30d&time_increment=1&level=campaign&limit=500&action_attribution_windows=['1d_click','1d_view']&access_token=${META_TOKEN}`),
        ])

        const accStatus = {}
        ;(statusD.data||[]).forEach(c => {
          accStatus[c.id] = { status:c.status, objective:c.objective, daily_budget:c.daily_budget||null }
        })

        const campCount = (histD.data||[]).length
        ;(histD.data||[]).forEach(c => {
          const info = accStatus[c.campaign_id]
          allCampaigns.push({ ...c, account_id:acc.id, account_name:acc.name, currency:acc.currency,
            status:info?.status||'UNKNOWN', objective:info?.objective||null, daily_budget:info?.daily_budget||null })
        })

        PERIODS.forEach((p, pi) => {
          const periodD = rest[pi * 3]
          const dailyD  = rest[pi * 3 + 1]
          const adsD    = rest[pi * 3 + 2]

          ;(periodD.data||[]).forEach(c => {
            const info = accStatus[c.campaign_id]
            newByPeriod[p].push({ ...c, account_id:acc.id, account_name:acc.name, currency:acc.currency,
              status:info?.status||'UNKNOWN', objective:info?.objective||null })
          })
          ;(dailyD.data||[]).forEach(row => {
            dailyRows[p].push({ date:row.date_start, account_name:acc.name,
              msgs:parseMsgs(row.actions), spend:parseFloat(row.spend||0), impressions:parseInt(row.impressions||0) })
          })
          ;(adsD.data||[]).forEach(a => {
            newAds[p].push({
              ad_id:a.ad_id, ad_name:a.ad_name, campaign_id:a.campaign_id, campaign_name:a.campaign_name,
              account_name:acc.name, impressions:parseInt(a.impressions||0), clicks:parseInt(a.clicks||0),
              spend:parseFloat(a.spend||0), ctr:parseFloat(a.ctr||0), cpc:parseFloat(a.cpc||0),
              msgs:parseMsgs(a.actions),
              leads: parseMsgs(a.actions),
            })
          })
        })

        const campDayD = rest[PERIODS.length * 3]
        ;(campDayD.data||[]).forEach(row => {
          if (!byCampDate[row.date_start]) byCampDate[row.date_start] = []
          byCampDate[row.date_start].push({
            campaign_id:row.campaign_id, campaign_name:row.campaign_name,
            account_name:acc.name, currency:acc.currency,
            msgs:parseMsgs(row.actions), leads:parseMsgs(row.actions),
            spend:parseFloat(row.spend||0), impressions:parseInt(row.impressions||0),
            clicks:parseInt(row.clicks||0), ctr:parseFloat(row.ctr||0), cpc:parseFloat(row.cpc||0),
          })
        })

        done++
        emit(`  ✓ ${acc.name} — ${campCount} campanhas (${done}/${activeAccs.length})`)
      }

      const CONCURRENCY = 5
      for (let i = 0; i < activeAccs.length; i += CONCURRENCY) {
        await Promise.all(activeAccs.slice(i, i + CONCURRENCY).map(processAcc))
      }

      for (const p of PERIODS) dailyRows[p].sort((a,b) => a.date.localeCompare(b.date))
      for (const d of Object.keys(byCampDate)) byCampDate[d].sort((a,b) => b.msgs-a.msgs)

      setAllTime(allCampaigns)
      setByPeriod(newByPeriod)
      setDailyData(dailyRows)
      setDailyCampaigns(byCampDate)
      setAdsByPeriod(newAds)

      setLastUpdate(new Date())
      emit('✅ Todos os dados atualizados em tempo real!')
      // Re-fetch balance from direct endpoint to override list-endpoint values (may differ)
      fetchLiveBalances(allAccs, true)
      emit('🤖 Iniciando análise IA das campanhas ativas…')
      analyzeAllCampaigns()

    } catch (err) {
      emit('❌ Erro: ' + err.message)
    } finally {
      setRefreshing(false)
    }
  }

  const accounts = useMemo(() => {
    const s = new Set([
      ...allTime.map(c => c.account_name),
      ...linkedAccounts.map(a => a.name),
    ])
    const sorted = [...s].sort((a, b) =>
      acctSortKey(a).localeCompare(acctSortKey(b), 'pt-BR')
    )
    return ['all', ...sorted]
  }, [allTime, linkedAccounts])

  const filtered = useMemo(() => {
    const source = campPeriod === 'all'
      ? allTime
      : (byPeriod[campPeriod] || [])
    let list = source.filter(c => parseFloat(c.spend||0) > 0)
    if (accFilter !== 'all') list = list.filter(c => c.account_name === accFilter)
    if (search) list = list.filter(c => c.campaign_name?.toLowerCase().includes(search.toLowerCase()))
    list.sort((a,b) => {
      const sortFn = (x) => sortBy === 'leads' ? countLeads(x) : parseFloat(x[sortBy]||0)
      return sortDir === 'desc' ? sortFn(b)-sortFn(a) : sortFn(a)-sortFn(b)
    })
    return list
  }, [allTime, byPeriod, campPeriod, accFilter, search, sortBy, sortDir])

  const totals = useMemo(() => aggregate(filtered), [filtered])

  const byAccount = useMemo(() => {
    const m = {}
    filtered.forEach(c => {
      const a = c.account_name
      if (!m[a]) m[a] = { name:a, spend:0, leads:0, clicks:0, imps:0, reach:0, camps:0 }
      m[a].spend  += parseFloat(c.spend||0)
      m[a].leads  += countLeads(c)
      m[a].clicks += parseInt(c.clicks||0)
      m[a].imps   += parseInt(c.impressions||0)
      m[a].reach  += parseInt(c.reach||0)
      m[a].camps++
    })
    return Object.values(m).sort((a,b)=>b.spend-a.spend)
  }, [filtered])

  const topBySpend = useMemo(() =>
    [...filtered].sort((a,b)=>parseFloat(b.spend||0)-parseFloat(a.spend||0)).slice(0,10).map(c=>({
      name: c.campaign_name?.slice(0,30)+(c.campaign_name?.length>30?'…':''),
      Gasto: parseFloat(parseFloat(c.spend||0).toFixed(2)),
      CPM:   parseFloat(parseFloat(c.cpm||0).toFixed(2)),
    })), [filtered])

  const topByCTR = useMemo(() =>
    [...filtered].filter(c=>parseInt(c.impressions||0)>2000)
      .sort((a,b)=>parseFloat(b.ctr||0)-parseFloat(a.ctr||0)).slice(0,10).map(c=>({
        name: c.campaign_name?.slice(0,30)+(c.campaign_name?.length>30?'…':''),
        CTR: parseFloat(parseFloat(c.ctr||0).toFixed(2)),
      })), [filtered])

  // ── Visão Geral: dados independentes do filtro de período das Campanhas ──────
  const overviewFiltered = useMemo(() => {
    const source = overviewPeriod === 'all'
      ? allTime
      : (byPeriod[overviewPeriod] || [])
    let list = source.filter(c => parseFloat(c.spend||0) > 0)
    if (accFilter !== 'all') list = list.filter(c => c.account_name === accFilter)
    return list
  }, [allTime, byPeriod, overviewPeriod, accFilter])

  const overviewTotals = useMemo(() => aggregate(overviewFiltered), [overviewFiltered])

  const overviewByAccount = useMemo(() => {
    const m = {}
    overviewFiltered.forEach(c => {
      const a = c.account_name
      if (!m[a]) m[a] = { name:a, spend:0, leads:0, clicks:0, imps:0, reach:0, camps:0 }
      m[a].spend  += parseFloat(c.spend||0)
      m[a].leads  += countLeads(c)
      m[a].clicks += parseInt(c.clicks||0)
      m[a].imps   += parseInt(c.impressions||0)
      m[a].reach  += parseInt(c.reach||0)
      m[a].camps++
    })
    return Object.values(m).sort((a,b)=>b.spend-a.spend)
  }, [overviewFiltered])

  const dailySpendData = useMemo(() => {
    const rows = (dailyData['last_30d'] || [])
      .filter(r => accFilter === 'all' || r.account_name === accFilter)
    const byDate = {}
    for (const r of rows) {
      if (!byDate[r.date]) byDate[r.date] = { date: r.date, Gasto: 0 }
      byDate[r.date].Gasto += r.spend
    }
    return Object.values(byDate)
      .sort((a,b) => a.date.localeCompare(b.date))
      .map(d => ({ ...d, date: d.date.slice(5), Gasto: parseFloat(d.Gasto.toFixed(2)) }))
  }, [dailyData, accFilter])

  const spendByPeriod = useMemo(() => {
    return byAccount.map(acc => {
      const get7  = (byPeriod['last_7d']  || []).filter(c => c.account_name === acc.name).reduce((s,c) => s + parseFloat(c.spend||0), 0)
      const get30 = (byPeriod['last_30d'] || []).filter(c => c.account_name === acc.name).reduce((s,c) => s + parseFloat(c.spend||0), 0)
      const get90 = (byPeriod['last_90d'] || []).filter(c => c.account_name === acc.name).reduce((s,c) => s + parseFloat(c.spend||0), 0)
      return {
        name: acc.name.length > 18 ? acc.name.slice(0, 18) + '…' : acc.name,
        '7 dias':  parseFloat(get7.toFixed(2)),
        '30 dias': parseFloat(get30.toFixed(2)),
        '90 dias': parseFloat(get90.toFixed(2)),
      }
    })
  }, [byAccount, byPeriod])

  const accountBalances = useMemo(() => {
    const source = accFilter === 'all'
      ? linkedAccounts
      : linkedAccounts.filter(a => a.name === accFilter)
    return source
      .map(a => {
        const live = liveBalances[a.id] || {}
        return {
          ...a,
          balance:     live.balance     ?? a.balance     ?? null,
          amountSpent: live.amountSpent ?? a.amountSpent ?? null,
          spendCap:    live.spendCap    ?? a.spendCap    ?? null,
          isPrepay:    live.isPrepay    ?? a.isPrepay    ?? null,
        }
      })
  }, [linkedAccounts, accFilter, liveBalances])

  const accBalById = useMemo(() => Object.fromEntries(accountBalances.map(a => [a.id, a])), [accountBalances])

  function toggleSort(col) {
    if (sortBy === col) setSortDir(d => d==='desc'?'asc':'desc')
    else { setSortBy(col); setSortDir('desc') }
  }

  async function pauseCampaign(campaignId, e) {
    e.stopPropagation()
    if (!window.confirm('Pausar esta campanha no Meta Ads?')) return
    setPausingId(campaignId)
    try {
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${campaignId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'PAUSED', access_token: META_TOKEN }),
        }
      )
      const json = await res.json()
      if (json.success || json.id) {
        setPausedIds(prev => ({ ...prev, [campaignId]: true }))
      } else {
        alert('Erro ao pausar: ' + (json.error?.message || JSON.stringify(json)))
      }
    } catch (err) {
      alert('Erro de rede: ' + err.message)
    } finally {
      setPausingId(null)
    }
  }

  async function getAiSuggestion(c, e) {
    e.stopPropagation()
    const id = c.campaign_id
    if (aiSuggestions[id]) { setAiTarget(id); return }
    setAiLoading(id)
    setAiTarget(id)

    const leads = countLeads(c)
    const spend = parseFloat(c.spend || 0)
    const cpl   = leads > 0 ? (spend / leads).toFixed(2) : null
    const c7    = (byPeriod['last_7d']  || []).find(x => x.campaign_id === id)
    const c30   = (byPeriod['last_30d'] || []).find(x => x.campaign_id === id)

    const prompt = `Você é especialista sênior em tráfego pago Meta Ads focado em resultados para PMEs brasileiras.

Analise esta campanha ativa com dados históricos e de tendência. Identifique o problema principal e dê 2–3 ações concretas e prioritizadas. Seja direto. Responda em português.

CAMPANHA: ${c.campaign_name}
Conta: ${c.account_name} | Objetivo: ${c.objective || '?'}

MÉTRICAS HISTÓRICAS (máximo):
- Gasto: R$${spend.toFixed(2)} | Impressões: ${parseInt(c.impressions||0).toLocaleString('pt-BR')}
- CTR: ${parseFloat(c.ctr||0).toFixed(2)}% | CPC: R$${parseFloat(c.cpc||0).toFixed(2)} | CPM: R$${parseFloat(c.cpm||0).toFixed(2)}
- Frequência: ${parseFloat(c.frequency||0).toFixed(1)}x | Alcance: ${parseInt(c.reach||0).toLocaleString('pt-BR')}
- Leads/Conversas: ${leads} | CPL: ${cpl ? 'R$'+cpl : '—'}

ÚLTIMOS 7 DIAS:
- Gasto: R$${parseFloat(c7?.spend||0).toFixed(2)} | CTR: ${parseFloat(c7?.ctr||0).toFixed(2)}% | Leads: ${c7 ? countLeads(c7) : '—'}

ÚLTIMOS 30 DIAS:
- Gasto: R$${parseFloat(c30?.spend||0).toFixed(2)} | CTR: ${parseFloat(c30?.ctr||0).toFixed(2)}% | Leads: ${c30 ? countLeads(c30) : '—'}

BENCHMARKS (Brasil): CTR bom >1.5% | CPM saudável R$15–30 | Frequência ideal 1.5–2.5x | CPC eficiente <R$1.50

Responda com:
1. Diagnóstico em 1 frase
2. Ações prioritizadas (máx. 3), com justificativa nos dados`

    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': ANTHROPIC_KEY,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-6',
          max_tokens: 700,
          stream: true,
          messages: [{ role: 'user', content: prompt }],
        }),
      })
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      let accumulated = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const lines = buf.split('\n'); buf = lines.pop()
        for (const line of lines) {
          if (!line.startsWith('data:')) continue
          try {
            const ev = JSON.parse(line.slice(5).trim())
            if (ev.type === 'content_block_delta' && ev.delta?.text) {
              accumulated += ev.delta.text
              setAiSuggestions(prev => ({ ...prev, [id]: accumulated }))
            }
          } catch {}
        }
      }
    } catch (err) {
      setAiSuggestions(prev => ({ ...prev, [id]: 'Erro: ' + err.message }))
    } finally {
      setAiLoading(null)
    }
  }

  async function analyzeAllCampaigns() {
    if (!ANTHROPIC_KEY) { alert('Configure VITE_ANTHROPIC_KEY no arquivo .env'); return }
    setAnalyzing(true)
    setAiAnalysis('')

    const source = campPeriod !== 'all' ? (byPeriod[campPeriod] || []) : allTime
    const active = source.filter(c =>
      c.status === 'ACTIVE' &&
      !pausedIds[c.campaign_id] &&
      (recAccFilter === 'all' || c.account_name === recAccFilter)
    )

    if (active.length === 0) {
      setAiAnalysis('Nenhuma campanha ativa encontrada para a conta selecionada.')
      setAnalyzing(false)
      return
    }

    const campData = active.map(c => {
      const id    = c.campaign_id
      const c7    = (byPeriod['last_7d']  || []).find(x => x.campaign_id === id)
      const c30   = (byPeriod['last_30d'] || []).find(x => x.campaign_id === id)
      const leads = countLeads(c)
      const spend = parseFloat(c.spend || 0)
      return {
        campanha:    c.campaign_name,
        conta:       c.account_name,
        objetivo:    c.objective || '?',
        gasto_total: `R$${spend.toFixed(2)}`,
        gasto_7d:    c7  ? `R$${parseFloat(c7.spend||0).toFixed(2)}`  : '—',
        gasto_30d:   c30 ? `R$${parseFloat(c30.spend||0).toFixed(2)}` : '—',
        leads_total: leads,
        leads_7d:    c7  ? countLeads(c7)  : '—',
        leads_30d:   c30 ? countLeads(c30) : '—',
        cpl:         leads > 0 ? `R$${(spend/leads).toFixed(2)}` : '—',
        ctr_total:   `${parseFloat(c.ctr||0).toFixed(2)}%`,
        ctr_7d:      c7  ? `${parseFloat(c7.ctr||0).toFixed(2)}%` : '—',
        cpc:         `R$${parseFloat(c.cpc||0).toFixed(2)}`,
        cpm:         `R$${parseFloat(c.cpm||0).toFixed(2)}`,
        frequencia:  `${parseFloat(c.frequency||0).toFixed(1)}x`,
        impressoes:  parseInt(c.impressions||0).toLocaleString('pt-BR'),
        alcance:     parseInt(c.reach||0).toLocaleString('pt-BR'),
      }
    })

    const accSummary = {}
    active.forEach(c => {
      const acc = c.account_name
      if (!accSummary[acc]) accSummary[acc] = { campanhas:0, gasto:0, leads:0 }
      accSummary[acc].campanhas++
      accSummary[acc].gasto  += parseFloat(c.spend||0)
      accSummary[acc].leads  += countLeads(c)
    })

    const prompt = `Você é um especialista sênior em tráfego pago Meta Ads com foco em PMEs brasileiras. Faça uma análise estratégica completa das ${active.length} campanhas ativas abaixo.

CAMPANHAS ATIVAS (dados históricos + últimos 7d e 30d):
${JSON.stringify(campData, null, 2)}

RESUMO POR CLIENTE/CONTA:
${Object.entries(accSummary).map(([acc, s]) =>
  `${acc}: ${s.campanhas} campanha(s) | Gasto total: R$${s.gasto.toFixed(2)} | Leads: ${s.leads} | CPL médio: ${s.leads>0?'R$'+(s.gasto/s.leads).toFixed(2):'—'}`
).join('\n')}

BENCHMARKS META ADS (Brasil, 2024):
- CTR: excelente >2% | bom 1–2% | fraco <0.5%
- CPM: ótimo <R$15 | normal R$15–30 | alto >R$50
- Frequência: ideal 1.5–2.5 | começa a saturar >3 | crítico >4
- CPC: eficiente <R$1.50 | ok R$1.50–5 | caro >R$5
- CPL: referência varia por nicho — compare entre campanhas do mesmo cliente

Analise criticamente e responda em português com esta estrutura exata:

## 🚨 AÇÕES IMEDIATAS (fazer hoje)
[Liste 3 ações concretas, do maior para menor impacto, citando campanha e conta específica. Justifique com o dado que levou à decisão.]

## 📈 CAMPANHAS PARA ESCALAR
[Quais têm melhor ROI/CPL e deveriam ter budget aumentado agora. Quanto % sugerir e por quê.]

## ⚠️ CAMPANHAS EM RISCO
[Quais estão sangrando verba sem resultado. Diagnóstico e ação: pausar, testar criativo, ajustar segmentação etc.]

## 🔍 INSIGHTS OCULTOS
[2–3 padrões não óbvios: comparativos entre contas, tendências de 7d vs histórico, anomalias, sazonalidade detectada nos dados.]

## 📅 PLANO DOS PRÓXIMOS 7 DIAS
[Cronograma de ações: segunda, quarta, sexta ou similar. Específico e executável.]

Seja direto, use os dados reais para justificar cada ponto. Não repita óbvios.`

    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': ANTHROPIC_KEY,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-6',
          max_tokens: 2500,
          stream: true,
          messages: [{ role: 'user', content: prompt }],
        }),
      })
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const lines = buf.split('\n'); buf = lines.pop()
        for (const line of lines) {
          if (!line.startsWith('data:')) continue
          try {
            const ev = JSON.parse(line.slice(5).trim())
            if (ev.type === 'content_block_delta' && ev.delta?.text) {
              setAiAnalysis(prev => prev + ev.delta.text)
            }
          } catch {}
        }
      }
      setAnalysisTime(new Date())
    } catch (err) {
      setAiAnalysis('Erro ao conectar com a IA: ' + err.message)
    } finally {
      setAnalyzing(false)
    }
  }

  const TABS = [
    { id:'overview',        label:'Visão Geral' },
    { id:'campaigns',       label:`Campanhas (${filtered.length})` },
    { id:'charts',          label:'Gráficos' },
    { id:'recommendations', label:'Recomendações' },
    { id:'reports',         label:'📄 Relatórios' },
  ]

  if (loading) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', flexDirection:'column', gap:16 }}>
      <div style={{ width:44, height:44, border:'4px solid #334155', borderTop:'4px solid #9333ea', borderRadius:'50%', animation:'spin 1s linear infinite' }}/>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <p style={{ color:'#94a3b8' }}>Carregando dados…</p>
    </div>
  )

  if (!loggedUser) return <LoginScreen onLogin={u => setLoggedUser(u)} />

  return (
    <div style={{ minHeight:'100vh', background:'#0f1117', color:'#e2e8f0' }}>
      {/* ── Refresh log modal ── */}
      {showRefreshLog && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.75)', zIndex:100,
          display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}
          onClick={() => !refreshing && setShowRefreshLog(false)}>
          <div style={{ background:'#1e2130', borderRadius:16, padding:28, width:'100%', maxWidth:520,
            border:'1px solid #334155', boxShadow:'0 0 40px rgba(0,0,0,0.5)' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:18 }}>
              <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                {refreshing
                  ? <div style={{ width:18, height:18, border:'2px solid #334155', borderTop:'2px solid #9333ea',
                      borderRadius:'50%', animation:'spin 0.8s linear infinite', flexShrink:0 }} />
                  : <span style={{ fontSize:18 }}>✅</span>
                }
                <h3 style={{ fontSize:15, fontWeight:700, color:'#f1f5f9' }}>
                  {refreshing ? 'Atualizando dados…' : 'Atualização concluída'}
                </h3>
              </div>
              {!refreshing && (
                <button onClick={() => setShowRefreshLog(false)}
                  style={{ background:'none', border:'none', color:'#64748b', fontSize:20, cursor:'pointer', lineHeight:1 }}>✕</button>
              )}
            </div>

            {/* Log lines */}
            <div style={{ background:'#0f1117', borderRadius:10, padding:'14px 16px', maxHeight:280,
              overflowY:'auto', fontFamily:'monospace', fontSize:12, display:'flex', flexDirection:'column', gap:4 }}>
              {refreshLog.length === 0
                ? <span style={{ color:'#64748b' }}>Conectando à API Meta…</span>
                : refreshLog.map((line, i) => (
                  <span key={i} style={{ color: line.startsWith('✅') ? '#4ade80' : line.startsWith('❌') ? '#f87171' : line.startsWith('  ✓') ? '#9333ea' : '#94a3b8' }}>
                    {line}
                  </span>
                ))
              }
              {refreshing && (
                <span style={{ color:'#64748b', animation:'pulse 1s ease infinite' }}>▌</span>
              )}
            </div>

            {!refreshing && (
              <p style={{ fontSize:12, color:'#64748b', marginTop:14, textAlign:'center' }}>
                Clique fora ou em ✕ para fechar
              </p>
            )}
          </div>
        </div>
      )}

      {/* ── Modal: Contas vinculadas ── */}
      {showAccounts && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.75)', zIndex:100,
          display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}
          onClick={() => setShowAccounts(false)}>
          <div style={{ background:'#1e2130', borderRadius:16, padding:28, width:'100%', maxWidth:560,
            border:'1px solid #334155', boxShadow:'0 0 40px rgba(0,0,0,0.5)' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:20 }}>
              <h3 style={{ fontSize:16, fontWeight:700, color:'#f1f5f9' }}>
                🏢 Contas de Anúncios Vinculadas
              </h3>
              <button onClick={() => setShowAccounts(false)}
                style={{ background:'none', border:'none', color:'#64748b', fontSize:20, cursor:'pointer', lineHeight:1 }}>✕</button>
            </div>

            {linkedAccounts.length === 0 ? (
              <p style={{ color:'#64748b', fontSize:13 }}>
                Nenhuma conta carregada ainda. Clique em <strong style={{ color:'#d8b4fe' }}>Atualizar dados</strong> para buscar as contas de todas as BMs vinculadas.
              </p>
            ) : (() => {
              const byBm = linkedAccounts.reduce((m, a) => {
                const bm = a.bm || 'Pessoal'
                if (!m[bm]) m[bm] = []
                m[bm].push(a)
                return m
              }, {})
              return (
                <>
                  <p style={{ fontSize:12, color:'#64748b', marginBottom:14 }}>
                    {linkedAccounts.length} conta(s) em {Object.keys(byBm).length} portfólio(s). Novas contas aparecem automaticamente ao atualizar.
                  </p>
                  <div style={{ display:'flex', flexDirection:'column', gap:16, maxHeight:460, overflowY:'auto' }}>
                    {Object.entries(byBm).map(([bmName, accs]) => (
                      <div key={bmName}>
                        <div style={{ fontSize:11, fontWeight:700, color:'#9333ea', textTransform:'uppercase',
                          letterSpacing:1, marginBottom:6, paddingBottom:4, borderBottom:'1px solid #1e2130' }}>
                          🏢 {bmName} ({accs.length})
                        </div>
                        <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                          {accs.map(acc => {
                            const isActive = acc.status === 1
                            return (
                              <div key={acc.id} style={{ display:'flex', alignItems:'center', gap:12,
                                background:'#0f1117', borderRadius:10, padding:'10px 14px',
                                border:`1px solid ${isActive ? '#1e3a2f' : '#2d2020'}` }}>
                                <div style={{ width:7, height:7, borderRadius:'50%', flexShrink:0,
                                  background: isActive ? '#4ade80' : '#f87171' }} />
                                <div style={{ flex:1, minWidth:0 }}>
                                  <div style={{ fontSize:13, fontWeight:600, color:'#f1f5f9', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{acc.name}</div>
                                  <div style={{ fontSize:10, color:'#64748b', marginTop:1 }}>{acc.id} · {acc.currency}</div>
                                </div>
                                <div style={{ fontSize:11, fontWeight:600, flexShrink:0,
                                  color: isActive ? '#4ade80' : '#f87171',
                                  background: isActive ? 'rgba(74,222,128,0.1)' : 'rgba(248,113,113,0.1)',
                                  borderRadius:6, padding:'3px 8px' }}>
                                  {isActive ? 'Ativa' : 'Inativa'}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )
            })()}

            <p style={{ fontSize:11, color:'#475569', marginTop:16, textAlign:'center' }}>
              Para vincular uma nova conta, conceda acesso ao token no Meta Business Suite e clique em "Atualizar dados".
            </p>
          </div>
        </div>
      )}

      {/* ── Header ── */}
      <div style={{ background:'#1e2130', borderBottom:'1px solid #2d3748',
        padding:'10px 24px', display:'grid', gridTemplateColumns:'1fr auto 1fr', alignItems:'center', gap:12 }}>

        {/* Left: logo */}
        <div style={{ display:'flex', alignItems:'center' }}>
          <img
            src="/logo.png"
            alt="Logo"
            style={{ height:48, width:'auto', maxWidth:160, objectFit:'contain', display:'block' }}
            onError={e => { e.target.style.display='none' }}
          />
        </div>

        {/* Center: title + stats — genuinamente centralizado */}
        <div style={{ textAlign:'center' }}>
          <h1 style={{ fontSize:17, fontWeight:700, color:'#f1f5f9', margin:0, lineHeight:1.3, whiteSpace:'nowrap' }}>
            Meta Ads Dashboard
          </h1>
          <p style={{ fontSize:11, color:'#64748b', margin:0, marginTop:2 }}>
            {allTime.filter(c=>parseFloat(c.spend||0)>0).length} campanhas
            {lastUpdate && <> · Atualizado {lastUpdate.toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</>}
            {linkedAccounts.length > 0 && <> · {linkedAccounts.length} contas</>}
          </p>
        </div>

        {/* Right: actions */}
        <div style={{ display:'flex', gap:8, alignItems:'center', justifyContent:'flex-end' }}>
          <button
            onClick={() => setShowAccounts(true)}
            title="Ver contas de anúncios vinculadas"
            style={{
              display:'flex', alignItems:'center', gap:6,
              background:'#131720', border:'1px solid #334155',
              color:'#94a3b8', borderRadius:8, padding:'6px 12px',
              cursor:'pointer', fontSize:12, fontWeight:600,
            }}>
            🏢 Contas
          </button>

          <button
            onClick={handleRefresh}
            disabled={refreshing}
            title="Buscar dados atualizados da Meta API"
            style={{
              display:'flex', alignItems:'center', gap:6,
              background:'#131720',
              border:`1px solid ${refreshing ? '#334155' : '#9333ea'}`,
              color: refreshing ? '#64748b' : '#d8b4fe',
              borderRadius:8, padding:'6px 14px', cursor: refreshing ? 'not-allowed' : 'pointer',
              fontSize:12, fontWeight:600, transition:'all 0.2s',
            }}>
            <span style={{ display:'inline-block', animation: refreshing ? 'spin 0.8s linear infinite' : 'none' }}>↻</span>
            {refreshing ? 'Atualizando…' : 'Atualizar dados'}
          </button>

          <AccountPicker
            value={accFilter}
            onChange={v => setAccFilter(v)}
            accounts={accounts}
          />

          <button
            onClick={() => setLoggedUser(null)}
            title="Sair"
            style={{
              display:'flex', alignItems:'center', gap:5,
              background:'#131720', border:'1px solid #334155',
              color:'#94a3b8', borderRadius:8, padding:'6px 12px',
              cursor:'pointer', fontSize:12, fontWeight:500,
            }}>
            ⏻ Sair
          </button>
        </div>
      </div>

      {/* ── Tabs ── */}
      <div style={{ background:'#1a1f2e', borderBottom:'1px solid #2d3748', padding:'0 32px', display:'flex', gap:2 }}>
        {TABS.map(t=>(
          <button key={t.id} onClick={()=>setTab(t.id)} style={{
            padding:'13px 18px', background:'none', border:'none', cursor:'pointer', fontSize:13, fontWeight:500,
            color: tab===t.id?'#9333ea':'#94a3b8',
            borderBottom: tab===t.id?'2px solid #9333ea':'2px solid transparent',
            transition:'all 0.15s'
          }}>{t.label}</button>
        ))}
      </div>

      <div style={{ padding:'28px 32px', maxWidth:1600, margin:'0 auto' }}>

        {/* ══ OVERVIEW ══ */}
        {tab==='overview' && (
          <div style={{ display:'flex', flexDirection:'column', gap:28 }}>

            {/* Period selector — independente da aba Campanhas */}
            <div style={{ display:'flex', alignItems:'center', gap:10 }}>
              <span style={{ fontSize:12, color:'#64748b', fontWeight:500 }}>Período:</span>
              <div style={{ display:'flex', gap:1, background:'#1e2130', borderRadius:8, padding:3 }}>
                {[['all','Todo período'],['last_7d','7 dias'],['last_14d','14 dias'],['last_30d','30 dias'],['last_90d','90 dias']].map(([v,l])=>(
                  <button key={v} onClick={()=>setOverviewPeriod(v)} style={{
                    padding:'6px 14px', borderRadius:6, border:'none', cursor:'pointer', fontSize:12, fontWeight:500,
                    background: overviewPeriod===v ? '#9333ea' : 'transparent',
                    color: overviewPeriod===v ? '#fff' : '#94a3b8', transition:'all 0.15s'
                  }}>{l}</button>
                ))}
              </div>
            </div>

            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(200px,1fr))', gap:14 }}>
              <Kpi label="Gasto Total"        value={fmtR$(overviewTotals.spend)}                color="#9333ea"/>
              <Kpi label="Impressões"         value={overviewTotals.imps.toLocaleString('pt-BR')} color="#a855f7"/>
              <Kpi label="Cliques"            value={overviewTotals.clicks.toLocaleString('pt-BR')} color="#ec4899"/>
              <Kpi label="Alcance"            value={overviewTotals.reach.toLocaleString('pt-BR')} color="#f59e0b"/>
              <Kpi label="Conversas"           value={overviewTotals.leads.toLocaleString('pt-BR')} color="#10b981"/>
              <Kpi label="CTR Médio"          value={fmtPct(overviewTotals.ctr)}                   color="#3b82f6"/>
              <Kpi label="CPC Médio"          value={fmtR$(overviewTotals.cpc)}                    color="#f97316"/>
              <Kpi label="CPM Médio"          value={fmtR$(overviewTotals.cpm)}                    color="#a855f7"/>
              <Kpi label="CPL (Custo/Lead)"   value={overviewTotals.cpl?fmtR$(overviewTotals.cpl):'—'} sub={overviewTotals.leads>0?`${overviewTotals.leads} leads`:'sem dados'} color="#14b8a6"/>
            </div>

            <div>
              <h2 style={{ fontSize:15, fontWeight:600, marginBottom:14, color:'#f1f5f9' }}>
                Por Conta
                <span style={{ fontSize:12, color:'#64748b', fontWeight:400, marginLeft:8 }}>
                  {overviewPeriod === 'all' ? '— histórico total' : `— últimos ${({last_7d:'7',last_14d:'14',last_30d:'30',last_90d:'90'}[overviewPeriod])} dias`}
                </span>
              </h2>
              <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                {overviewByAccount.map((a,i) => {
                  const ctr = a.imps > 0 ? a.clicks/a.imps*100 : 0
                  const cpc = a.clicks > 0 ? a.spend/a.clicks : 0
                  const cpl = a.leads > 0 ? a.spend/a.leads : null
                  return (
                    <div key={a.name} style={{ background:'#1e2130', borderRadius:12, padding:'14px 20px',
                      display:'grid', gridTemplateColumns:'2fr 1fr 1fr 1fr 1fr 1fr 1fr', alignItems:'center', gap:12, fontSize:13 }}>
                      <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                        <div style={{ width:9, height:9, borderRadius:'50%', background:COLORS[i%COLORS.length] }}/>
                        <span style={{ fontWeight:600, color:'#f1f5f9' }}>{a.name}</span>
                      </div>
                      <div><span style={{ color:'#64748b', fontSize:11 }}>Gasto</span><br/><strong>{fmtR$(a.spend)}</strong></div>
                      <div><span style={{ color:'#64748b', fontSize:11 }}>Leads</span><br/><strong style={{ color:a.leads>0?'#4ade80':'#64748b' }}>{a.leads||'—'}</strong></div>
                      <div><span style={{ color:'#64748b', fontSize:11 }}>CPL</span><br/><strong>{cpl?fmtR$(cpl):'—'}</strong></div>
                      <div><span style={{ color:'#64748b', fontSize:11 }}>CTR</span><br/><strong style={{ color:ctr>2?'#4ade80':ctr>1?'#fbbf24':'#f87171' }}>{fmtPct(ctr)}</strong></div>
                      <div><span style={{ color:'#64748b', fontSize:11 }}>CPC</span><br/><strong>{fmtR$(cpc)}</strong></div>
                      <div><span style={{ color:'#64748b', fontSize:11 }}>Camps.</span><br/><strong>{a.camps}</strong></div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* ══ CAMPAIGNS ══ */}
        {tab==='campaigns' && (
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>

            {/* Botão atualizar saldo */}
            {linkedAccounts.length > 0 && (
              <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                {loadingBalances ? (
                  <div style={{ display:'flex', alignItems:'center', gap:6, fontSize:11, color:'#64748b' }}>
                    <div style={{ width:10, height:10, border:'2px solid #334155', borderTop:'2px solid #9333ea',
                      borderRadius:'50%', animation:'spin 0.8s linear infinite' }}/>
                    buscando saldos…
                  </div>
                ) : (
                  <button
                    onClick={() => fetchLiveBalances(linkedAccounts, true)}
                    title="Buscar saldo atual agora"
                    style={{ background:'#1a1f2e', border:'1px solid #334155', color:'#64748b',
                      borderRadius:6, padding:'4px 10px', cursor:'pointer', fontSize:11, fontWeight:500 }}>
                    ↻ atualizar saldo
                  </button>
                )}
                {balanceFetchedAt && !loadingBalances && (
                  <span style={{ fontSize:10, color:'#475569' }}>
                    Saldo atualizado às {balanceFetchedAt.toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' })}
                  </span>
                )}
              </div>
            )}

            {/* AI suggestion modal */}
            {aiTarget && (
              <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.7)', zIndex:50,
                display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}
                onClick={()=>setAiTarget(null)}>
                <div style={{ background:'#1e2130', borderRadius:16, padding:28, maxWidth:600, width:'100%',
                  border:'1px solid #4f46e5', boxShadow:'0 0 40px rgba(99,102,241,0.3)' }}
                  onClick={e=>e.stopPropagation()}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
                    <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                      <span style={{ fontSize:20 }}>✨</span>
                      <h3 style={{ fontSize:15, fontWeight:700, color:'#f1f5f9' }}>Sugestão da IA</h3>
                    </div>
                    <button onClick={()=>setAiTarget(null)}
                      style={{ background:'none', border:'none', color:'#64748b', fontSize:20, cursor:'pointer' }}>✕</button>
                  </div>
                  {aiLoading === aiTarget
                    ? (
                      <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:14, padding:'32px 0' }}>
                        <div style={{ width:36, height:36, border:'3px solid #334155', borderTop:'3px solid #9333ea',
                          borderRadius:'50%', animation:'spin 1s linear infinite' }}/>
                        <p style={{ color:'#94a3b8', fontSize:13 }}>Analisando métricas com IA…</p>
                      </div>
                    ) : (
                      <div style={{ color:'#cbd5e1', fontSize:13, lineHeight:1.8, whiteSpace:'pre-wrap' }}>
                        {aiSuggestions[aiTarget] || 'Aguardando…'}
                      </div>
                    )
                  }
                </div>
              </div>
            )}

            {/* Filters row */}
            <div style={{ display:'flex', gap:10, alignItems:'center', flexWrap:'wrap' }}>
              {/* View toggle */}
              <div style={{ display:'flex', gap:1, background:'#1e2130', borderRadius:8, padding:3 }}>
                {[['list','☰ Lista'],['daily','📅 Por Dia']].map(([v,l])=>(
                  <button key={v} onClick={()=>setCampView(v)} style={{
                    padding:'6px 16px', borderRadius:6, border:'none', cursor:'pointer', fontSize:12, fontWeight:600,
                    background: campView===v ? (v==='daily'?'#0f766e':'#9333ea') : 'transparent',
                    color: campView===v ? '#fff' : '#94a3b8', transition:'all 0.15s'
                  }}>{l}</button>
                ))}
              </div>

              {campView === 'list' && <>
                <input placeholder="Buscar campanha…" value={search} onChange={e=>setSearch(e.target.value)}
                  style={{ background:'#1e2130', border:'1px solid #334155', color:'#e2e8f0',
                    borderRadius:8, padding:'8px 14px', fontSize:13, width:240 }}/>

                <div style={{ display:'flex', gap:1, background:'#1e2130', borderRadius:8, padding:3 }}>
                  {[['all','Todo período'],['last_7d','7 dias'],['last_14d','14 dias'],['last_30d','30 dias']].map(([v,l])=>(
                    <button key={v} onClick={()=>setCampPeriod(v)} style={{
                      padding:'6px 12px', borderRadius:6, border:'none', cursor:'pointer', fontSize:12, fontWeight:500,
                      background: campPeriod===v ? '#9333ea' : 'transparent',
                      color: campPeriod===v ? '#fff' : '#94a3b8', transition:'all 0.15s'
                    }}>{l}</button>
                  ))}
                </div>

                <span style={{ fontSize:12, color:'#64748b' }}>
                  {filtered.length} campanha{filtered.length !== 1 ? 's' : ''} ·{' '}
                  <span style={{ color:'#4ade80' }}>{filtered.filter(c=>c.status==='ACTIVE'&&!pausedIds[c.campaign_id]).length} ativas</span>
                </span>
              </>}
            </div>

            {/* Daily view */}
            {campView === 'daily' && (
              <DailyView dailyCampaigns={dailyCampaigns} accFilter={accFilter} />
            )}

            {/* List view */}
            {campView === 'list' && <div style={{ overflowX:'auto' }}>
              <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
                <thead>
                  <tr style={{ background:'#1e2130', borderBottom:'2px solid #334155' }}>
                    {[
                      ['campaign_name','Campanha'],['account_name','Conta'],
                      ['saldo','Saldo'],['spend','Gasto'],['leads','Leads'],
                      ['impressions','Impressões'],['clicks','Cliques'],
                      ['ctr','CTR'],['cpc','CPC'],['cpm','CPM'],['frequency','Frequência'],
                    ].map(([col,label])=>(
                      <th key={col} onClick={()=>toggleSort(col)} style={{
                        padding:'11px 10px', textAlign:'left', cursor:'pointer', whiteSpace:'nowrap',
                        color:sortBy===col?'#9333ea':'#94a3b8', fontWeight:600, userSelect:'none' }}>
                        {label}{sortBy===col?(sortDir==='desc'?' ↓':' ↑'):''}
                      </th>
                    ))}
                    <th style={{ padding:'11px 10px', color:'#94a3b8', fontWeight:600, whiteSpace:'nowrap' }}>Status</th>
                    <th style={{ padding:'11px 10px', color:'#94a3b8', fontWeight:600, whiteSpace:'nowrap' }}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((c,i)=>{
                    const leads       = countLeads(c)
                    const cpl         = leads > 0 ? parseFloat(c.spend||0)/leads : null
                    const recs        = generateRecs(c)
                    const top         = recs[0]
                    const isExp       = expanded === c.campaign_id+i
                    const isActive    = c.status === 'ACTIVE' && !pausedIds[c.campaign_id]
                    const isPausing   = pausingId === c.campaign_id
                    const wasPaused   = pausedIds[c.campaign_id]
                    const hasAi       = !!aiSuggestions[c.campaign_id]
                    return (
                      <React.Fragment key={c.campaign_id+i}>
                        <tr onClick={()=>setExpanded(isExp?null:c.campaign_id+i)}
                          style={{ background:i%2===0?'#13161e':'#1e2130', borderBottom:'1px solid #1a1f2e', cursor:'pointer',
                            opacity: wasPaused ? 0.55 : 1 }}>
                          <td style={{ padding:'9px 10px', maxWidth:240, color:'#f1f5f9', fontWeight:500 }}>{c.campaign_name}</td>
                          <td style={{ padding:'9px 10px', color:'#94a3b8', whiteSpace:'nowrap' }}>{c.account_name}</td>
                          {(() => {
                            const accBal    = accBalById[c.account_id]
                            const bal       = accBal?.balance ?? null
                            const isPrepay  = accBal?.isPrepay
                            const spent     = accBal?.amountSpent
                            const isPostpaid = isPrepay === false || (isPrepay == null && bal === 0 && spent != null && spent > 0)
                            const displayBal = isPostpaid ? null : bal
                            const balColor  = displayBal == null ? '#64748b' : displayBal > 500 ? '#4ade80' : displayBal > 100 ? '#fbbf24' : '#f87171'
                            return (
                              <td style={{ padding:'9px 10px', whiteSpace:'nowrap', color: balColor, fontWeight: displayBal != null ? 600 : 400 }}>
                                {loadingBalances
                                  ? <span style={{ color:'#334155', fontSize:10 }}>…</span>
                                  : displayBal != null
                                    ? fmtR$(displayBal, c.currency)
                                    : isPostpaid ? <span style={{ fontSize:10, color:'#64748b' }}>Cartão</span> : '—'
                                }
                              </td>
                            )
                          })()}
                          <td style={{ padding:'9px 10px', color:'#9333ea', fontWeight:600, whiteSpace:'nowrap' }}>{fmtR$(c.spend,c.currency)}</td>
                          <td style={{ padding:'9px 10px', color:leads>0?'#4ade80':'#64748b', fontWeight:600 }}>
                            {leads > 0 ? leads : '—'}
                            {cpl && <span style={{ fontSize:10, color:'#94a3b8', marginLeft:4 }}>({fmtR$(cpl,c.currency)})</span>}
                          </td>
                          <td style={{ padding:'9px 10px', whiteSpace:'nowrap' }}>{parseInt(c.impressions||0).toLocaleString('pt-BR')}</td>
                          <td style={{ padding:'9px 10px', whiteSpace:'nowrap' }}>{parseInt(c.clicks||0).toLocaleString('pt-BR')}</td>
                          <td style={{ padding:'9px 10px', whiteSpace:'nowrap', color:parseFloat(c.ctr||0)>2?'#4ade80':parseFloat(c.ctr||0)>1?'#fbbf24':'#f87171' }}>{fmtPct(c.ctr)}</td>
                          <td style={{ padding:'9px 10px', whiteSpace:'nowrap' }}>{fmtR$(c.cpc,c.currency)}</td>
                          <td style={{ padding:'9px 10px', whiteSpace:'nowrap' }}>{fmtR$(c.cpm,c.currency)}</td>
                          <td style={{ padding:'9px 10px', whiteSpace:'nowrap', color:parseFloat(c.frequency||0)>4?'#f87171':parseFloat(c.frequency||0)>2.5?'#fbbf24':'#4ade80' }}>{fmt(c.frequency,1)}x</td>
                          <td style={{ padding:'9px 10px', whiteSpace:'nowrap' }}>
                            {wasPaused
                              ? <span style={{ fontSize:11, color:'#fbbf24', fontWeight:600 }}>⏸ Pausada</span>
                              : isActive
                                ? <span style={{ fontSize:11, color:'#4ade80', fontWeight:600 }}>● Ativa</span>
                                : <span style={{ fontSize:11, color:'#64748b' }}>⏸ Pausada</span>
                            }
                          </td>
                          <td style={{ padding:'9px 10px', whiteSpace:'nowrap' }} onClick={e=>e.stopPropagation()}>
                            <div style={{ display:'flex', gap:6 }}>
                              {/* IA button — only for active */}
                              {isActive && (
                                <button
                                  onClick={e=>getAiSuggestion(c,e)}
                                  title="Sugestão da IA"
                                  style={{
                                    background: hasAi ? '#1e1b4b' : '#0f1117',
                                    border: `1px solid ${hasAi?'#9333ea':'#334155'}`,
                                    color: hasAi ? '#d8b4fe' : '#94a3b8',
                                    borderRadius:6, padding:'5px 10px', cursor:'pointer', fontSize:11,
                                    display:'flex', alignItems:'center', gap:4, fontWeight:500
                                  }}>
                                  {aiLoading===c.campaign_id
                                    ? <span style={{ animation:'spin 1s linear infinite', display:'inline-block' }}>⟳</span>
                                    : '✨'} IA
                                </button>
                              )}
                              {/* Pause button — only for active */}
                              {isActive && (
                                <button
                                  onClick={e=>pauseCampaign(c.campaign_id,e)}
                                  disabled={isPausing}
                                  title="Pausar campanha"
                                  style={{
                                    background:'#1a0a0a', border:'1px solid #7f1d1d',
                                    color:'#f87171', borderRadius:6, padding:'5px 10px',
                                    cursor:isPausing?'not-allowed':'pointer', fontSize:11,
                                    display:'flex', alignItems:'center', gap:4, fontWeight:500,
                                    opacity:isPausing?0.6:1
                                  }}>
                                  {isPausing ? '…' : '⏸'} Pausar
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isExp && (
                          <tr style={{ background:'#0d1117' }}>
                            <td colSpan={13} style={{ padding:'16px 20px' }}>
                              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:20 }}>
                                <div>
                                  <h4 style={{ fontSize:12, color:'#94a3b8', marginBottom:10 }}>MÉTRICAS DETALHADAS</h4>
                                  <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8 }}>
                                    {[
                                      ['Leads Total', leads||'—'],
                                      ['CPL', cpl?fmtR$(cpl,c.currency):'—'],
                                      ['Cliques Únicos', parseInt(c.unique_clicks||0).toLocaleString('pt-BR')],
                                      ['CTR Único', fmtPct(c.unique_ctr)],
                                      ['Conversas', getAction(c,'onsite_conversion.messaging_conversation_started_7d')],
                                      ['Engajamentos', getAction(c,'post_engagement')],
                                      ['Views Vídeo', getAction(c,'video_view')],
                                    ].map(([k,v])=>(
                                      <div key={k} style={{ background:'#1e2130', borderRadius:8, padding:'8px 12px' }}>
                                        <span style={{ fontSize:10, color:'#64748b' }}>{k}</span>
                                        <div style={{ fontSize:13, fontWeight:600, color:'#f1f5f9' }}>{v}</div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                                <div>
                                  <h4 style={{ fontSize:12, color:'#94a3b8', marginBottom:10 }}>RECOMENDAÇÕES</h4>
                                  <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                                    {recs.map((r,ri)=>(
                                      <div key={ri} style={{ display:'flex', gap:8, padding:'8px 10px', borderRadius:8,
                                        background:r.type==='danger'?'#1a0a0a':r.type==='warning'?'#1a1000':r.type==='success'?'#0a1a0e':'#0a1020' }}>
                                        <Badge type={r.type}>{TYPE_LABELS[r.type]}</Badge>
                                        <span style={{ fontSize:12, color:'#cbd5e1', lineHeight:1.5, flex:1 }}>{r.text}</span>
                                      </div>
                                    ))}
                                  </div>
                                  {/* AI suggestion inline if available */}
                                  {aiSuggestions[c.campaign_id] && (
                                    <div style={{ marginTop:12, background:'#1e1b4b', border:'1px solid #4f46e5',
                                      borderRadius:10, padding:'12px 14px' }}>
                                      <p style={{ fontSize:11, color:'#d8b4fe', fontWeight:700, marginBottom:8 }}>✨ Sugestão da IA</p>
                                      <p style={{ fontSize:12, color:'#e9d5ff', lineHeight:1.7, whiteSpace:'pre-wrap' }}>
                                        {aiSuggestions[c.campaign_id]}
                                      </p>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>}
          </div>
        )}

        {/* ══ CHARTS ══ */}
        {tab==='charts' && (
          <div style={{ display:'flex', flexDirection:'column', gap:24 }}>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:20 }}>
              <div style={{ background:'#1e2130', borderRadius:12, padding:22 }}>
                <h3 style={{ fontSize:13, fontWeight:600, marginBottom:18, color:'#f1f5f9' }}>Top 10 por Gasto</h3>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={topBySpend} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155"/>
                    <XAxis type="number" tick={{ fontSize:10, fill:'#94a3b8' }}/>
                    <YAxis type="category" dataKey="name" tick={{ fontSize:9, fill:'#94a3b8' }} width={140}/>
                    <Tooltip contentStyle={TOOLTIP_STYLE}/>
                    <Bar dataKey="Gasto" fill="#9333ea" radius={[0,4,4,0]}/>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div style={{ background:'#1e2130', borderRadius:12, padding:22 }}>
                <h3 style={{ fontSize:13, fontWeight:600, marginBottom:18, color:'#f1f5f9' }}>Top 10 por CTR (mín. 2k imp.)</h3>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={topByCTR} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155"/>
                    <XAxis type="number" tick={{ fontSize:10, fill:'#94a3b8' }}/>
                    <YAxis type="category" dataKey="name" tick={{ fontSize:9, fill:'#94a3b8' }} width={140}/>
                    <Tooltip contentStyle={TOOLTIP_STYLE}/>
                    <Bar dataKey="CTR" fill="#10b981" radius={[0,4,4,0]}/>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:20 }}>
              <div style={{ background:'#1e2130', borderRadius:12, padding:22 }}>
                <h3 style={{ fontSize:13, fontWeight:600, marginBottom:18, color:'#f1f5f9' }}>Gasto por Conta</h3>
                <ResponsiveContainer width="100%" height={280}>
                  <PieChart>
                    <Pie data={byAccount} dataKey="spend" nameKey="name" cx="50%" cy="50%" outerRadius={100}
                      label={({name,percent})=>`${name.slice(0,10)} ${(percent*100).toFixed(0)}%`} labelLine={false}>
                      {byAccount.map((_,i)=><Cell key={i} fill={COLORS[i%COLORS.length]}/>)}
                    </Pie>
                    <Tooltip contentStyle={TOOLTIP_STYLE} formatter={v=>fmtR$(v)}/>
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div style={{ background:'#1e2130', borderRadius:12, padding:22 }}>
                <h3 style={{ fontSize:13, fontWeight:600, marginBottom:18, color:'#f1f5f9' }}>CPM vs CTR</h3>
                <ResponsiveContainer width="100%" height={280}>
                  <ScatterChart>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155"/>
                    <XAxis dataKey="cpm" name="CPM" type="number" tick={{ fontSize:10, fill:'#94a3b8' }}
                      label={{ value:'CPM (R$)', position:'insideBottom', offset:-4, fill:'#64748b', fontSize:11 }}/>
                    <YAxis dataKey="ctr" name="CTR" type="number" tick={{ fontSize:10, fill:'#94a3b8' }}
                      label={{ value:'CTR (%)', angle:-90, position:'insideLeft', fill:'#64748b', fontSize:11 }}/>
                    <Tooltip contentStyle={TOOLTIP_STYLE}
                      content={({active,payload})=>{
                        if(!active||!payload?.length) return null
                        const d = payload[0].payload
                        return (
                          <div style={{ ...TOOLTIP_STYLE, padding:10, maxWidth:220 }}>
                            <p style={{ fontWeight:600, color:'#f1f5f9', marginBottom:4, fontSize:11 }}>{d.name?.slice(0,40)}</p>
                            <p>CPM: {fmtR$(d.cpm)}</p><p>CTR: {fmtPct(d.ctr)}</p><p>Gasto: {fmtR$(d.spend)}</p>
                          </div>
                        )
                      }}/>
                    <Scatter data={filtered.slice(0,100).map(c=>({ cpm:parseFloat(c.cpm||0), ctr:parseFloat(c.ctr||0), name:c.campaign_name, spend:c.spend }))}
                      fill="#a855f7" opacity={0.7}/>
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* ── Valor Investido ── */}
            <div style={{ background:'#1e2130', borderRadius:12, padding:22 }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:18 }}>
                <h3 style={{ fontSize:13, fontWeight:600, color:'#f1f5f9' }}>Evolução do Gasto Diário (últimos 30 dias)</h3>
                {dailySpendData.length > 0 && (
                  <span style={{ fontSize:12, color:'#9333ea', fontWeight:600 }}>
                    Total: {fmtR$(dailySpendData.reduce((s,d)=>s+d.Gasto,0))}
                  </span>
                )}
              </div>
              {dailySpendData.length === 0 ? (
                <p style={{ color:'#64748b', fontSize:13, textAlign:'center', padding:'40px 0' }}>
                  Sem dados diários — clique em "Atualizar dados" para carregar.
                </p>
              ) : (
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={dailySpendData} margin={{ bottom:10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155"/>
                    <XAxis dataKey="date" tick={{ fontSize:10, fill:'#94a3b8' }} interval="preserveStartEnd"/>
                    <YAxis tick={{ fontSize:10, fill:'#94a3b8' }} tickFormatter={v=>fmtR$(v)}/>
                    <Tooltip contentStyle={TOOLTIP_STYLE} formatter={v=>[fmtR$(v),'Gasto']}/>
                    <Bar dataKey="Gasto" fill="#9333ea" radius={[3,3,0,0]}/>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>

            <div style={{ background:'#1e2130', borderRadius:12, padding:22 }}>
              <h3 style={{ fontSize:13, fontWeight:600, marginBottom:18, color:'#f1f5f9' }}>Gasto por Conta e Período</h3>
              {spendByPeriod.length === 0 ? (
                <p style={{ color:'#64748b', fontSize:13, textAlign:'center', padding:'40px 0' }}>
                  Sem dados — clique em "Atualizar dados" para carregar.
                </p>
              ) : (
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={spendByPeriod} margin={{ bottom:10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155"/>
                    <XAxis dataKey="name" tick={{ fontSize:10, fill:'#94a3b8' }}/>
                    <YAxis tick={{ fontSize:10, fill:'#94a3b8' }} tickFormatter={v=>fmtR$(v)}/>
                    <Tooltip contentStyle={TOOLTIP_STYLE} formatter={v=>[fmtR$(v)]}/>
                    <Legend wrapperStyle={{ fontSize:11, color:'#94a3b8' }}/>
                    <Bar dataKey="7 dias"  fill="#9333ea" radius={[3,3,0,0]}/>
                    <Bar dataKey="30 dias" fill="#a855f7" radius={[3,3,0,0]}/>
                    <Bar dataKey="90 dias" fill="#a855f7" radius={[3,3,0,0]}/>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        )}

        {/* ══ RECOMMENDATIONS ══ */}
        {tab==='recommendations' && (() => {
          const activeAll = filtered.filter(c => c.status === 'ACTIVE' && !pausedIds[c.campaign_id])
          const activeRec = activeAll.filter(c => recAccFilter === 'all' || c.account_name === recAccFilter)
          const recAccounts = ['all', ...Array.from(new Set(activeAll.map(c => c.account_name)))]
          return (
          <div style={{ display:'flex', flexDirection:'column', gap:20 }}>

            {/* ── IA Analysis panel ── */}
            <div style={{ background:'#1a1f35', borderRadius:14, border:'1px solid #334155', overflow:'hidden' }}>
              {/* Header */}
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:12,
                padding:'16px 20px', borderBottom: aiAnalysis||analyzing ? '1px solid #334155' : 'none' }}>
                <div style={{ display:'flex', alignItems:'center', gap:12 }}>
                  <div style={{ width:36, height:36, borderRadius:10, background:'linear-gradient(135deg,#9333ea,#a855f7)',
                    display:'flex', alignItems:'center', justifyContent:'center', fontSize:18 }}>🤖</div>
                  <div>
                    <div style={{ fontSize:14, fontWeight:700, color:'#f1f5f9' }}>Análise Estratégica IA</div>
                    <div style={{ fontSize:11, color:'#64748b' }}>
                      {analyzing
                        ? `Analisando ${activeRec.length} campanhas ativas…`
                        : analysisTime
                          ? `Última análise: ${analysisTime.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})} · ${activeRec.length} campanhas ativas`
                          : `${activeRec.length} campanha(s) ativa(s) · clique para analisar`}
                    </div>
                  </div>
                </div>
                <div style={{ display:'flex', alignItems:'center', gap:10, marginLeft:'auto' }}>
                  <select
                    value={recAccFilter}
                    onChange={e => { setRecAccFilter(e.target.value); setAiAnalysis(''); setAnalysisTime(null) }}
                    style={{ background:'#0f1117', color:'#e2e8f0', border:'1px solid #334155',
                      borderRadius:8, padding:'7px 12px', fontSize:13, cursor:'pointer' }}>
                    {recAccounts.map(a => (
                      <option key={a} value={a}>
                        {a === 'all'
                          ? `Todas as contas (${activeAll.length})`
                          : `${a} (${activeAll.filter(c=>c.account_name===a).length})`}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={analyzeAllCampaigns}
                    disabled={analyzing}
                    style={{
                      display:'flex', alignItems:'center', gap:7,
                      background: analyzing ? '#1e2130' : 'linear-gradient(135deg,#9333ea,#a855f7)',
                      border:'none', color:'#fff', borderRadius:9, padding:'8px 18px',
                      cursor: analyzing ? 'not-allowed' : 'pointer', fontSize:13, fontWeight:600,
                      opacity: analyzing ? 0.6 : 1,
                    }}>
                    {analyzing
                      ? <><div style={{ width:14, height:14, border:'2px solid rgba(255,255,255,0.3)', borderTop:'2px solid #fff', borderRadius:'50%', animation:'spin 0.8s linear infinite' }}/> Analisando…</>
                      : aiAnalysis ? '↻ Reanalisar' : '✦ Analisar agora'
                    }
                  </button>
                </div>
              </div>

              {/* Streaming content */}
              {(aiAnalysis || analyzing) && (
                <div style={{ padding:'20px 24px', maxHeight:600, overflowY:'auto' }}>
                  {aiAnalysis
                    ? <AnalysisRenderer text={aiAnalysis} />
                    : <div style={{ display:'flex', gap:10, alignItems:'center', color:'#64748b', fontSize:13 }}>
                        <div style={{ width:14, height:14, border:'2px solid #334155', borderTop:'2px solid #9333ea', borderRadius:'50%', animation:'spin 0.8s linear infinite' }} />
                        Gerando análise…
                      </div>
                  }
                  {analyzing && aiAnalysis && (
                    <span style={{ color:'#9333ea', animation:'pulse 1s ease infinite' }}>▌</span>
                  )}
                </div>
              )}
            </div>

            {/* ── Rule-based quick scan ── */}
            <div>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12 }}>
                <h3 style={{ fontSize:13, fontWeight:600, color:'#94a3b8' }}>
                  Alertas automáticos — {activeRec.length} campanha(s) ativa(s)
                  {recAccFilter !== 'all' && <span style={{ color:'#9333ea', marginLeft:6 }}>· {recAccFilter}</span>}
                </h3>
                <div style={{ display:'flex', gap:8 }}>
                  {['danger','warning','success','info'].map(type=>{
                    const count = activeRec.filter(c=>generateRecs(c).some(r=>r.type===type)).length
                    if (!count) return null
                    const colors = { danger:'#f87171', warning:'#fbbf24', success:'#4ade80', info:'#60a5fa' }
                    return (
                      <div key={type} style={{ background:'#1e2130', borderRadius:8, padding:'5px 12px',
                        display:'flex', gap:6, alignItems:'center' }}>
                        <span style={{ fontSize:13, fontWeight:700, color:colors[type] }}>{count}</span>
                        <span style={{ fontSize:11, color:'#64748b' }}>{TYPE_LABELS[type]}</span>
                      </div>
                    )
                  })}
                </div>
              </div>

              {['danger','warning','success'].map(ft=>{
                const list = activeRec.filter(c=>generateRecs(c).some(r=>r.type===ft))
                if(!list.length) return null
                const headings = { danger:'🚨 Urgente', warning:'⚠️ Atenção', success:'✅ Escalar' }
                const hColors  = { danger:'#f87171', warning:'#fbbf24', success:'#4ade80' }
                return (
                  <div key={ft} style={{ marginBottom:16 }}>
                    <h4 style={{ fontSize:13, fontWeight:700, marginBottom:10, padding:'6px 0',
                      color:hColors[ft], borderBottom:'1px solid #2d3748' }}>
                      {headings[ft]} ({list.length})
                    </h4>
                    <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                      {list.map((c,i)=>{
                        const recs  = generateRecs(c).filter(r=>r.type===ft)
                        const leads = countLeads(c)
                        return (
                          <div key={i} style={{ background:'#1e2130', borderRadius:12, padding:16 }}>
                            <div style={{ display:'flex', justifyContent:'space-between', flexWrap:'wrap', gap:8, marginBottom:8 }}>
                              <div>
                                <h4 style={{ fontSize:13, fontWeight:600, color:'#f1f5f9' }}>{c.campaign_name}</h4>
                                <span style={{ fontSize:11, color:'#64748b' }}>{c.account_name}</span>
                              </div>
                              <div style={{ display:'flex', gap:12, flexWrap:'wrap' }}>
                                {[['Gasto',fmtR$(c.spend,c.currency)],['Leads',leads||'—'],['CTR',fmtPct(c.ctr)],['Freq.',`${fmt(c.frequency,1)}x`]].map(([k,v])=>(
                                  <div key={k} style={{ textAlign:'center' }}>
                                    <div style={{ fontSize:10, color:'#64748b' }}>{k}</div>
                                    <div style={{ fontSize:13, fontWeight:600, color:'#f1f5f9' }}>{v}</div>
                                  </div>
                                ))}
                              </div>
                            </div>
                            <div style={{ display:'flex', flexDirection:'column', gap:5 }}>
                              {recs.map((r,ri)=>(
                                <div key={ri} style={{ display:'flex', gap:8, padding:'6px 10px', borderRadius:8, background:'#0f1117' }}>
                                  <Badge type={r.type}>{TYPE_LABELS[r.type]}</Badge>
                                  <span style={{ fontSize:12, color:'#cbd5e1', flex:1, lineHeight:1.5 }}>{r.text}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>

          </div>
        )})()}

        {/* ══ REPORTS ══ */}
        {tab==='reports' && (
          <ReportTab
            byPeriod={byPeriod}
            allTime={allTime}
            dailyData={dailyData}
            adsByPeriod={adsByPeriod}
            accFilter={accFilter}
            setAccFilter={setAccFilter}
            accounts={accounts}
            linkedAccounts={linkedAccounts}
          />
        )}

      </div>
    </div>
  )
}
