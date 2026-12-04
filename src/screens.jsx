import React, { useEffect, useMemo, useRef, useState } from 'react';
import { guardarArchivo, NATIVO, VERSION_TXT, abrirAfuera } from './native.js';
import { Button, Field, TextInput, Select, Segmented, Icon, Modal, useToast, fmtKg, fmtNum, fmtDate, fmtDay, isoDay, parseNum } from './ui.jsx';
import { NumField } from './keyboard.jsx';
import { fmtFecha } from './maplayers.js';
import { areaHa, lotCorners, migrateGeoref, pointKey, isSiloLot, lotName, siloLot, estanciaNombre } from './geo.js';
import { PhotoView, variedadesOf, variedadesFiltro, userName, PrioTag, PRIOS, prioOf, splitName, fullName, EstadoTag, estadoOf, MARCADOS, marcadoEmpresa, marcadoPropio, setMarcadoPropio } from './modals.jsx';
import { KmlImport } from './kmlImport.jsx';
import { buildKmlRename, estancias } from './kml.js';
import { simularSilos } from './prueba.js';
import GlobalMap from './GlobalMap.jsx';
import { varColor } from './colors.js';
import { geodesicHa } from './kml.js';

const sumKg = arr => arr.reduce((a, s) => a + (+s.kg || 0), 0);
const fmtTon = kg => `${fmtNum(kg / 1000, kg && kg < 100000 ? 1 : 0)} t`;
// Silos de un lote agrupados por grano: cantidad, toneladas y cuántos sin kg cargados
export function byGrano(silos) {
  const m = {};
  silos.forEach(s => { const g = s.grano || 'Sin grano'; const r = m[g] || (m[g] = { grano: g, n: 0, kg: 0, sinKg: 0 }); r.n++; if (s.kg != null && s.kg !== '') r.kg += +s.kg || 0; else r.sinKg++; });
  return Object.values(m).sort((a, b) => b.kg - a.kg || b.n - a.n);
}
function GranoBreak({ silos, state }) {
  const rows = byGrano(silos), max = Math.max(1, ...rows.map(r => r.kg));
  if (!rows.length) return null;
  return (
    <div className="grano-break">
      {rows.map(r => (
        <div className="gb-row" key={r.grano}>
          <span className="gb-name"><i className="var-dot" style={{ background: varColor(r.grano, state) }} />{r.grano}</span>
          <span className="gb-n muted">{r.n} silo{r.n === 1 ? '' : 's'}</span>
          <b className="gb-t">{fmtTon(r.kg)}</b>
          <span className="gb-bar"><i style={{ width: `${(r.kg / max) * 100}%`, background: varColor(r.grano, state) }} /></span>
          {r.sinKg > 0 && <span className="gb-note muted small">{r.sinKg} sin kg cargados</span>}
        </div>
      ))}
    </div>
  );
}
const fmtT = kg => (kg >= 1000 ? `${fmtNum(kg / 1000, kg < 100000 ? 1 : 0)} t` : `${fmtKg(kg)} kg`);

export function Kpis({ state }) {
  const lotsWith = new Set(state.silos.map(s => s.lot)).size, nSilo = state.lots.filter(isSiloLot).length;
  const ha = state.lots.reduce((a, l) => a + (+l.ha || 0), 0);
  const kg = sumKg(state.silos);
  const items = [
    { k: 'Almacenado', v: fmtT(kg), s: kg >= 1000 ? `${fmtKg(kg)} kg` : 'en silobolsas', hero: true, ic: 'chart' },
    { k: 'Silobolsas', v: fmtNum(state.silos.length), s: 'registradas', ic: 'silo' },
    { k: 'Lotes con silos', ic: 'lots', v: `${lotsWith}/${nSilo}`, s: state.lots.length > nSilo ? `${state.lots.length - nSilo} sin silos (casco, etc.)` : 'lotes' },
    { k: 'Superficie', ic: 'map', v: `${fmtNum(ha)} ha`, s: state.estancia.nombre },
  ];
  return (
    <div className="kpis">
      {items.map(i => <div className={`kpi ${i.hero ? 'is-hero' : ''}`} key={i.k}><i className="kpi-ic" aria-hidden="true"><Icon name={i.ic} size={17} /></i><span className="kpi-k">{i.k}</span><b className="kpi-v">{i.v}</b><span className="kpi-s">{i.s}</span></div>)}
    </div>
  );
}

export function LotPanel({ lot, state, geo, onEdit, onShape, onSelectSilo, onOpenSilo, compact }) {
  if (!lot) return null;
  const silos = state.silos.filter(s => s.lot === lot.id);
  const kg = sumKg(silos);
  const measured = areaHa(lot.poly, geo);
  if (compact) {
    return (
      <div className="lot-bar">
        <div className="lot-bar-main"><b>{lotName(lot.num)}{lot.nombre ? <span className="muted"> · {lot.nombre}</span> : null}</b><span className="muted">{fmtNum(lot.ha, 1)} ha{isSiloLot(lot) ? ` · ${silos.length} silo${silos.length === 1 ? '' : 's'} · ${fmtT(kg)}` : ' · sin silobolsas'}</span></div>
        {onShape && <Button size="sm" variant="ghost" icon="edit" onClick={() => onShape(lot.id)}>Ajustar</Button>}
        {onEdit && <Button variant="ghost" icon="gear" onClick={() => onEdit(lot.id)} aria-label="Configurar lote" />}
      </div>
    );
  }
  return (
    <section className="panel-sec">
      <div className="panel-head"><h3>{lotName(lot.num)}{lot.nombre ? <span className="muted"> · {lot.nombre}</span> : null}</h3><div className="row gap-s">{onShape && <Button size="sm" variant="ghost" icon="edit" onClick={() => onShape(lot.id)}>Ajustar forma</Button>}{onEdit && <Button size="sm" variant="ghost" icon="gear" onClick={() => onEdit(lot.id)}>Configurar</Button>}</div></div>
      <div className="stat-row">
        <div><span className="muted small">Hectáreas</span><b>{lot.ha}</b></div>
        <div><span className="muted small">Silos</span><b>{silos.length}</b></div>
        <div><span className="muted small">Toneladas</span><b>{fmtTon(kg)}</b></div>
      </div>
      <GranoBreak silos={silos} state={state} />
      {lot.subs?.length > 0 && <div className="chips">{lot.subs.map(s => <span className="chip" key={s.id}>{lot.num}{s.id} · {s.ha} ha</span>)}</div>}
      {measured && <p className="muted small">Superficie medida por georreferencia: {fmtNum(measured)} ha</p>}
      <div className="mini-list">{silos.map(s => <SiloRow key={s.id} s={s} state={state} onClick={() => (onOpenSilo || onSelectSilo)(s.id)} />)}</div>
      {!silos.length && <p className="muted small">Sin silobolsas en este lote.</p>}
    </section>
  );
}

// «Rodrigo Maldonado» → «Rodrigo M.» (la columna Registró es angosta; el nombre completo queda en el título)
const shortName = n => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || ''; };

// En la computadora el listado de Silos va en columnas (una línea por bolsa)
export function useWide(q = '(min-width: 1024px)') {
  const [w, setW] = useState(() => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q), f = () => setW(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [q]);
  return w;
}

export function SiloRow({ s, onClick, thumb, state, est, onDespacho, cols, onToggle, selected }) {
  const hasKg = s.kg != null && s.kg !== '';
  const row = cols ? (
    <button type="button" className={`silo-row is-cols ${s.fin ? 'is-fin' : ''}`} onClick={onClick}>
      <span className="c-id"><b className="mono">{s.id}</b></span>
      <span className="c-prio">{!s.fin && <PrioTag p={s.prio} short />}<EstadoTag s={s} />{!s.fin && !prioOf(s.prio) && estadoOf(s) === 'act' && <span className="muted">—</span>}</span>
      {est && <span className="c-txt">{estanciaNombre(siloLot(s, state.lots), state) || state.estancia.nombre}</span>}
      <span className="c-num">{s.lote}</span>
      <span className="c-txt c-var">{s.grano ? <><i className="var-dot" style={{ background: varColor(s.grano, state) }} />{s.grano}</> : <span className="muted">—</span>}</span>
      <span className="c-num">{s.hum != null ? `${fmtNum(s.hum, 1)} %` : <span className="muted">—</span>}</span>
      <span className="c-txt muted" title={fmtDate(s.creadoEn)}>{s.creadoEn ? fmtDay(isoDay(new Date(s.creadoEn))) : '—'}</span>
      <span className="c-txt c-reg muted" title={userName(s.creadoPor, state)}>{shortName(userName(s.creadoPor, state))}</span>
      <span className="c-foto">{thumb && s.foto && <PhotoView refPath={s.foto} className="silo-thumb" />}</span>
      <span className="c-num muted">{hasKg ? fmtNum(+s.kg) : '—'}</span>
      <span className="silo-row-kg">{hasKg ? <b>{fmtNum(s.kg / 1000, 1)}<em> t</em></b> : <span className="muted small">sin kg</span>}</span>
    </button>
  ) : (
    <button type="button" className={`silo-row ${s.fin ? 'is-fin' : ''}`} onClick={onClick}>
      <span className="silo-ic" style={s.grano ? { '--vc': varColor(s.grano, state) } : null}><Icon name="silo" size={18} /></span>
      <span className="silo-row-main"><span className="silo-row-id"><b className="mono">{s.id}</b>{!s.fin && <PrioTag p={s.prio} short />}<EstadoTag s={s} /></span>
        <span className="muted small">{est && state ? `${estanciaNombre(siloLot(s, state.lots), state) || state.estancia.nombre} · ` : ''}Lote {s.lote}{s.grano ? ` · ${s.grano}` : ''}{s.hum != null ? ` · ${fmtNum(s.hum, 1)} % hum.` : ''}</span>
        <span className="muted small">{fmtDate(s.creadoEn)}{state ? ` · ${userName(s.creadoPor, state)}` : ''}</span></span>
      {thumb && s.foto && <PhotoView refPath={s.foto} className="silo-thumb" />}
      <span className="silo-row-kg">{hasKg ? <><b>{fmtNum(s.kg / 1000, 1)}<em> t</em></b><span className="muted small">{fmtNum(+s.kg)} kg</span></> : <span className="muted small">sin kg</span>}</span>
    </button>
  );
  const pickBox = onToggle && <button type="button" role="checkbox" aria-checked={!!selected} aria-label={`Seleccionar ${s.id}`} className={`check row-sel ${selected ? 'is-on' : ''}`} onClick={() => onToggle(s.id)}><span className="check-box">{selected && <Icon name="check" size={14} />}</span></button>;
  if (!onDespacho) return row;
  const e = estadoOf(s);
  return (
    <div className={`silo-line ${onToggle ? 'has-sel' : ''} ${selected ? 'is-picked' : ''}`}>{pickBox}{row}
      <button type="button" className={`row-act ${e === 'fin' ? 'is-done' : ''}`} onClick={() => onDespacho(s.id)} aria-label={`Despacho de ${s.id}`} title={e === 'fin' ? 'Finalizada · ver fechas' : e === 'ext' ? 'Marcar finalizada' : 'Iniciar despacho o finalizar'}>
        <Icon name={e === 'fin' ? 'check' : 'flag'} size={16} /><span>{e === 'fin' ? 'Finalizada' : e === 'ext' ? 'Finalizar' : 'Despacho'}</span>
      </button>
    </div>
  );
}

