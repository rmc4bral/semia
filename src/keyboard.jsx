// Teclados propios de Acopia (solo en pantallas táctiles; con teclado físico se escribe normal)
//  · NumField: teclado numérico con la conversión a toneladas (u otra) en vivo
//  · KbTextArea: teclado de texto en español (ñ, tildes, números y signos) con tecla «Sistema»
//    para volver al teclado del celular (dictado por voz)
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, fmtNum } from './ui.jsx';

const coarse = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
import { NATIVO, vibrar } from './native.js';
const buzz = () => { if (NATIVO) return vibrar(); try { navigator.vibrate?.(6); } catch { /* */ } };

// Mientras hay un teclado abierto, el contenido sube para no quedar tapado.
// En el navegador del celular la barra de direcciones aparece y desaparece al desplazar la página; con el teclado
// pegado abajo («bottom: 0») el dibujo y el toque quedaban corridos una fila (tocabas el 8 y salía el 5).
// Por eso: la página no se desplaza mientras el teclado está abierto, el teclado se ubica desde arriba según
// la parte visible real de la pantalla, y solo se desplaza la caja interna donde está el campo.
function useDock(open, ref, fieldRef) {
  useEffect(() => {
    if (!open) return undefined;
    const root = document.documentElement;
    const place = () => {
      const el = ref.current; if (!el) return;
      const vv = window.visualViewport, h = el.offsetHeight;
      const visTop = vv ? vv.offsetTop : 0, visH = vv ? vv.height : window.innerHeight;
      el.style.top = `${Math.round(visTop + visH - h)}px`; el.style.bottom = 'auto';
      root.style.setProperty('--kb-h', `${h}px`);
    };
    const reveal = () => {
      const f = fieldRef?.current, el = ref.current; if (!f || !el) return;
      let box = f.parentElement; // caja desplazable más cercana (nunca la página entera)
      while (box && box !== document.body) { const o = getComputedStyle(box).overflowY; if ((o === 'auto' || o === 'scroll') && box.scrollHeight > box.clientHeight) break; box = box.parentElement; }
      if (!box || box === document.body) return;
      const fr = f.getBoundingClientRect(), limite = el.getBoundingClientRect().top - 12;
      if (fr.bottom > limite) box.scrollTop += fr.bottom - limite;
      else if (fr.top < box.getBoundingClientRect().top) box.scrollTop -= box.getBoundingClientRect().top - fr.top + 12;
    };
    const set = () => { place(); requestAnimationFrame(reveal); };
    root.classList.add('kb-open');
    if (window.scrollY) window.scrollTo(0, 0);
    set(); const id = setTimeout(set, 80), id2 = setTimeout(set, 260);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', place); vv?.addEventListener('scroll', place); window.addEventListener('resize', place);
    return () => {
      clearTimeout(id); clearTimeout(id2);
      vv?.removeEventListener('resize', place); vv?.removeEventListener('scroll', place); window.removeEventListener('resize', place);
      root.classList.remove('kb-open'); root.style.removeProperty('--kb-h');
    };
  }, [open, ref, fieldRef]);
}
// Cerrar al tocar fuera del teclado y del campo
function useOutside(open, refs, onClose) {
  useEffect(() => {
    if (!open) return undefined;
    const h = e => { if (!refs.some(r => r.current && r.current.contains(e.target))) onClose(); };
    document.addEventListener('pointerdown', h, true);
    return () => document.removeEventListener('pointerdown', h, true);
  }, [open, onClose]); // eslint-disable-line
}
// Tecla: responde al apoyar el dedo (más rápido que el click) y no roba el foco
function Key({ k, label, wide, kind = '', onKey, repeat, aria }) {
  const t = useRef(null);
  const stop = () => { clearTimeout(t.current); clearInterval(t.current); };
  useEffect(() => stop, []);
  return (
    <button type="button" data-k={k} className={`kb-key ${kind} ${wide ? `w${wide}` : ''}`} aria-label={aria || (typeof label === 'string' ? label : k)}
      onPointerDown={e => { e.preventDefault(); buzz(); onKey(k); if (repeat) t.current = setTimeout(() => { t.current = setInterval(() => onKey(k), 70); }, 420); }}
      onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onKey(k); } }}>
      {label ?? k}
    </button>
  );
}

