// acopia · PDF del informe de silobolsas (se carga solo al pedir el PDF: informe.js)
// Toma la hoja que ya se ve en pantalla: el mapa va en vectores (nítido al imprimir) y las tablas paginan solas.
import { jsPDF } from 'jspdf';
import * as AT from 'jspdf-autotable';
const autoTable = [AT.autoTable, AT.default, AT.default && AT.default.default, AT.default && AT.default.autoTable].find(f => typeof f === 'function');
import { svg2pdf } from 'svg2pdf.js';

const INK = [22, 48, 31], GRIS = [110, 125, 114], LINEA = [227, 227, 227];
const PROPS = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'fill-opacity', 'stroke-opacity', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline', 'paint-order'];

// copia del SVG con los estilos calculados escritos en cada elemento (svg2pdf no lee el CSS de la página)
function svgConEstilos(svg) {
  const copia = svg.cloneNode(true), a = [svg, ...svg.querySelectorAll('*')], b = [copia, ...copia.querySelectorAll('*')];
  a.forEach((el, i) => {
    const cs = getComputedStyle(el), d = b[i];
    PROPS.forEach(p => { const v = cs.getPropertyValue(p); if (v && v !== 'normal' && v !== 'auto') d.setAttribute(p, v); });
    if (el.tagName === 'text' || el.tagName === 'tspan') {
      d.setAttribute('font-family', /mono|courier|menlo/i.test(cs.fontFamily) ? 'courier' : 'helvetica');
      d.setAttribute('font-weight', parseInt(cs.fontWeight, 10) >= 600 ? 'bold' : 'normal'); // las fuentes del PDF solo tienen normal y negrita
    }
    d.removeAttribute('class'); d.removeAttribute('style');
  });
  return copia;
}
// svg2pdf mide textos: la copia se agrega un momento fuera de la vista
async function dibujar(svg, doc, opts) {
  const caja = document.createElement('div'); caja.style.cssText = 'position:fixed;left:-10000px;top:0;width:1000px;visibility:hidden';
  const c = svgConEstilos(svg); caja.appendChild(c); document.body.appendChild(caja);
  try { await svg2pdf(c, doc, opts); } finally { caja.remove(); }
}
const rgb = c => { const m = String(c).match(/\d+(\.\d+)?/g); return m ? m.slice(0, 3).map(Number) : INK; };