export function RecentPanel({ state, onSelectSilo }) {
  const recent = [...state.silos].sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn))).slice(0, 8);
  return (
    <section className="panel-sec grow">
      <div className="panel-head"><h3>Últimos registros</h3></div>
      <div className="mini-list">{recent.map(s => <SiloRow key={s.id} s={s} state={state} onClick={() => onSelectSilo(s.id)} />)}</div>
      {!recent.length && <div className="empty"><Icon name="silo" size={28} /><p>Todavía no hay silobolsas. Tocá <b>+</b> y marcá con el GPS la cabecera y la cola de la bolsa.</p></div>}
      {recent.length > 0 && <div className="recent-var"><div className="panel-head"><h3>Stock por variedad</h3><span className="muted small">{fmtTon(sumKg(state.silos))}</span></div><GranoBreak silos={state.silos} state={state} /></div>}
    </section>
  );
}

/* ---------- Pantalla Silos ---------- */
// Humedad del grano: rangos habituales de recibo (seco, a vigilar, húmedo)
const HUM = { all: () => true, seco: h => h != null && h <= 14, medio: h => h != null && h > 14 && h <= 16, alto: h => h != null && h > 16, sin: h => h == null };
const HUM_OPTS = [{ value: 'all', label: 'Todas' }, { value: 'seco', label: 'Hasta 14 %' }, { value: 'medio', label: '14 a 16 %' }, { value: 'alto', label: 'Más de 16 %' }, { value: 'sin', label: 'Sin medir' }];
const byId = (a, b) => a.id.localeCompare(b.id);
const PRANK = { alta: 0, media: 1, baja: 2, null: 3 };
const PRIO_OPTS = [{ value: 'all', label: 'Todas' }, ...PRIOS.map(p => ({ value: p.v, label: p.l })), { value: 'sin', label: 'Sin marcar' }];
const ORDEN = {
  prio: (a, b) => (PRANK[prioOf(a.prio)] - PRANK[prioOf(b.prio)]) || ((a.hum ?? 99) - (b.hum ?? 99)) || byId(a, b),
  kg: (a, b) => ((+b.kg || 0) - (+a.kg || 0)) || byId(a, b),
  fecha: (a, b) => String(b.creadoEn || '').localeCompare(String(a.creadoEn || '')) || byId(a, b),
  id: byId,
};
const ORDEN_OPTS = [{ value: 'prio', label: 'Prioridad', meta: 'Alta primero, luego menor humedad' }, { value: 'kg', label: 'Mayor kg' }, { value: 'fecha', label: 'Recientes' }, { value: 'id', label: 'Número' }];

const EST_OPTS = [{ value: 'vivas', label: 'Activas', meta: 'En stock, sin despacho' }, { value: 'desp', label: 'Despachadas', meta: 'Historial: en extracción o finalizadas' }, { value: 'ext', label: 'En extracción' }, { value: 'fin', label: 'Finalizadas' }, { value: 'all', label: 'Todas' }];
const EST_OK = { vivas: e => e === 'act', desp: e => e !== 'act', ext: e => e === 'ext', fin: e => e === 'fin', all: () => true };

export function SilosScreen({ state, me, store, onState, onOpenSilo, onDespacho, onPrint, onExportCsv, onExportKml, est = 'all', estOpts, onEst, inEst = () => true }) {
  const [q, setQ] = useState(''), [lote, setLote] = useState('all'), [grano, setGrano] = useState('all'), [hum, setHum] = useState('all'), [prio, setPrio] = useState('all'), [orden, setOrden] = useState('prio'), [estado, setEstado] = useState('vivas');
  const wide = useWide();
  const canBulk = !!(store && me && me.rol === 'admin');
  const [sel, setSel] = useState(() => new Set()), [selMode, setSelMode] = useState(false), [bulk, setBulk] = useState(null);
  const nFiltros = [q.trim(), lote !== 'all', grano !== 'all', hum !== 'all', prio !== 'all', estado !== 'vivas'].filter(Boolean).length;
  const limpiar = () => { setQ(''); setLote('all'); setGrano('all'); setHum('all'); setPrio('all'); setEstado('vivas'); };
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return state.silos.filter(s => inEst(siloLot(s, state.lots)) && EST_OK[estado](estadoOf(s)) && (lote === 'all' || s.lot === lote) && (grano === 'all' || s.grano === grano) && HUM[hum](s.hum) && (prio === 'all' || (prio === 'sin' ? !prioOf(s.prio) : prioOf(s.prio) === prio))
      && (!t || s.id.toLowerCase().includes(t) || (s.obs || '').toLowerCase().includes(t)))
      .sort(ORDEN[orden]);
  }, [state.silos, q, lote, grano, hum, prio, orden, estado, inEst]);
  const nEst = state.silos.filter(s => inEst(siloLot(s, state.lots)) && EST_OK[estado](estadoOf(s))).length;
  const nFin = state.silos.filter(s => (s.fin || s.inicio) && inEst(siloLot(s, state.lots))).length;
  const lotOpts = [{ value: 'all', label: 'Todos' }, ...state.lots.filter(l => isSiloLot(l) && inEst(l)).map(l => ({ value: l.id, label: `Lote ${l.num}`, meta: estanciaNombre(l, state) }))];
  const picked = list.filter(x => sel.has(x.id));
  const showSel = canBulk && (wide || selMode);
  const toggle = id => setSel(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allOn = list.length > 0 && picked.length === list.length;
  const toggleAll = () => setSel(allOn ? new Set() : new Set(list.map(x => x.id)));
  const endSel = () => { setSel(new Set()); setSelMode(false); };
  return (
    <div className="screen">
      <div className="screen-head">
        <div><h1>Silobolsas</h1><p className="muted">{list.length} de {nEst} {estado === 'fin' ? 'finalizadas' : estado === 'all' ? 'en total' : estado === 'ext' ? 'en extracción' : estado === 'desp' ? 'despachadas' : 'activas'} · {fmtTon(sumKg(list))}{estado === 'vivas' && nFin ? ` · ${nFin} despachada${nFin === 1 ? '' : 's'} en el historial` : ''}{nFiltros > 0 && <button type="button" className="clear-f" onClick={limpiar}><Icon name="close" size={13} />Quitar {nFiltros} filtro{nFiltros === 1 ? '' : 's'}</button>}</p></div>
        {(onPrint || onExportKml || onExportCsv || canBulk) && <div className="row gap-s">{canBulk && !wide && <Button icon="check" className={selMode ? 'is-on' : ''} onClick={() => (selMode ? endSel() : setSelMode(true))}>{selMode ? 'Listo' : 'Seleccionar'}</Button>}{onPrint && <Button icon="printer" onClick={onPrint}>Informe PDF</Button>}{onExportKml && <Button icon="download" onClick={onExportKml}>KML</Button>}{onExportCsv && <Button icon="download" onClick={onExportCsv}>CSV</Button>}</div>}
      </div>
      <div className={`filters ${estOpts ? 'has-est' : ''}`}>
        {estOpts && <Field label="Sección" className="f-inline"><Select prefix="Sección" active={est !== 'all'} value={est} options={estOpts} onChange={v => { onEst(v); setLote('all'); }} /></Field>}
        <Field label="Buscar" className="f-inline"><div className="input-ic"><Icon name="search" size={16} /><TextInput value={q} onChange={setQ} placeholder={wide ? 'ID u observación' : 'Buscar por ID u observación'} /></div></Field>
        <Field label="Lote" className="f-inline"><Select prefix="Lote" active={lote !== 'all'} value={lote} options={lotOpts} onChange={setLote} /></Field>
        <Field label="Variedad" className="f-inline"><Select prefix="Variedad" active={grano !== 'all'} value={grano} options={[{ value: 'all', label: 'Todas' }, ...variedadesFiltro(state).map(g => ({ value: g, label: g }))]} onChange={setGrano} /></Field>
        <Field label="Humedad" className="f-inline"><Select prefix="Humedad" active={hum !== 'all'} value={hum} options={HUM_OPTS} onChange={setHum} /></Field>
        <Field label="Prioridad" className="f-inline"><Select prefix="Prioridad" active={prio !== 'all'} value={prio} options={PRIO_OPTS} onChange={setPrio} /></Field>
        <Field label="Estado" className="f-inline"><Select prefix="Estado" active={estado !== 'vivas'} value={estado} options={EST_OPTS} onChange={setEstado} /></Field>
        <Field label="Ordenar" className="f-inline"><Select prefix="Ordenar" value={orden} options={ORDEN_OPTS} onChange={setOrden} /></Field>
      </div>
      {showSel && picked.length > 0 && (
        <div className="bulk-bar" role="region" aria-label="Acciones sobre la selección">
          <span className="bulk-n"><b>{picked.length}</b> seleccionada{picked.length === 1 ? '' : 's'}<span className="muted"> · {fmtTon(sumKg(picked))}</span></span>
          <Button icon="edit" size="sm" onClick={() => setBulk('edit')}>Modificar</Button>
          <Button icon="trash" size="sm" variant="danger" onClick={() => setBulk('del')}>Eliminar</Button>
          <Button variant="ghost" size="sm" onClick={endSel}>Cancelar</Button>
        </div>
      )}
      <div className={`card list-card ${wide ? 'is-table' : ''} ${wide && est === 'all' && estOpts ? 'has-est' : ''} ${showSel ? 'has-sel' : ''}`}>
        {wide && list.length > 0 && <div className="silo-thead">{showSel && <button type="button" role="checkbox" aria-checked={allOn ? true : picked.length ? 'mixed' : false} aria-label="Seleccionar todas las silobolsas de la lista" className={`check row-sel ${allOn ? 'is-on' : picked.length ? 'is-mixed' : ''}`} onClick={toggleAll}><span className="check-box">{allOn ? <Icon name="check" size={14} /> : picked.length ? <i className="check-dash" /> : null}</span></button>}<span>ID</span><span>Prioridad</span>{est === 'all' && estOpts && <span>Sección</span>}<span className="c-num">Lote</span><span>Variedad</span><span className="c-num">Humedad</span><span>Embolsado</span><span className="c-reg">Registró</span><span className="c-foto">Foto</span><span className="c-num">Kilos</span><span className="c-r">Toneladas</span><span className="c-r">Despacho</span></div>}
        {list.map(s => <SiloRow key={s.id} s={s} state={state} est={est === 'all' && !!estOpts} thumb cols={wide} onClick={() => onOpenSilo(s.id)} onDespacho={onDespacho} onToggle={showSel ? toggle : null} selected={sel.has(s.id)} />)}
        {!list.length && <div className="empty"><Icon name="search" size={28} /><p>No hay silobolsas que coincidan.</p></div>}
      </div>
      {bulk && <BulkSilosModal mode={bulk} silos={picked} state={state} me={me} store={store} onClose={() => setBulk(null)}
        onDone={st => { onState(st); setBulk(null); endSel(); }} />}
    </div>
  );
}