/* ---------- Números ---------- */
// «180000» → «180.000»; con decimales: «123,5»
export function fmtTyped(raw, decimals) {
  let [i, d] = String(raw ?? '').replace(/\./g, '').split(',');
  i = (i || '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const int = i ? i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : (d !== undefined ? '0' : '');
  if (!decimals || d === undefined) return int;
  return `${int},${(d || '').replace(/\D/g, '').slice(0, decimals)}`;
}
export const kgToT = n => `${fmtNum(n / 1000, n % 1000 ? (n < 100000 ? 2 : 1) : 0)} t`;

export function NumField({ value, onChange, unit, decimals = 0, maxDigits = 7, conv, placeholder, disabled, label, id }) {
  const [open, setOpen] = useState(false), [touch] = useState(coarse);
  const kb = useRef(null), field = useRef(null), inp = useRef(null);
  useDock(open, kb, field);
  useOutside(open, [kb, field], () => setOpen(false));
  const raw = String(value ?? '');
  // último valor escrito: con toques rápidos (o la tecla de borrar mantenida) dos teclas pueden llegar
  // antes de que la pantalla se actualice; leyendo de acá no se pierde ni se repite ningún dígito
  const cur = useRef(raw);
  useEffect(() => { cur.current = raw; }, [raw]);
  const n = raw === '' ? null : Number(raw.replace(/\./g, '').replace(',', '.'));
  const extra = n != null && isFinite(n) && conv ? conv(n) : null;
  // misma regla para el teclado propio y para el teclado físico: hasta maxDigits enteros y «decimals» decimales
  const limpiar = txt => {
    let [i, d] = String(txt).split(',');
    i = (i || '').replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, maxDigits);
    if (!decimals || d === undefined) return fmtTyped(i, 0);
    return fmtTyped(`${i},${d.replace(/\D/g, '').slice(0, decimals)}`, decimals);
  };
  const emitir = s => { cur.current = s; onChange(s); };
  function key(k) {
    let [i, d] = cur.current.replace(/\./g, '').split(',');
    i = i || '';
    if (k === 'del') { if (d !== undefined) d = d.length ? d.slice(0, -1) : undefined; else i = i.slice(0, -1); if (d === '' && cur.current.endsWith(',')) d = undefined; }
    else if (k === 'clr') { i = ''; d = undefined; }
    else if (k === ',') { if (decimals && d === undefined) d = ''; }
    else if (d !== undefined) { if (d.length < decimals) d += k; }
    else if ((i + k).replace(/^0+/, '').length <= maxDigits) i += k;
    emitir(i === '' && d === undefined ? '' : fmtTyped(d === undefined ? i : `${i},${d}`, decimals));
  }
  // teclado físico (incluido el numérico de la PC): el punto del teclado numérico se toma como coma decimal,
  // los puntos de miles se ponen solos y el cursor no salta al final al reformatear
  const caret = useRef(null);
  useLayoutEffect(() => {
    const el = inp.current, c = caret.current; if (!el || c == null || document.activeElement !== el) return;
    caret.current = null;
    let pos = el.value.length, seen = 0; // ubicar el cursor con la misma cantidad de dígitos (y coma) a su derecha
    if (c > 0) for (let j = el.value.length - 1; j >= 0; j--) { if (/[\d,]/.test(el.value[j])) seen++; if (seen === c) { pos = j; break; } }
    if (c === 0) pos = el.value.length; else if (seen < c) pos = 0;
    try { el.setSelectionRange(pos, pos); } catch { /* */ }
  }, [raw]);
  function escribir(e) {
    const el = e.target, v = el.value, at = el.selectionStart ?? v.length;
    const [ei, ed] = v.replace(/\./g, '').split(',');
    // si se pasa del máximo de dígitos, la tecla no se toma (no se corta otro número del final)
    if ((ei || '').replace(/\D/g, '').replace(/^0+(?=\d)/, '').length > maxDigits || (decimals && ed && ed.replace(/\D/g, '').length > decimals)) {
      const back = Math.max(0, at - 1); requestAnimationFrame(() => { try { el.setSelectionRange(back, back); } catch { /* */ } }); return;
    }
    caret.current = (v.slice(at).match(/[\d,]/g) || []).length;
    emitir(limpiar(v.replace(decimals ? /[^\d,]/g : /\D/g, '')));
  }
  function teclaFisica(e) {
    if (e.key === '.' || e.key === ',' || e.key === 'Decimal' || e.code === 'NumpadDecimal') {
      e.preventDefault();
      if (decimals && !cur.current.includes(',')) { caret.current = 0; emitir(limpiar(`${cur.current || '0'},`)); }
    }
  }
  return (
    <>
      <div className={`num-field ${open ? 'is-open' : ''}`} ref={field}>
        <input id={id} ref={inp} className="input num-input" value={raw} placeholder={placeholder} disabled={disabled}
          inputMode={touch ? 'none' : (decimals ? 'decimal' : 'numeric')} readOnly={touch} autoComplete="off" aria-label={label}
          onFocus={() => touch && !disabled && setOpen(true)} onClick={() => touch && !disabled && setOpen(true)}
          onKeyDown={teclaFisica} onChange={escribir} />
        {unit && <span className="num-unit">{unit}</span>}
      </div>
      {extra && <span className="num-conv">= {extra}</span>}
      {open && createPortal(
        <div className="kb kb-num" ref={kb} role="group" aria-label={`Teclado numérico${label ? ` · ${label}` : ''}`}>
          <div className="kb-display">
            <span className="kb-label">{label}</span>
            <b className="kb-val">{raw || '0'}<small>{unit}</small></b>
            <span className="kb-conv">{extra ? `= ${extra}` : ' '}</span>
          </div>
          <div className="kb-grid">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <Key key={d} k={d} onKey={key} />)}
            {decimals ? <Key k="," onKey={key} kind="kb-soft" /> : <Key k="clr" label="Borrar" onKey={key} kind="kb-soft kb-small" />}
            <Key k="0" onKey={key} />
            <Key k="del" label={<Icon name="back" size={22} />} aria="Borrar último" onKey={key} repeat kind="kb-soft" />
          </div>
          <button type="button" className="kb-done" onPointerDown={e => { e.preventDefault(); setOpen(false); }}>Listo</button>
        </div>, document.body)}
    </>
  );
}