async function crear(hoja, meta) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const M = 12, W = 210 - M * 2;
  doc.setProperties({ title: meta.titulo, subject: meta.subtitulo, creator: 'Acopia · acopia.app' });

  // encabezado: logo | título (subrayado) y sección | N° y fecha
  const logo = hoja.querySelector('.pr-brand svg');
  if (logo) await dibujar(logo, doc, { x: M, y: 11, width: 11.5, height: 11.5 });
  const xs = M + 11.5 + 5;
  doc.setDrawColor(...INK); doc.setLineWidth(0.45); doc.line(xs, 11, xs, 22.5);
  const xt = xs + 5;
  doc.setTextColor(...INK); doc.setFont('helvetica', 'bold'); doc.setFontSize(13.5); doc.text(meta.titulo, xt, 16);
  doc.setLineWidth(0.25); doc.line(xt, 17.3, xt + doc.getTextWidth(meta.titulo) + 2, 17.3);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...GRIS); doc.text(meta.subtitulo || '', xt, 21.4);
  // número (solo la orden de extracción) subrayado y la fecha debajo; sin número, la fecha queda sola y centrada en altura
  if (meta.nro) {
    doc.setTextColor(...INK); doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(meta.nro, M + W, 15.6, { align: 'right' });
    doc.setLineWidth(0.25); doc.line(M + W - Math.max(doc.getTextWidth(meta.nro) + 4, 18), 16.9, M + W, 16.9);
  }
  doc.setTextColor(...INK); doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.text(meta.fecha, M + W, meta.nro ? 21.6 : 18.6, { align: 'right' });
  doc.setDrawColor(...INK); doc.setLineWidth(0.5); doc.line(M, 25.5, M + W, 25.5);

  // mapa (vectorial)
  let y = 29;
  const svg = hoja.querySelector('.pr-map');
  if (svg) {
    const vb = (svg.getAttribute('viewBox') || '0 0 1000 560').split(/\s+/).map(Number), h = W * vb[3] / vb[2];
    doc.setDrawColor(190, 205, 192); doc.setLineWidth(0.25); doc.roundedRect(M, y, W, h, 1.5, 1.5);
    doc.saveGraphicsState(); doc.roundedRect(M, y, W, h, 1.5, 1.5, null); doc.clip(); doc.discardPath();
    await dibujar(svg, doc, { x: M, y, width: W, height: h });
    doc.restoreGraphicsState();
    doc.setDrawColor(190, 205, 192); doc.setLineWidth(0.25); doc.roundedRect(M, y, W, h, 1.5, 1.5);
    y += h + 5;
    // referencias
    doc.setFontSize(7.5); let x = M;
    hoja.querySelectorAll('.pr-legend span').forEach(sp => {
      const i = sp.querySelector('i'), t = sp.textContent.trim().replace(/^\d+/, '').trim(), cs = i ? getComputedStyle(i) : null;
      if (i && i.classList.contains('lg-ord')) { doc.setFillColor(...INK); doc.circle(x + 1.6, y - 1, 1.6, 'F'); doc.setTextColor(125, 194, 66); doc.setFontSize(5.5); doc.text('1', x + 1.6, y - 0.4, { align: 'center' }); doc.setFontSize(7.5); x += 4.5; }
      else if (i) { doc.setFillColor(...rgb(cs.backgroundColor)); doc.setDrawColor(...rgb(cs.borderTopColor)); doc.roundedRect(x, y - 2.2, 5, i.classList.contains('lg-lot') ? 2.6 : 1.4, 0.6, 0.6, i.classList.contains('lg-lot') ? 'FD' : 'F'); x += 6.5; }
      doc.setTextColor(...GRIS); doc.text(t, x, y); x += doc.getTextWidth(t) + 7;
    });
    y += 6;
  } else if (meta.vacio) { doc.setFontSize(10); doc.setTextColor(...GRIS); doc.text(meta.vacio, M, y + 6); y += 14; }
  // tablero del informe: indicadores y gráficos (vectorial)
  const dash = hoja.querySelector('.pr-dash');
  if (dash) {
    const vb = (dash.getAttribute('viewBox') || '0 0 1000 400').split(/\s+/).map(Number), h = W * vb[3] / vb[2];
    await dibujar(dash, doc, { x: M, y: y + 1, width: W, height: h });
    y += h + 7;
  }

  // tablas: totales por lote y detalle (u orden de despacho)
  const tabla = (h3, el) => {
    if (!el) return;
    if (y > 270) { doc.addPage(); y = 16; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...INK); doc.text(h3, M, y); y += 2.5;
    autoTable(doc, {
      html: el, startY: y, margin: { left: M, right: M, top: 14, bottom: 16 }, theme: 'plain', useCss: false,
      styles: { font: 'helvetica', fontSize: 8, textColor: INK, cellPadding: { top: 1.7, bottom: 1.7, left: 0, right: 2.2 }, lineColor: LINEA, lineWidth: { bottom: 0.2 }, overflow: 'linebreak', valign: 'top' },
      headStyles: { fontStyle: 'bold', lineColor: INK, lineWidth: { bottom: 0.45 } },
      didParseCell: d => {
        const c = d.cell.raw; if (!c || !c.classList) return;
        if (c.classList.contains('num')) d.cell.styles.halign = 'right';
        if (c.classList.contains('pr-done')) { d.cell.styles.halign = 'center'; d.cell.styles.cellWidth = 11; }
        if (c.classList.contains('pr-obs')) d.cell.styles.cellWidth = 46; // espacio para detallar
        if (d.section === 'body' && c.querySelector && c.querySelector('.mono')) { d.cell.styles.font = 'courier'; d.cell.styles.fontStyle = 'bold'; }
        if (d.section === 'body' && c.querySelector && c.querySelector('b') && !c.querySelector('.mono')) d.cell.styles.fontStyle = 'bold';
        if (c.closest && c.closest('.pr-sum')) d.cell.styles.lineWidth = { top: 0.45, bottom: 0.2 };
      },
      didDrawCell: d => {
        const c = d.cell.raw;
        if (d.section === 'body' && c && c.classList && c.classList.contains('pr-done')) { doc.setDrawColor(...INK); doc.setLineWidth(0.3); doc.rect(d.cell.x + d.cell.width / 2 - 1.8, d.cell.y + 1.5, 3.6, 3.6); }
      },
    });
    y = doc.lastAutoTable.finalY + 8;
  };
  hoja.querySelectorAll('.pr-h3').forEach(h => { const t = h.nextElementSibling; if (t && t.tagName === 'TABLE') tabla(h.textContent.trim(), t); });

  // pie de cada hoja
  const n = doc.internal.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...GRIS);
    doc.text(`${meta.titulo}${meta.nro ? ` ${meta.nro}` : ''} · ${meta.fecha}`, M, 289); doc.text(`Hoja ${i} de ${n} · acopia.app`, M + W, 289, { align: 'right' });
  }
  return doc.output('blob');
}

window.AcopiaInforme = { crear };