// Modificar o eliminar varias silobolsas a la vez (administrador)
const KEEP = '__igual';
function BulkSilosModal({ mode, silos, state, me, store, onClose, onDone }) {
  const toast = useToast();
  const [grano, setGrano] = useState(KEEP), [prio, setPrio] = useState(KEEP), [humMode, setHumMode] = useState(KEEP), [hum, setHum] = useState(''), [busy, setBusy] = useState(false);
  const n = silos.length, ids = silos.map(x => x.id), plural = n === 1 ? '' : 's';
  const humNum = parseNum(hum), humErr = humMode === 'set' && (hum === '' || isNaN(humNum) || humNum < 0 || humNum > 40) ? 'Entre 0 y 40 %' : null;
  const set = {};
  if (grano !== KEEP) set.grano = grano;
  if (prio !== KEEP) set.prio = prio === 'none' ? null : prio;
  if (humMode === 'clear') set.hum = null;
  if (humMode === 'set' && !humErr) set.hum = Math.round(humNum * 10) / 10;
  const nCh = Object.keys(set).length;
  const go = async () => {
    if (mode === 'edit' && (humErr || !nCh)) return toast(humErr ? 'La humedad va de 0 a 40 %' : 'Elegí al menos un dato para cambiar', 'error');
    setBusy(true);
    try {
      const st = await store.bulkSilos(ids, mode === 'del' ? { del: true } : { set }, me);
      toast(mode === 'del' ? `${n} silobolsa${plural} eliminada${plural}` : `${n} silobolsa${plural} modificada${plural}`, 'ok'); onDone(st);
    } catch (e) { toast(e.message, 'error'); setBusy(false); }
  };
  const lista = <p className="bulk-ids">{ids.slice(0, 24).map(id => <span key={id} className="mono">{id}</span>)}{n > 24 && <span className="muted">y {n - 24} más</span>}</p>;
  if (mode === 'del') return (
    <Modal title={`Eliminar ${n} silobolsa${plural}`} subtitle={`${fmtTon(sumKg(silos))} en total`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="danger" icon="trash" onClick={go} disabled={busy}>{busy ? 'Eliminando…' : `Eliminar ${n}`}</Button></>}>
      <p>Se borran los registros, sus fotos y su ubicación en el mapa. No se puede deshacer.</p>
      {lista}
    </Modal>
  );
  const opt = (l, extra = []) => [{ value: KEEP, label: 'Sin cambios' }, ...extra, ...l];
  return (
    <Modal title={`Modificar ${n} silobolsa${plural}`} subtitle="Solo cambian los datos que elijas; el resto queda igual" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" icon="check" onClick={go} disabled={busy || !nCh || !!humErr}>{busy ? 'Guardando…' : nCh ? `Aplicar a ${n}` : 'Elegí qué cambiar'}</Button></>}>
      {lista}
      <div className="form-grid">
        <Field label="Variedad" className="span-2"><Select value={grano} active={grano !== KEEP} options={opt(variedadesOf(state).map(g => ({ value: g, label: g })))} onChange={setGrano} /></Field>
        <Field label="Prioridad de salida" className="span-2"><Select value={prio} active={prio !== KEEP} options={opt([...PRIOS.map(p => ({ value: p.v, label: p.l })), { value: 'none', label: 'Sin marcar' }])} onChange={setPrio} /></Field>
        <Field label="Humedad al embolsar"><Select value={humMode} active={humMode !== KEEP} options={opt([{ value: 'set', label: 'Cambiar a…' }, { value: 'clear', label: 'Borrar (sin medir)' }])} onChange={setHumMode} /></Field>
        {humMode === 'set' && <Field label="Nueva humedad" error={humErr && hum !== '' ? humErr : null}><NumField value={hum} onChange={setHum} unit="%" decimals={1} maxDigits={2} label="Humedad" placeholder="Ej: 13,5" /></Field>}
      </div>
    </Modal>
  );
}