/* ---------- Texto ---------- */
const ROWS = {
  abc: [['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'], ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ñ'], ['shift', 'z', 'x', 'c', 'v', 'b', 'n', 'm', '´', 'del'], ['num', ',', 'space', '.', 'enter']],
  num: [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'], ['-', '/', ':', ';', '(', ')', '$', '@', '"', '%'], ['+', '=', '#', '¿', '?', '¡', '!', "'", 'kg', 'del'], ['abc', ',', 'space', '.', 'enter']],
};
const ACC = { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' };

export function KbTextArea({ value, onChange, rows = 3, placeholder, disabled, maxLength = 600, label }) {
  const [open, setOpen] = useState(false), [touch] = useState(coarse), [sys, setSys] = useState(false);
  const [layer, setLayer] = useState('abc'), [shift, setShift] = useState(false), [dead, setDead] = useState(false);
  const kb = useRef(null), field = useRef(null), ta = useRef(null);
  const custom = touch && !sys;
  useDock(open && custom, kb, field);
  useOutside(open && custom, [kb, field], () => setOpen(false));
  const txt = String(value ?? '');
  // mayúscula automática al empezar y después de un punto
  const autoCap = !txt.trim() || /[.!?¡¿]\s+$|\n\s*$/.test(txt);
  const upper = shift || autoCap;
  useEffect(() => { if (open && custom) { const el = ta.current; if (el) { el.scrollTop = el.scrollHeight; } } }, [txt, open, custom]);
  // texto y estado del teclado al día aunque se toque rápido (antes de que la pantalla se actualice):
  // así no se pierden ni se repiten letras, y la mayúscula o la tilde se aplican a la tecla correcta
  const cur = useRef(txt), st = useRef({ shift, dead, layer });
  useEffect(() => { cur.current = txt; }, [txt]);
  st.current.layer = layer;
  const emit = v => { cur.current = v; onChange(v); };
  function put(s) { emit((cur.current + s).slice(0, maxLength)); }
  function key(k) {
    const t = cur.current, x = st.current;
    if (k === 'shift') { x.shift = !x.shift; return setShift(x.shift); }
    if (k === 'num' || k === 'abc') { x.layer = k; return setLayer(k); }
    if (k === 'del') return emit(t.slice(0, -1));
    if (k === '´') { x.dead = !x.dead; return setDead(x.dead); }
    if (k === 'space') { x.dead = false; setDead(false); return put(' '); }
    if (k === 'enter') { x.dead = false; setDead(false); return put('\n'); }
    if (k === 'kg') return put(' kg');
    let c = k;
    const cap = x.shift || !t.trim() || /[.!?¡¿]\s+$|\n\s*$/.test(t);
    if (x.layer === 'abc' && cap) c = c.toUpperCase();
    if (x.dead) { c = ACC[c] || c; x.dead = false; setDead(false); }
    put(c); x.shift = false; setShift(false);
  }
  function goSystem() { setSys(true); setOpen(false); setTimeout(() => { ta.current?.focus(); }, 30); }
  const lbl = k => ({ shift: <Icon name="shift" size={20} />, del: <Icon name="back" size={20} />, num: '123', abc: 'ABC', space: 'espacio', enter: <Icon name="enter" size={20} />, '´': '´' }[k] ?? (layer === 'abc' && upper && k.length === 1 ? k.toUpperCase() : dead && ACC[k] ? ACC[k] : k));
  return (
    <>
      <div className={`kb-text-field ${open && custom ? 'is-open' : ''}`} ref={field}>
        <textarea ref={ta} className="input textarea" value={txt} rows={rows} placeholder={placeholder} disabled={disabled} aria-label={label}
          inputMode={custom ? 'none' : undefined} readOnly={custom} maxLength={maxLength}
          onFocus={() => custom && !disabled && setOpen(true)} onClick={() => custom && !disabled && setOpen(true)}
          onBlur={() => { if (sys) setSys(false); }}
          onChange={e => onChange(e.target.value)} />
      </div>
      {open && custom && createPortal(
        <div className="kb kb-text" ref={kb} role="group" aria-label={`Teclado Acopia${label ? ` · ${label}` : ''}`}>
          <div className="kb-bar">
            <span className="kb-label">{label}</span>
            <span className="kb-count">{txt.length}/{maxLength}</span>
            <button type="button" className="kb-bar-btn" onPointerDown={e => { e.preventDefault(); goSystem(); }}><Icon name="mic" size={16} />Sistema</button>
            <button type="button" className="kb-bar-btn is-done" onPointerDown={e => { e.preventDefault(); setOpen(false); }}>Listo</button>
          </div>
          {ROWS[layer].map((r, i) => (
            <div className="kb-row" key={i}>
              {r.map(k => (
                <Key key={k} k={k} label={lbl(k)} onKey={key} repeat={k === 'del'}
                  aria={{ shift: 'Mayúscula', del: 'Borrar', space: 'Espacio', enter: 'Nueva línea', '´': 'Tilde', num: 'Números y signos', abc: 'Letras' }[k]}
                  wide={k === 'space' ? 5 : ['shift', 'del', 'num', 'abc', 'enter'].includes(k) ? 1.5 : null}
                  kind={`${['shift', 'del', 'num', 'abc', '´', 'enter'].includes(k) ? 'kb-soft' : ''} ${(k === 'shift' && shift) || (k === '´' && dead) ? 'is-on' : ''} ${k === 'enter' ? 'kb-accent' : ''}`} />
              ))}
            </div>
          ))}
        </div>, document.body)}
    </>
  );
}