/* ---------- Pantalla Lotes ---------- */
export function LotsScreen({ state, onEditLot, onShowLot, onOpenSilo, est = 'all', estOpts, onEst, inEst = () => true }) {
  const [q, setQ] = useState(''), [sel, setSel] = useState(null);
  const t = q.trim().toLowerCase();
  const shown = state.lots.filter(l => inEst(l) && (!t || String(l.num).toLowerCase() === t || String(l.num).toLowerCase().startsWith(t) || (l.nombre || '').toLowerCase().includes(t)));
  const kgBy = {}, nBy = {};
  const gBy = {};
  state.silos.forEach(s => { kgBy[s.lot] = (kgBy[s.lot] || 0) + (+s.kg || 0); nBy[s.lot] = (nBy[s.lot] || 0) + 1; if (s.grano) (gBy[s.lot] || (gBy[s.lot] = new Set())).add(s.grano); });
  const selLot = state.lots.find(l => l.id === sel), selSilos = selLot ? state.silos.filter(s => s.lot === selLot.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const max = Math.max(1, ...Object.values(kgBy));
  return (
    <div className="screen">
      <div className="screen-head"><div><h1>Lotes</h1><p className="muted">{shown.length}{shown.length !== state.lots.length ? ` de ${state.lots.length}` : ''} lotes · {fmtNum(shown.reduce((a, l) => a + l.ha, 0))} ha</p></div></div>
      {state.lots.length > 0 && (
        <div className={`filters lots-filters ${estOpts ? 'has-est' : ''}`}>
          {estOpts && <Field label="Sección" className="f-inline"><Select prefix="Sección" active={est !== 'all'} value={est} options={estOpts} onChange={onEst} /></Field>}
          <Field label="Buscar lote" className="f-inline"><div className="input-ic"><Icon name="search" size={16} /><TextInput value={q} onChange={setQ} placeholder="Buscar por número o nombre" /></div></Field>
        </div>
      )}
      {!state.lots.length && <div className="empty"><Icon name="lots" size={28} /><p>No hay lotes cargados. Cargá el KML en la pestaña Mapas.</p></div>}
      {state.lots.length > 0 && !shown.length && <div className="empty"><Icon name="search" size={28} /><p>Ningún lote coincide.</p></div>}
      <div className="lot-grid">
        {shown.map(l => (
          <div className={`card lot-card ${isSiloLot(l) ? '' : 'is-casco'}`} key={l.id}>
            <button type="button" className="lot-card-main" onClick={() => (isSiloLot(l) ? setSel(l.id) : onShowLot(l.id))}>
              <span className="lot-card-num">{isSiloLot(l) ? l.num : String(l.num).slice(0, 2).toUpperCase()}</span>
              <span className="lot-card-info">
                <b>{isSiloLot(l) ? `${nBy[l.id] || 0} silo${nBy[l.id] === 1 ? '' : 's'}` : l.num}</b>
                <span className="muted small">{[estOpts && est === 'all' ? estanciaNombre(l, state) : '', `${fmtNum(l.ha, 0)} ha`, isSiloLot(l) ? (gBy[l.id] ? [...gBy[l.id]].join(', ') : l.nombre || '') : 'Sin silobolsas'].filter(Boolean).join(' · ')}</span>
              </span>
              {isSiloLot(l) && <span className={`lot-card-t ${kgBy[l.id] ? '' : 'is-zero'}`}>{fmtTon(kgBy[l.id] || 0)}</span>}
            </button>
            {onEditLot && <Button size="sm" variant="ghost" icon="gear" onClick={() => onEditLot(l.id)} aria-label={`Configurar ${lotName(l.num)}`} />}
            {isSiloLot(l) && kgBy[l.id] > 0 && <div className="lot-card-bar"><span style={{ width: `${((kgBy[l.id] || 0) / max) * 100}%` }} /></div>}
          </div>
        ))}
      </div>
      {selLot && (
        <Modal title={lotName(selLot.num)} subtitle={`${estanciaNombre(selLot, state) || state.estancia.nombre} · ${fmtNum(selLot.ha, 0)} ha`} onClose={() => setSel(null)}
          footer={<><Button icon="map" onClick={() => { setSel(null); onShowLot(selLot.id); }}>Ver en el mapa</Button>{onEditLot && <Button variant="ghost" icon="gear" onClick={() => { setSel(null); onEditLot(selLot.id); }}>Configurar</Button>}</>}>
          <div className="lot-sum">
            <div><b>{selSilos.length}</b><span>silobolsa{selSilos.length === 1 ? '' : 's'}</span></div>
            <div><b>{fmtTon(sumKg(selSilos))}</b><span>almacenadas</span></div>
            <div><b>{byGrano(selSilos).length}</b><span>grano{byGrano(selSilos).length === 1 ? '' : 's'}</span></div>
          </div>
          {selSilos.length ? <>
            <h3 className="sec-t">Por grano</h3>
            <GranoBreak silos={selSilos} state={state} />
            <h3 className="sec-t">Silobolsas</h3>
            <div className="mini-list">{selSilos.map(s => <SiloRow key={s.id} s={s} state={state} onClick={() => { setSel(null); onOpenSilo?.(s.id); }} />)}</div>
          </> : <div className="empty"><Icon name="silo" size={28} /><p>Todavía no hay silobolsas en este lote.</p></div>}
        </Modal>
      )}
    </div>
  );
}

/* Mini plano del lote con la esquina elegida */
function LotMini({ lot, vi, n }) {
  if (!lot) return <span className="geo-n">{n}</span>;
  const xs = lot.poly.map(p => p[0]), ys = lot.poly.map(p => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0 || 1, h = Math.max(...ys) - y0 || 1, k = 34 / Math.max(w, h);
  const P = p => [7 + (p[0] - x0) * k + (34 - w * k) / 2, 7 + (p[1] - y0) * k + (34 - h * k) / 2];
  const v = lot.poly[vi] ? P(lot.poly[vi]) : null;
  return (
    <svg className="geo-mini" width="48" height="48" viewBox="0 0 48 48" aria-label={`Punto ${n}`}>
      <polygon points={lot.poly.map(p => P(p).join(',')).join(' ')} />
      {v && <circle cx={v[0]} cy={v[1]} r="4.5" />}
      <text x="41" y="10">N</text><text x="5" y="10" className="geo-mini-n">{n}</text>
    </svg>
  );
}

// Fila editable de una sección (KML): nombre y sigla de los IDs de silobolsa
function EstanciaRow({ k, state, me, store, onState, isAdmin, lotes }) {
  const toast = useToast();
  const [f, setF] = useState(null);
  async function save() {
    try { onState(await store.importKml(buildKmlRename(state, k.id, f), me)); setF(null); toast(`Sección ${f.nombre} guardada`, 'ok'); } catch (e) { toast(e.message, 'error'); }
  }
  if (f) return (
    <div className="set-row est-edit">
      <Field label="Sección" className="grow"><TextInput value={f.nombre} onChange={v => setF(x => ({ ...x, nombre: v.slice(0, 60) }))} /></Field>
      <Field label="Sigla" className="kml-sigla" hint={`Ej: ${f.sigla || 'XX'}31001`}><TextInput value={f.sigla} onChange={v => setF(x => ({ ...x, sigla: v.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) }))} /></Field>
      <div className="row gap-s"><Button size="sm" onClick={() => setF(null)}>Cancelar</Button><Button size="sm" variant="primary" icon="check" onClick={save}>Guardar</Button></div>
    </div>
  );
  return (
    <div className="set-row">
      <span className="est-sig">{k.sigla}</span>
      <div className="grow"><b>{k.nombre}</b><span className="muted small">{lotes} lote{lotes === 1 ? '' : 's'} · IDs {k.sigla}{'{lote}{bolsa}'} · {k.archivo}</span></div>
      {isAdmin && <Button size="sm" variant="ghost" icon="edit" onClick={() => setF({ nombre: k.nombre, sigla: k.sigla })} aria-label={`Editar ${k.nombre}`} />}
    </div>
  );
}

// Grupo de Ajustes: título y descripción a la izquierda, controles a la derecha (fuera del componente para no perder el foco)
function Group({ icon, title, desc, children, id }) {
  return (
    <section className="set-group" aria-labelledby={`sg-${id}`}>
      <div className="set-group-head"><h3 id={`sg-${id}`}><Icon name={icon} size={18} />{title}</h3>{desc && <p className="muted small">{desc}</p>}</div>
      <div className="set-group-body">{children}</div>
    </section>
  );
}

// Forma de marcar propia (queda en este dispositivo); por defecto, la que eligió la empresa
function MarcadoPropio({ state }) {
  const [v, setV] = useState(marcadoPropio());
  const emp = MARCADOS.find(m => m.value === marcadoEmpresa(state))?.label;
  const ef = v === 'empresa' ? marcadoEmpresa(state) : v;
  return (
    <Group id="marcado-propio" icon="pin" title="Registro de silobolsas" desc="Cómo marcás cada bolsa con el GPS en este dispositivo.">
      <Field label="Forma de marcar" hint={ef === 'rapido' ? 'Rápido: un punto a la mitad de la bolsa (en una de 60 m, a los 30 m).' : 'Preciso: cabecera (A) y cola (B) de la bolsa.'}>
        <Segmented value={v} onChange={x => { setMarcadoPropio(x); setV(x); }} options={[{ value: 'empresa', label: `Empresa (${emp})` }, ...MARCADOS]} />
      </Field>
    </Group>
  );
}

/* ---------- Perfil: datos propios, contraseña y tema (cada usuario elige claro u oscuro) ---------- */
// App para Android: la APK con su número de versión (solo para clientes con cuenta)
function AppAndroid({ store }) {
  const toast = useToast(), [busy, setBusy] = useState(false);
  if (store?.mode === 'local') return null;
  async function bajar() {
    setBusy(true);
    try {
      const r = await store.apkLink();
      if (!r.url) { toast('Todavía no hay una versión publicada de la app', 'info'); return; }
      if (NATIVO) abrirAfuera(r.url); else location.href = r.url;
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  }
  return (
    <Group id="app" icon="phone" title="App para Android" desc="La app nativa usa el GPS, la cámara y las notificaciones del teléfono. Instalala encima de la anterior: no se borra nada.">
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <span className="muted">{NATIVO ? `Esta app: ${VERSION_TXT}` : `Versión actual: ${VERSION_TXT}`}</span>
        <Button icon="download" onClick={bajar} disabled={busy}>{busy ? 'Preparando…' : `Descargar ${VERSION_TXT}`}</Button>
      </div>
    </Group>
  );
}

export function ProfileScreen({ me, state, store, onState, onMe, theme, setTheme, onLogout, estActual, onChangeEst, onGo }) {
  const toast = useToast();
  const isAdmin = me.rol === 'admin';
  const nm = splitName(me);
  const [f, setF] = useState({ nombre: nm.nombre, apellido: nm.apellido, email: me.email || '', tel: me.tel || '', pass: '', pass2: '' });
  const dirty = f.nombre !== nm.nombre || f.apellido !== nm.apellido || f.email !== (me.email || '') || f.tel !== (me.tel || '') || f.pass;
  async function save() {
    if (!f.nombre.trim()) return toast('Escribí tu nombre', 'error');
    if (!f.apellido.trim()) return toast('Escribí tu apellido', 'error');
    if (f.pass && f.pass.length < 6) return toast('La contraseña debe tener al menos 6 caracteres', 'error');
    if (f.pass && f.pass !== f.pass2) return toast('Las contraseñas no coinciden', 'error');
    try {
      const out = await store.saveProfile({ user: me.user, nombre: f.nombre.trim(), apellido: f.apellido.trim(), rol: me.rol, email: f.email.trim(), tel: f.tel.trim(), ...(f.pass ? { pass: f.pass } : {}) }, me);
      onState(out.state); onMe(out.me); setF(x => ({ ...x, pass: '', pass2: '' })); toast('Perfil guardado', 'ok');
    } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div className="screen">
      <div className="screen-head"><div><h1>Perfil</h1><p className="muted">{me.user} · {isAdmin ? 'Administrador' : 'Supervisor'}</p></div>
        <Button variant="ghost" icon="logout" onClick={onLogout}>Cerrar sesión</Button></div>
      <div className="set-page">
        <Group id="perfil" icon="user" title="Mis datos" desc="Tu nombre aparece en el saludo y en cada silobolsa que registrás.">
          <div className="form-grid">
            <Field label="Nombre"><TextInput value={f.nombre} onChange={v => setF(x => ({ ...x, nombre: v.slice(0, 60) }))} autoComplete="given-name" /></Field>
            <Field label="Apellido"><TextInput value={f.apellido} onChange={v => setF(x => ({ ...x, apellido: v.slice(0, 60) }))} autoComplete="family-name" /></Field>
            <Field label="Email"><TextInput type="email" value={f.email} onChange={v => setF(x => ({ ...x, email: v.slice(0, 120) }))} placeholder="nombre@empresa.com" autoComplete="email" /></Field>
            <Field label="Celular"><TextInput type="tel" value={f.tel} onChange={v => setF(x => ({ ...x, tel: v.replace(/[^0-9+ ()-]/g, '').slice(0, 30) }))} placeholder="+54 9 11 1234 5678" autoComplete="tel" /></Field>
            <Field label="Usuario" hint="Lo asigna el administrador"><TextInput value={me.user} onChange={() => {}} disabled /></Field>
            <Field label="Nueva contraseña" hint="Dejalo vacío para no cambiarla"><TextInput type="password" value={f.pass} onChange={v => setF(x => ({ ...x, pass: v }))} placeholder="Mínimo 6 caracteres" autoComplete="new-password" /></Field>
            <Field label="Repetir contraseña"><TextInput type="password" value={f.pass2} onChange={v => setF(x => ({ ...x, pass2: v }))} autoComplete="new-password" disabled={!f.pass} /></Field>
          </div>
          <div className="row end"><Button variant="primary" icon="check" onClick={save} disabled={!dirty}>Guardar</Button></div>
        </Group>
        <Group id="tema" icon="sun" title="Apariencia" desc="Se guarda en tu usuario: la ves igual en todos tus dispositivos.">
          <Field label="Tema"><Segmented value={theme} onChange={setTheme} options={[{ value: 'light', label: 'Claro', icon: 'sun' }, { value: 'dark', label: 'Oscuro', icon: 'moon' }]} /></Field>
        </Group>
        <MarcadoPropio state={state} />
        <AppAndroid store={store} />
        {/* el supervisor trabaja con toda la estancia: la sección se detecta sola al registrar */}
        {isAdmin && onGo && (
          <div className="set-links only-mobile">
            <button type="button" className="set-link" onClick={() => onGo('usuarios')}><Icon name="users" size={18} /><span><b>Usuarios</b><small>Altas, roles y contactos</small></span><Icon name="chev" size={16} className="set-link-go" /></button>
            <button type="button" className="set-link" onClick={() => onGo('mapas')}><Icon name="map" size={18} /><span><b>Mapas</b><small>Mapas propios e imágenes sobre el satélite</small></span><Icon name="chev" size={16} className="set-link-go" /></button>
            <button type="button" className="set-link" onClick={() => onGo('ajustes')}><Icon name="gear" size={18} /><span><b>Ajustes</b><small>Empresa, secciones, lotes y datos</small></span><Icon name="chev" size={16} className="set-link-go" /></button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Usuarios (administrador) ---------- */
const EMPTY_USER = { user: '', nombre: '', apellido: '', email: '', tel: '', pass: '', rol: 'operador' };
export function UsersScreen({ state, me, store, onState }) {
  const toast = useToast();
  const [form, setForm] = useState(null); // null | { ...usuario, nuevo }
  const [del, setDel] = useState(null);
  async function run(fn, ok) { try { onState(await fn()); if (ok) toast(ok, 'ok'); return true; } catch (e) { toast(e.message, 'error'); return false; } }
  async function save() {
    const u = form;
    if (u.nuevo && u.user.length < 3) return toast('El usuario necesita al menos 3 caracteres', 'error');
    if (u.nuevo && state.users.some(x => x.user === u.user)) return toast('Ese usuario ya existe', 'error');
    if ((u.nuevo || u.pass) && u.pass.length < 6) return toast('La contraseña debe tener al menos 6 caracteres', 'error');
    const { nuevo, ...rec } = u; if (!rec.pass) delete rec.pass;
    if (await run(() => store.saveUser(rec, me), nuevo ? 'Usuario creado' : 'Usuario guardado')) setForm(null);
  }
  const rolTxt = r => (r === 'admin' ? 'Administrador' : 'Supervisor');
  return (
    <div className="screen">
      <div className="screen-head"><div><h1>Usuarios</h1><p className="muted">{state.users.length} usuario{state.users.length === 1 ? '' : 's'} · el supervisor elige su sección y registra silobolsas</p></div>
        {!form && <Button variant="primary" icon="plus" onClick={() => setForm({ ...EMPTY_USER, nuevo: true })}>Nuevo usuario</Button>}</div>
      {form && (
        <section className="user-form">
          <h3>{form.nuevo ? 'Nuevo usuario' : `Editar ${fullName(form)}`}</h3>
          <div className="form-grid">
            <Field label="Usuario" hint={form.nuevo ? 'Con esto ingresa (sin espacios)' : 'No se puede cambiar'}><TextInput value={form.user} onChange={v => setForm(x => ({ ...x, user: v.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30) }))} disabled={!form.nuevo} autoComplete="off" /></Field>
            <Field label="Nombre"><TextInput value={form.nombre} onChange={v => setForm(x => ({ ...x, nombre: v.slice(0, 60) }))} /></Field>
            <Field label="Apellido"><TextInput value={form.apellido} onChange={v => setForm(x => ({ ...x, apellido: v.slice(0, 60) }))} /></Field>
            <Field label="Email"><TextInput type="email" value={form.email} onChange={v => setForm(x => ({ ...x, email: v.slice(0, 120) }))} placeholder="nombre@empresa.com" /></Field>
            <Field label="Celular"><TextInput type="tel" value={form.tel} onChange={v => setForm(x => ({ ...x, tel: v.replace(/[^0-9+ ()-]/g, '').slice(0, 30) }))} placeholder="+54 9 11 1234 5678" /></Field>
            <Field label={form.nuevo ? 'Contraseña' : 'Nueva contraseña'} hint={form.nuevo ? 'Mínimo 6 caracteres' : 'Dejalo vacío para no cambiarla'}><TextInput type="password" value={form.pass} onChange={v => setForm(x => ({ ...x, pass: v }))} autoComplete="new-password" /></Field>
            <Field label="Rol"><Select value={form.rol} options={[{ value: 'operador', label: 'Supervisor', meta: 'registra silobolsas' }, { value: 'admin', label: 'Administrador', meta: 'gestiona todo' }]} onChange={v => setForm(x => ({ ...x, rol: v }))} disabled={form.user === me.user} /></Field>
          </div>
          <div className="row end gap-s"><Button onClick={() => setForm(null)}>Cancelar</Button><Button variant="primary" icon="check" onClick={save}>{form.nuevo ? 'Crear usuario' : 'Guardar'}</Button></div>
        </section>
      )}
      <div className="list-card user-list">
        {state.users.map(u => (
          <div className="user-row" key={u.user}>
            <span className="avatar sm">{(u.nombre || u.user).slice(0, 1).toUpperCase()}</span>
            <div className="user-row-main">
              <b>{fullName(u)}{u.user === me.user ? <span className="muted"> · vos</span> : null}</b>
              <span className="muted small">{[u.user, rolTxt(u.rol), u.email, u.tel].filter(Boolean).join(' · ')}</span>
            </div>
            {del === u.user ? <>
              <Button size="sm" onClick={() => setDel(null)}>No</Button>
              <Button size="sm" variant="danger" onClick={async () => { if (await run(() => store.deleteUser(u.user, me), 'Usuario eliminado')) setDel(null); }}>Eliminar</Button>
            </> : <>
              <Button size="sm" variant="ghost" icon="edit" onClick={() => setForm({ ...EMPTY_USER, ...u, ...splitName(u), pass: '', nuevo: false })} aria-label={`Editar a ${u.user}`} />
              {u.user !== me.user && <Button size="sm" variant="ghost" icon="trash" onClick={() => setDel(u.user)} aria-label={`Eliminar a ${u.user}`} />}
            </>}
          </div>
        ))}
      </div>
      <DevicesGroup state={state} me={me} store={store} />
    </div>
  );
}

/* ---------- Dispositivos: dónde se usa Acopia y bloqueo de un teléfono ---------- */
const hace = iso => {
  if (!iso) return '—';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 2) return 'activo ahora'; if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60); if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24); return d < 30 ? `hace ${d} día${d === 1 ? '' : 's'}` : fmtDay(isoDay(new Date(iso)));
};
function devName(x) {
  const ua = x.ua || '';
  const os = /Android/.test(ua) ? `Android${(ua.match(/Android ([\d.]+)/) || [])[1] ? ' ' + ua.match(/Android ([\d.]+)/)[1].split('.')[0] : ''}` : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Otro';
  const br = /EdgA?\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  const model = (x.modelo || '').split(' - ')[0];
  return x.tipo === 'apk' ? { t: 'App Android', d: [model, model ? '' : os].filter(Boolean).join(' ') || os } : x.tipo === 'pwa' ? { t: 'App instalada', d: [model, os].filter(Boolean).join(' · ') } : { t: br, d: [model, os].filter(Boolean).join(' · ') };
}
// estado del GPS que informa cada dispositivo (sirve para diagnosticar problemas de ubicación)
const GPS_TXT = g => { const [k, m] = String(g).split(' '); return ({ ok: `GPS ±${m} m`, sinsenal: 'GPS sin señal', apagado: 'ubicación del teléfono apagada', denegado: 'permiso de ubicación denegado', nogps: 'sin GPS' })[k] || ''; };
function DevicesGroup({ state, me, store }) {
  const toast = useToast();
  const [list, setList] = useState(null), [este, setEste] = useState(null), [ask, setAsk] = useState(null), [solo, setSolo] = useState('apk'), [busy, setBusy] = useState(false);
  const load = async () => { try { const r = await store.devices(); setList(r.items || []); setEste(r.este); } catch (e) { setList([]); toast(e.message, 'error'); } };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function set(x, bloqueado) {
    setBusy(true);
    try { const r = await store.setDevice(x.id, bloqueado); setList(r.items); setEste(r.este); toast(bloqueado ? 'Dispositivo deshabilitado' : 'Dispositivo habilitado de nuevo', 'ok'); setAsk(null); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  const quien = u => { const x = state.users.find(y => y.user === u); return x ? fullName(x) : u || '—'; };
  const items = (list || []).filter(x => solo === 'all' || x.tipo === 'apk');
  const nApk = (list || []).filter(x => x.tipo === 'apk').length, nOff = (list || []).filter(x => x.bloqueado).length;
  return (
    <section className="dev-sec" aria-labelledby="dev-h">
      <div className="dev-head">
        <div><h2 id="dev-h">Dispositivos</h2><p className="muted small">{list == null ? 'Cargando…' : `${nApk} con la app Android · ${(list || []).length} en total${nOff ? ` · ${nOff} deshabilitado${nOff === 1 ? '' : 's'}` : ''}`}</p></div>
        <Segmented size="sm" value={solo} onChange={setSolo} options={[{ value: 'apk', label: 'App Android' }, { value: 'all', label: 'Todos' }]} />
      </div>
      <div className="list-card dev-list">
        {list != null && !items.length && <div className="empty"><Icon name="phone" size={26} /><p>{solo === 'apk' ? 'Todavía nadie ingresó desde la app Android. Aparecen acá en cuanto alguien inicia sesión con la APK.' : 'Todavía no hay dispositivos registrados.'}</p></div>}
        {items.map(x => { const n = devName(x); const yo = x.id === este; return (
          <div className={`dev-row ${x.bloqueado ? 'is-off' : ''}`} key={x.id}>
            <span className={`dev-ic is-${x.tipo || 'web'}`} aria-hidden="true"><Icon name={x.tipo === 'apk' || x.tipo === 'pwa' || /Android|iPhone/.test(x.ua || '') ? 'phone' : 'monitor'} size={17} /></span>
            <div className="dev-main">
              <b>{n.t}{n.d ? <span className="muted"> · {n.d}</span> : null}{yo && <span className="dev-yo">este dispositivo</span>}</b>
              <span className="muted small">{quien(x.user)} · {x.bloqueado ? `deshabilitado ${hace(x.bloqueadoEn)}` : `último uso ${hace(x.ultimo)}`}{x.gps ? <> · <span className={`dev-gps is-${x.gps.split(' ')[0]}`}>{GPS_TXT(x.gps)}</span></> : null}</span>
            </div>
            <span className={`dev-state ${x.bloqueado ? 'is-off' : 'is-on'}`}>{x.bloqueado ? 'Deshabilitada' : 'Habilitada'}</span>
            {x.bloqueado
              ? <Button size="sm" variant="primary" icon="check" disabled={busy} onClick={() => set(x, false)}>Habilitar</Button>
              : <Button size="sm" variant="ghost" icon="close" disabled={busy || yo} title={yo ? 'Es el dispositivo que estás usando' : 'Bloquear el uso de la app en este dispositivo'} onClick={() => setAsk(x)}>Deshabilitar</Button>}
          </div>); })}
      </div>
      {ask && (
        <Modal title="Deshabilitar dispositivo" subtitle={`${devName(ask).t}${devName(ask).d ? ' · ' + devName(ask).d : ''} · ${quien(ask.user)}`} onClose={() => setAsk(null)}
          footer={<><Button variant="ghost" onClick={() => setAsk(null)}>Cancelar</Button><Button variant="danger" icon="close" disabled={busy} onClick={() => set(ask, true)}>Deshabilitar</Button></>}>
          <p>La app deja de funcionar en este dispositivo al instante: no puede ver ni cargar datos, aunque vuelva a iniciar sesión. Los datos que ya cargó se conservan.</p>
          <p className="muted">Podés volver a habilitarlo cuando quieras con el botón «Habilitar».</p>
        </Modal>
      )}
    </section>
  );
}

/* ---------- Pantalla Ajustes ---------- */
export function SettingsScreen({ state, me, store, geo, gps, captureFix, theme, setTheme, onState, onLogout, mode, onGoMapas, estActual, onChangeEst }) {
  const toast = useToast();
  const isAdmin = me.rol === 'admin';
  const [pts, setPts] = useState(() => migrateGeoref(state.georef, state.lots).points.map(p => ({ ...p, lat: p.lat ?? '', lng: p.lng ?? '' })));
  const [taking, setTaking] = useState(null);
  const [est, setEst] = useState({ nombre: state.estancia.nombre, sigla: state.estancia.sigla });
  const [nu, setNu] = useState({ user: '', nombre: '', pass: '', rol: 'operador' });
  const [myPass, setMyPass] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const imp = useRef(null);
  const lotOpts = state.lots.map(l => ({ value: l.num, label: `Lote ${l.num}`, meta: `${l.ha} ha` }));
  const cornersOf = num => { const l = state.lots.find(x => x.num === num); return l ? lotCorners(l) : []; };
  const resid = Object.fromEntries((geo?.residuals || []).map(r => [r.key, r.m]));
  const setPt = (i, patch) => setPts(a => a.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const choose = (i, lote, vi) => {
    const cs = cornersOf(lote), c = cs.find(x => x.vi === vi) || cs[0];
    setPt(i, { lote, vi: c.vi, key: pointKey(lote, c.vi), map: c.map, label: `Lote ${lote} · ${c.label}` });
  };
  const addPt = () => {
    const used = new Set(pts.map(p => p.key));
    for (const l of state.lots) for (const c of lotCorners(l)) {
      const k = pointKey(l.num, c.vi);
      if (!used.has(k)) { setPts(a => [...a, { key: k, lote: l.num, vi: c.vi, map: c.map, label: `Lote ${l.num} · ${c.label}`, lat: '', lng: '', acc: null, at: null }]); return; }
    }
  };

  const declared = state.lots.reduce((a, l) => a + l.ha, 0);
  const measured = geo ? state.lots.reduce((a, l) => a + areaHa(l.poly, geo), 0) : null;

  async function take(i) {
    setTaking(i);
    try {
      const fx = await captureFix(7000);
      setPts(a => a.map((p, j) => (j === i ? { ...p, lat: fx.lat.toFixed(7), lng: fx.lng.toFixed(7), acc: Math.round(fx.acc), at: new Date().toISOString() } : p)));
      toast(`Punto ${i + 1} tomado (±${Math.round(fx.acc)} m)`, 'ok');
    } catch (e) { toast(e.message, 'error'); } finally { setTaking(null); }
  }
  async function saveGeo() {
    const out = pts.map(p => {
      const lat = p.lat === '' ? null : Number(String(p.lat).replace(',', '.')), lng = p.lng === '' ? null : Number(String(p.lng).replace(',', '.'));
      return { key: p.key, lote: p.lote, vi: p.vi, label: p.label, map: p.map, lat, lng, acc: p.acc ?? null, at: p.at ?? null };
    });
    if (out.some(p => !p.lote)) return toast('Elegí lote y esquina en todos los puntos', 'error');
    if (out.some(p => (p.lat !== null && !(Math.abs(p.lat) <= 90)) || (p.lng !== null && !(Math.abs(p.lng) <= 180)))) return toast('Coordenadas fuera de rango', 'error');
    if (new Set(out.map(p => p.key)).size < out.length) return toast('Hay dos puntos en la misma esquina', 'error');
    try { onState(await store.saveGeoref({ points: out }, me)); toast('Georreferencia guardada', 'ok'); } catch (e) { toast(e.message, 'error'); }
  }
  const clearPt = i => setPt(i, { lat: '', lng: '', acc: null, at: null });
  const done = pts.filter(p => p.lat !== '' && p.lng !== '').length;

  async function run(fn, ok) { try { onState(await fn()); if (ok) toast(ok, 'ok'); return true; } catch (e) { toast(e.message, 'error'); return false; } }

  function download(name, text, type) {
    guardarArchivo(new Blob([text], { type }), name).catch(e => toast(e.message, 'error'));
  }
  const exportJson = () => { const { users, ...rest } = state; download(`acopia-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(rest, null, 1), 'application/json'); };
  async function importJson(e) {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    try { const data = JSON.parse(await file.text()); await run(() => store.importData(data, me), 'Datos importados'); } catch { toast('El archivo no es un JSON válido', 'error'); }
  }

  const kmls = state.georef?.kmls || [];
  const [newUser, setNewUser] = useState(false);

  return (
    <div className="screen">
      <div className="screen-head"><div><h1>Ajustes</h1><p className="muted">{state.estancia.nombre} · {mode === 'local' ? 'Modo local: los datos quedan en este dispositivo' : 'Conectado al servidor'}</p></div></div>
      <div className="set-page">
        <Group id="empresa" icon="silo" title="Empresa" desc="Nombre que se muestra junto al logo y sigla para lotes cargados a mano.">
          <div className="form-grid">
            <Field label="Nombre de la empresa"><TextInput value={est.nombre} onChange={v => setEst(x => ({ ...x, nombre: v.slice(0, 60) }))} disabled={!isAdmin} /></Field>
            <Field label="Sigla por defecto" hint="Para lotes que no vienen de un KML"><TextInput value={est.sigla} onChange={v => setEst(x => ({ ...x, sigla: v.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) }))} disabled={!isAdmin} /></Field>
          </div>
          {isAdmin && (est.nombre !== state.estancia.nombre || est.sigla !== state.estancia.sigla) && <div className="row end"><Button variant="primary" icon="check" onClick={() => { if (!est.nombre.trim() || !est.sigla) return toast('Completá nombre y sigla', 'error'); run(() => store.saveEstancia(est, me), 'Guardado'); }}>Guardar</Button></div>}
        </Group>

        <VariedadesGroup state={state} store={store} onState={onState} />

        <Group id="marcado" icon="pin" title="Registro de silobolsas" desc="Forma predeterminada de marcar cada bolsa con el GPS. Cada persona puede elegir otra desde su Perfil.">
          <Field label="Forma de marcar" hint={marcadoEmpresa(state) === 'rapido' ? 'Un solo punto, tomado a la mitad de la bolsa (en una de 60 m, a los 30 m). Es la más ágil.' : 'Dos puntos: cabecera (A) y cola (B). Registra el largo y la orientación exactos.'}>
            <Segmented value={marcadoEmpresa(state)} onChange={v => isAdmin && run(() => store.saveConfig({ marcado: v }, me), v === 'rapido' ? 'Marcado rápido predeterminado' : 'Marcado preciso predeterminado')} options={MARCADOS} />
          </Field>
        </Group>

        <Group id="estancia" icon="map" title="Secciones" desc="Cada KML es una sección con sus lotes y su sigla: los silos de Los Gatos se numeran LG + lote + bolsa (LG31010).">
          {kmls.length > 0 && (
            <div className="set-list">
              {kmls.map(k => <EstanciaRow key={k.id} k={k} state={state} me={me} store={store} onState={onState} isAdmin={isAdmin} lotes={state.lots.filter(l => l.kml === k.id).length} />)}
            </div>
          )}
          {!kmls.length && <p className="muted small">Todavía no hay secciones: cargá un KML en la pestaña Mapas.</p>}
        </Group>

        {state.georef?.mode === 'kml' ? (
          <Group id="lotes" icon="gps" title="Lotes y ubicación" desc="Los lotes vienen de KML en coordenadas reales; las silobolsas se ubican con el GPS.">
            <div className="set-stats">
              <div><span className="muted small">KML cargados</span><b>{kmls.length}</b></div>
              <div><span className="muted small">Lotes</span><b>{state.lots.length}</b></div>
              <div><span className="muted small">Superficie medida</span><b>{measured ? `${fmtNum(measured)} ha` : '—'}</b></div>
            </div>
            {measured && <p className="muted small">Declarada en los lotes: {fmtNum(declared)} ha.</p>}
            {onGoMapas && <div><Button icon="layers" onClick={onGoMapas}>Administrar KML y mapas</Button></div>}
          </Group>
        ) : (
          <Group id="lotes" icon="gps" title="Puntos de control" desc="Solo para el plano digitalizado. Con un KML no hacen falta.">
            <div className="row"><span className={`badge ${geo ? 'badge-ok' : ''}`}>{geo ? `Activa · ${geo.count} puntos` : `${done}/4 mínimo`}</span></div>
          <p className="muted small">Elegí cualquier lote y su esquina (N, NE, E, SE, S, SO, O, NO), parate en ese punto y tocá el ícono de ubicación. Con 4 puntos el plano se ubica sobre el satélite; con más puntos el ajuste es más preciso y se informa el desvío de cada uno.</p>
          <div className="geo-pts">
            {pts.map((p, i) => {
              const lot = state.lots.find(l => l.num === p.lote);
              const cs = cornersOf(p.lote);
              return (
                <div className="geo-pt" key={i}>
                  <div className="geo-pt-head">
                    <LotMini lot={lot} vi={p.vi} n={i + 1} />
                    <Field label="Lote" className="grow"><Select value={p.lote} options={lotOpts} onChange={v => choose(i, v, 0)} disabled={!isAdmin} /></Field>
                    <Field label="Esquina" className="grow"><Select value={p.vi} options={cs.map(c => ({ value: c.vi, label: c.label }))} onChange={v => choose(i, p.lote, v)} disabled={!isAdmin} /></Field>
                  </div>
                  <div className="geo-pt-row">
                    <Field label="Latitud"><TextInput value={p.lat} onChange={v => setPt(i, { lat: v })} inputMode="text" placeholder="-36.1234567" disabled={!isAdmin} /></Field>
                    <Field label="Longitud"><TextInput value={p.lng} onChange={v => setPt(i, { lng: v })} inputMode="text" placeholder="-60.1234567" disabled={!isAdmin} /></Field>
                    <div className="geo-act">
                      <Button variant="primary" icon="gps" onClick={() => take(i)} disabled={!isAdmin || taking !== null} aria-label={`Usar mi ubicación para el punto ${i + 1}`}>{taking === i ? 'Tomando…' : null}</Button>
                      {isAdmin && (p.lat !== '' || p.lng !== '') && <Button variant="ghost" icon="close" onClick={() => clearPt(i)} aria-label="Borrar coordenadas" />}
                      {isAdmin && pts.length > 4 && <Button variant="ghost" icon="trash" onClick={() => setPts(a => a.filter((_, j) => j !== i))} aria-label="Quitar punto" />}
                    </div>
                  </div>
                  <div className="geo-meta muted small">
                    {p.acc != null && <span>GPS ±{p.acc} m · {fmtDate(p.at)}</span>}
                    {resid[p.key] != null && geo.count > 4 && <span className={resid[p.key] > 15 ? 'warn' : ''}>Desvío del ajuste: {fmtNum(resid[p.key], 1)} m</span>}
                  </div>
                </div>
              );
            })}
          </div>
          {isAdmin && pts.length < 12 && <Button icon="plus" onClick={addPt}>Agregar punto de control</Button>}
          {measured && <p className="small">Superficie calculada: <b>{fmtNum(measured)} ha</b> · declarada {fmtNum(declared)} ha ({measured >= declared ? '+' : ''}{fmtNum(((measured - declared) / declared) * 100, 1)} %)</p>}
          <div className="row end gap-s">
            {gps && <span className="muted small grow">Tu GPS: ±{Math.round(gps.acc)} m</span>}
            {isAdmin && <Button variant="primary" icon="check" onClick={saveGeo}>Guardar georreferencia</Button>}
          </div>
          </Group>
        )}

        <Group id="datos" icon="download" title="Datos" desc={mode === 'local' ? 'Exportá un respaldo seguido: los datos solo están en este dispositivo.' : 'Respaldo completo de lotes, silobolsas y mapas.'}>
          <div className="row wrap gap-s">
            <Button icon="download" onClick={exportJson}>Exportar respaldo</Button>
            {isAdmin && <Button icon="upload" onClick={() => imp.current.click()}>Importar respaldo</Button>}
            <input ref={imp} type="file" accept="application/json,.json" hidden onChange={importJson} />
          </div>
          {isAdmin && mode === 'local' && (
            <div className="set-danger">
              {!confirmReset ? <Button variant="ghost" icon="trash" onClick={() => setConfirmReset(true)}>Restablecer datos locales</Button> : (
                <div className="row wrap gap-s"><span className="small">¿Borrar todo lo guardado en este dispositivo?</span><Button onClick={() => setConfirmReset(false)}>No</Button><Button variant="danger" onClick={() => { store.resetLocal(); location.reload(); }}>Sí, borrar</Button></div>
              )}
            </div>
          )}
        </Group>
        {isAdmin && <PruebaGroup state={state} store={store} geo={geo} me={me} onState={onState} />}
        {isAdmin && mode !== 'local' && <ContactsGroup store={store} />}
      </div>
    </div>
  );
}

/* ---------- Silobolsas de prueba: simulación sobre los lotes reales ---------- */
function PruebaGroup({ state, store, geo, me, onState }) {
  const toast = useToast();
  const secs = estancias(state), [sec, setSec] = useState('all'), [busy, setBusy] = useState(false), [ask, setAsk] = useState(null);
  const cargadas = state.silos.filter(s => s.prueba).length;
  const plan = useMemo(() => simularSilos(state, geo, { seccion: sec, variedades: variedadesOf(state) }), [state.lots, state.georef, sec, geo]); // eslint-disable-line
  const run = async quitar => {
    setBusy(true); setAsk(null);
    try {
      onState(await store.pruebaSilos(quitar ? { quitar: true } : { silos: plan.silos }, me));
      toast(quitar ? 'Silobolsas de prueba quitadas' : `${plan.silos.length} silobolsas de prueba agregadas`, 'ok');
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Group id="prueba" icon="silo" title="Silobolsas de prueba" desc="Simula una campaña sobre tus lotes para ver el mapa, el panel y las estadísticas con datos. Cada lote lleva una sola variedad, por franjas de 3 a 6 lotes vecinos.">
      <div className="form-grid">
        {secs.length > 1 && <Field label="Sección"><Select value={sec} onChange={setSec} options={[{ value: 'all', label: 'Todas las secciones' }, ...secs.map(x => ({ value: x.id, label: x.nombre }))]} /></Field>}
        <Field label="Se van a agregar"><p className="prueba-plan"><b>{fmtNum(plan.silos.length)}</b> silobolsas en <b>{plan.lotes}</b> lotes</p></Field>
      </div>
      <p className="muted small">Quedan marcadas como prueba: se quitan todas con un botón y las silobolsas reales no se tocan.{cargadas ? ` Hoy hay ${fmtNum(cargadas)} de prueba cargadas.` : ''}</p>
      <div className="row wrap gap-s">
        <Button variant="primary" icon="plus" disabled={busy || !plan.silos.length} onClick={() => setAsk('cargar')}>Agregar silobolsas de prueba</Button>
        {cargadas > 0 && <Button variant="ghost" icon="trash" disabled={busy} onClick={() => setAsk('quitar')}>Quitar las de prueba</Button>}
      </div>
      {ask && (
        <Modal title={ask === 'quitar' ? 'Quitar silobolsas de prueba' : 'Agregar silobolsas de prueba'} onClose={() => setAsk(null)}
          footer={<><Button onClick={() => setAsk(null)}>Cancelar</Button><Button variant={ask === 'quitar' ? 'danger' : 'primary'} onClick={() => run(ask === 'quitar')}>{ask === 'quitar' ? 'Quitar' : 'Agregar'}</Button></>}>
          <p>{ask === 'quitar' ? `Se quitan las ${fmtNum(cargadas)} silobolsas de prueba. Las reales quedan como están.` : `Se agregan ${fmtNum(plan.silos.length)} silobolsas simuladas en ${plan.lotes} lotes. Aparecen en el mapa, el panel, los informes y las estadísticas hasta que las quites.`}</p>
        </Modal>
      )}
    </Group>
  );
}

/* ---------- Variedades de la empresa ---------- */
function VariedadesGroup({ state, store, onState }) {
  const toast = useToast();
  const list = variedadesOf(state);
  const [nueva, setNueva] = useState(''), [edit, setEdit] = useState(null), [del, setDel] = useState(null), [busy, setBusy] = useState(false);
  const uso = v => state.silos.filter(s => s.grano === v).length;
  const save = async (l, renames, msg) => {
    setBusy(true);
    try { onState(await store.saveVariedades(l, renames)); toast(msg, 'ok'); return true; } catch (e) { toast(e.message, 'error'); return false; } finally { setBusy(false); }
  };
  const add = async () => {
    const v = nueva.trim().slice(0, 30); if (!v) return;
    if (list.some(x => x.toLowerCase() === v.toLowerCase())) return toast(`«${v}» ya está en la lista`, 'error');
    if (await save([...list, v], [], `Variedad «${v}» agregada`)) setNueva('');
  };
  const rename = async () => {
    const v = edit.v.trim().slice(0, 30); if (!v || v === edit.old) return setEdit(null);
    if (list.some(x => x !== edit.old && x.toLowerCase() === v.toLowerCase())) return toast(`«${v}» ya está en la lista`, 'error');
    if (await save(list.map(x => (x === edit.old ? v : x)), [[edit.old, v]], `Renombrada a «${v}»`)) setEdit(null);
  };
  return (
    <Group id="variedades" icon="silo" title="Variedades" desc="Las variedades de semilla o grano que usa tu empresa. Aparecen al registrar cada silobolsa y en los filtros.">
      <div className="var-list">
        {list.map(v => {
          const n = uso(v);
          return (
            <div className="var-row" key={v}>
              {edit?.old === v ? (
                <form className="var-edit" onSubmit={e => { e.preventDefault(); rename(); }}>
                  <TextInput value={edit.v} onChange={x => setEdit(y => ({ ...y, v: x.slice(0, 30) }))} autoFocus aria-label={`Nuevo nombre para ${v}`} />
                  <Button size="sm" onClick={() => setEdit(null)}>Cancelar</Button><Button size="sm" variant="primary" type="submit" disabled={busy}>Guardar</Button>
                </form>
              ) : del === v ? (
                <div className="var-edit">
                  <span className="var-q">{n ? `¿Quitar «${v}»? Las ${n} bolsa${n === 1 ? '' : 's'} registrada${n === 1 ? '' : 's'} la conservan.` : `¿Quitar «${v}»?`}</span>
                  <Button size="sm" onClick={() => setDel(null)}>No</Button>
                  <Button size="sm" variant="danger" disabled={busy} onClick={async () => { if (await save(list.filter(x => x !== v), [], `«${v}» quitada`)) setDel(null); }}>Quitar</Button>
                </div>
              ) : (
                <>
                  <span className="var-name"><b>{v}</b><small className="muted">{n ? `${n} bolsa${n === 1 ? '' : 's'}` : 'Sin bolsas'}</small></span>
                  <Button size="sm" variant="ghost" icon="edit" onClick={() => { setDel(null); setEdit({ old: v, v }); }} aria-label={`Renombrar ${v}`} />
                  <Button size="sm" variant="ghost" icon="trash" disabled={list.length <= 1} onClick={() => { setEdit(null); setDel(v); }} aria-label={`Quitar ${v}`} />
                </>
              )}
            </div>
          );
        })}
      </div>
      <form className="var-add" onSubmit={e => { e.preventDefault(); add(); }}>
        <Field label="Nueva variedad"><TextInput value={nueva} onChange={v => setNueva(v.slice(0, 30))} placeholder="Ej: Soja DM 46i20, Maíz DK 72-10" /></Field>
        <Button variant="primary" icon="plus" type="submit" disabled={busy || !nueva.trim()}>Agregar</Button>
      </form>
    </Group>
  );
}

/* ---------- Consultas recibidas desde el formulario de la web ---------- */
function ContactsGroup({ store }) {
  const toast = useToast();
  const [items, setItems] = useState(null), [open, setOpen] = useState(null);
  useEffect(() => { store.contacts().then(setItems).catch(() => setItems([])); }, [store]);
  const upd = async (id, ch) => { try { setItems(await store.contactUpdate(id, ch)); if (ch.borrar) toast('Consulta eliminada'); } catch (e) { toast(e.message, 'error'); } };
  const nuevas = (items || []).filter(c => !c.leida).length;
  return (
    <Group id="consultas" icon="users" title="Consultas y demos" desc={items == null ? 'Cargando…' : items.length ? `${items.length} recibida${items.length === 1 ? '' : 's'}${nuevas ? ` · ${nuevas} sin leer` : ''}. Si cargás tu email en Perfil, también te llegan por correo.` : 'Todavía no hay consultas ni pedidos de demo desde la web.'}>
      {(items || []).map(c => (
        <div className={`contact-row ${c.leida ? '' : 'is-new'}`} key={c.id}>
          <button type="button" className="contact-main" aria-expanded={open === c.id} onClick={() => { setOpen(open === c.id ? null : c.id); if (!c.leida) upd(c.id, { leida: true }); }}>
            <b>{c.nombre} {c.apellido}{c.tipo === 'demo' && <span className="prio-tag is-alta">Demo 10 días</span>}</b><span className="muted small">{c.empresa} · {fmtDate(c.fecha)}</span>
          </button>
          {open === c.id && (
            <div className="contact-body">
              <dl className="card-facts">
                <div><dt>Email</dt><dd><a href={`mailto:${c.email}`}>{c.email}</a></dd></div>
                <div><dt>Celular</dt><dd><a href={`tel:${c.tel.replace(/[^\d+]/g, '')}`}>{c.tel}</a></dd></div>
                <div><dt>Nos conoció por</dt><dd>{c.fuente || '—'}</dd></div>
                {c.mensaje && <div className="span-2"><dt>Mensaje</dt><dd className="card-obs">{c.mensaje}</dd></div>}
              </dl>
              <div className="row gap-s"><Button size="sm" variant="ghost" onClick={() => upd(c.id, { leida: false })}>Marcar sin leer</Button><Button size="sm" variant="ghost" icon="trash" onClick={() => upd(c.id, { borrar: true })}>Eliminar</Button></div>
            </div>
          )}
        </div>
      ))}
    </Group>
  );
}

/* ---------- Mapas propios: subida con barra de proceso ---------- */
const STAGES = [['convert', 'Convertir'], ['ready', 'Revisar'], ['upload', 'Subir']];
export function MapsScreen({ state, me, job, onPick, onJobChange, onCancel, onSend, onShowMap, onAdjustMap, onEditMap, geo, store, onState, onShowLots, urls = {} }) {
  const isAdmin = me.rol === 'admin';
  const inp = useRef(null);
  const maps = [...(state.maps || [])].sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  const busy = job && (job.stage === 'convert' || job.stage === 'upload');
  const idx = job ? Math.max(0, STAGES.findIndex(s => s[0] === job.stage)) : -1;
  const sizeMb = job?.res ? (job.res.dataUrl.length * 0.75) / 1048576 : 0;
  // listado general
  const [q, setQ] = useState(''), [orden, setOrden] = useState('fecha'), [sel, setSel] = useState(null);
  const [imgs, setImgs] = useState(true), [focus, setFocus] = useState(null), [delMap, setDelMap] = useState(null);
  const toast = useToast();
  async function borrarMapa(m) {
    try { onState(await store.deleteMap(m.id, me)); setDelMap(null); if (sel === m.id) setSel(null); toast(`«${m.nombre}» eliminado`, 'ok'); } catch (e) { toast(e.message, 'error'); }
  }
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const r = (state.maps || []).map(m => ({ ...m, tipo: m.tipo || (m.crs ? 'GeoTIFF' : 'Imagen'), ha: geodesicHa(m.corners) }))
      .filter(m => !t || `${m.nombre} ${m.tipo} ${m.crs || ''} ${fmtFecha(m.fecha)}`.toLowerCase().includes(t));
    const cmp = { fecha: (a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')), nombre: (a, b) => a.nombre.localeCompare(b.nombre, 'es'), ha: (a, b) => b.ha - a.ha }[orden];
    return r.sort(cmp);
  }, [state.maps, q, orden]);
  const totalHa = rows.reduce((a, m) => a + m.ha, 0);
  const fechas = (state.maps || []).map(m => m.fecha).filter(Boolean).sort();
  const pickMap = id => { setSel(id); if (id) setFocus({ id, t: Date.now() }); };
  return (
    <div className="screen maps-screen">
      <div className="screen-head"><div><h1>Mapas</h1><p className="muted">{maps.length} {maps.length === 1 ? 'mapa cargado' : 'mapas cargados'}{fechas.length ? ` · ${fmtFecha(fechas[0])} a ${fmtFecha(fechas[fechas.length - 1])}` : ''}</p></div></div>
      <div className="maps-layout">
        <div className="maps-main">
          <section className="card glob-sec">
            <div className="glob-head">
              <h3><Icon name="map" size={18} /> Mapa global</h3>
              <div className="row gap-s">
                <Segmented size="sm" value={imgs} onChange={setImgs} options={[{ value: true, label: 'Imágenes' }, { value: false, label: 'Contornos' }]} />
                <Button size="sm" variant="ghost" icon="target" onClick={() => { setSel(null); setFocus({ id: 'all', t: Date.now() }); }} aria-label="Ver todos los mapas" />
              </div>
            </div>
            <GlobalMap maps={state.maps || []} urls={urls} lots={state.lots} geo={geo} selected={sel} onSelect={id => setSel(id)} showImages={imgs} focus={focus} />
          </section>
          <section className="card set-sec maps-list-sec">
            <div className="panel-head"><h3><Icon name="layers" size={18} /> Mapas cargados</h3><span className="badge">{rows.length}{rows.length !== maps.length ? ` de ${maps.length}` : ''}</span></div>
            {maps.length > 0 && (
              <div className="maps-filters">
                <Field label="Buscar"><TextInput value={q} onChange={setQ} placeholder="Nombre, tipo o fecha" /></Field>
                <Field label="Ordenar por"><Select value={orden} onChange={setOrden} options={[{ value: 'fecha', label: 'Más recientes' }, { value: 'nombre', label: 'Nombre' }, { value: 'ha', label: 'Superficie' }]} /></Field>
              </div>
            )}
            <div className="maps-list" role="list">
              {rows.map(m => (
                <div key={m.id} role="listitem" className={`maps-item ${sel === m.id ? 'is-sel' : ''}`}>
                  <button type="button" className="maps-item-main" onClick={() => pickMap(sel === m.id ? null : m.id)} aria-pressed={sel === m.id}>
                    <span className="maps-thumb">{urls[m.id] ? <img src={urls[m.id]} alt="" loading="lazy" /> : <Icon name="layers" size={18} />}</span>
                    <span className="maps-info">
                      <b>{m.nombre}</b>
                      <span className="muted small">{fmtFecha(m.fecha)} · {m.tipo}{m.crs ? ` ${m.crs}` : ' · ubicado a mano'}</span>
                      <span className="muted small">{fmtNum(m.ha, m.ha < 10 ? 1 : 0)} ha{m.peso ? ` · ${fmtNum(m.peso / 1048576, 1)} MB` : ''}{m.original ? ` · ${m.original[0]}×${m.original[1]} px` : ''}</span>
                    </span>
                  </button>
                  {delMap === m.id ? (
                    <div className="row gap-s"><Button size="sm" onClick={() => setDelMap(null)}>No</Button><Button size="sm" variant="danger" onClick={() => borrarMapa(m)}>Eliminar</Button></div>
                  ) : (
                    <div className="maps-act">
                      <Button size="sm" variant="ghost" icon="sat" onClick={() => onShowMap(m.id)} aria-label={`Ver ${m.nombre} en el mapa satelital`} />
                      {isAdmin && <Button size="sm" variant="ghost" icon="move" onClick={() => onAdjustMap(m.id)} aria-label={`Ajustar posición de ${m.nombre}`} />}
                      {isAdmin && <Button size="sm" variant="ghost" icon="edit" onClick={() => onEditMap(m.id)} aria-label={`Renombrar ${m.nombre}`} />}
                      {isAdmin && <Button size="sm" variant="ghost" icon="trash" onClick={() => setDelMap(m.id)} aria-label={`Eliminar ${m.nombre}`} />}
                    </div>
                  )}
                </div>
              ))}
              {!maps.length && <p className="muted small">Todavía no hay mapas cargados.{isAdmin ? ' Subí el primero desde «Subir mapa».' : ''}</p>}
              {maps.length > 0 && !rows.length && <p className="muted small">Ningún mapa coincide con la búsqueda.</p>}
            </div>
            {rows.length > 1 && <p className="muted small">Superficie cubierta: {fmtNum(totalHa)} ha (sumando mapas, con superposiciones).</p>}
          </section>
        </div>
        <div className="maps-side">
        {isAdmin && <KmlImport state={state} me={me} geo={geo} store={store} onState={onState} onShowLots={onShowLots} />}
        {isAdmin && (
          <section className="card set-sec">
            <div className="panel-head"><h3><Icon name="upload" size={18} /> Subir mapa</h3></div>
            <p className="muted small">Formatos: <b>GeoTIFF</b> (WGS84, UTM o POSGAR: se ubica solo), <b>PDF</b>, <b>JPG</b>, <b>PNG</b> o <b>WebP</b>. Los PDF e imágenes se ubican después arrastrando sus esquinas sobre el satélite. Podés seguir usando la app mientras se procesa.</p>
            {!job && (
              <button type="button" className="dropzone" onClick={() => inp.current.click()}>
                <Icon name="upload" size={26} /><b>Elegir archivo</b><span className="muted small">TIF · PDF · JPG · PNG · WebP</span>
              </button>
            )}
            <input ref={inp} type="file" accept=".tif,.tiff,.pdf,application/pdf,image/tiff,image/jpeg,image/png,image/webp" hidden onChange={e => { const fl = e.target.files?.[0]; e.target.value = ''; if (fl) onPick(fl); }} />
            {job && (
              <div className="job">
                <div className="job-head"><Icon name="layers" size={18} /><b className="grow">{job.file.name}</b><span className="muted small">{fmtNum(job.file.size / 1048576, 1)} MB</span></div>
                <ol className="steps">
                  {STAGES.map((s, i) => <li key={s[0]} className={i < idx ? 'is-done' : i === idx ? (job.stage === 'error' ? 'is-err' : 'is-on') : ''}><i>{i < idx ? '✓' : i + 1}</i><span>{s[1]}</span></li>)}
                </ol>
                {job.stage !== 'error' && (
                  <>
                    <div className="pbar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(job.pct)}><div className="pbar-fill" style={{ width: `${Math.max(2, job.pct)}%` }} /></div>
                    <div className="pbar-txt"><span className="row gap-s">{busy && <span className="spinner sm" />}{job.stage === 'upload' ? `Subiendo al servidor… ${Math.round(job.pct)} %` : job.stage === 'convert' ? `${job.step} · ${Math.round(job.pct)} %` : 'Lista para subir'}</span></div>
                  </>
                )}
                {job.stage === 'error' && <div className="form-err"><Icon name="alert" size={16} />{job.error}</div>}
                {job.stage !== 'error' && (
                  <div className="form-grid">
                    <Field label="Nombre"><TextInput value={job.nombre} onChange={v => onJobChange({ nombre: v })} placeholder="Ej: Vuelo lote 16" disabled={job.stage === 'upload'} /></Field>
                    <Field label="Fecha del vuelo / imagen" hint="dd/mm/aaaa"><TextInput value={job.fecha} onChange={v => onJobChange({ fecha: v.replace(/[^\d/]/g, '').slice(0, 10) })} inputMode="numeric" placeholder="21/10/2026" disabled={job.stage === 'upload'} /></Field>
                  </div>
                )}
                {job.res && job.stage !== 'error' && (
                  <>
                    <div className="map-prev"><img src={job.res.dataUrl} alt="Vista previa del mapa" /></div>
                    <div className="loc-box">
                      <Icon name={job.res.corners ? 'gps' : 'move'} size={18} />
                      <div className="loc-txt">
                        {job.res.corners ? <span>Georreferenciado · {job.res.crs} · se ubica solo en el satélite</span>
                          : <span>Sin coordenadas: después de subirlo lo ubicás arrastrando sus esquinas sobre el satélite</span>}
                        <span className="muted small">{job.res.original[0]}×{job.res.original[1]}{job.res.pages > 1 ? ` · página 1 de ${job.res.pages}` : ''} → {job.res.w}×{job.res.h} px · {fmtNum(sizeMb, 1)} MB</span>
                      </div>
                    </div>
                  </>
                )}
                <div className="row end gap-s">
                  <Button onClick={onCancel} disabled={job.stage === 'upload'}>{job.stage === 'error' ? 'Cerrar' : 'Cancelar'}</Button>
                  {job.stage === 'ready' && <Button variant="primary" icon="upload" onClick={onSend}>Subir mapa</Button>}
                </div>
              </div>
            )}
          </section>
        )}
        </div>
      </div>
    </div>
  );
}
