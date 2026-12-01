const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const { instance } = require('@viz-js/viz');

const maxWidth = 590;
const maxHeight = 700;
const pad = 12;
const font = ['Microsoft YaHei', 'Noto Sans SC', 'Noto Sans CJK SC', 'PingFang SC', 'DengXian']
  .find(name => GlobalFonts.has(name)) || 'sans-serif';
const measure = createCanvas(16, 16).getContext('2d');
const terminals = new Map([['START', '进站'], ['END', '完成'], ['HOLD', '隔离'], ['REVIEW', '复判']]);
const corners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const teal = '#245780';

function type(size, bold = false) {
  return (bold ? 'bold ' : '') + size + 'px "' + font + '"';
}

// Use the same native font for measuring and painting, including mixed Chinese and Latin IDs.
function wrap(text, limit, size, bold = false, maxLines = Infinity) {
  measure.font = type(size, bold);
  const lines = [];
  let line = '';
  const tokens = String(text).trim().replace(/\s+/gu, ' ').match(/[a-zA-Z0-9_.-]+[，。；、）]?|.[，。；、）]?/gu) || [];
  const parts = tokens.flatMap(token => measure.measureText(token).width > limit ? [...token] : [token]);
  for (const token of parts) {
    if (line && measure.measureText(line + token).width > limit) {
      lines.push(line.trimEnd());
      if (lines.length === maxLines) {
        const last = [...lines.pop()];
        while (last.length && measure.measureText(last.join('') + '…').width > limit) last.pop();
        return [...lines, last.join('') + '…'];
      }
      line = '';
    }
    if (line || token !== ' ') line += token;
  }
  if (line) lines.push(line.trim());
  return lines;
}

function text(ctx, value, x, y, size, color, align = 'left', bold = false) {
  ctx.font = type(size, bold);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function box(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.lineWidth = 1.15;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function stationPanels(station, legend) {
  const w = 178;
  const marks = station.dataMarks || [];
  const badges = {};
  for (const corner of corners) {
    const group = marks.filter(mark => legend.get(mark.code)?.corner === corner);
    const side = corner.endsWith('left') ? 'right' : 'left';
    const otherCorner = corner.replace(/(left|right)$/, side);
    const opposite = marks.some(mark => legend.get(mark.code)?.corner === otherCorner);
    const limit = opposite ? w / 2 - 19 : w - 22;
    badges[corner] = wrap(group.map(mark => mark.code).join(' · '), limit, 12, true);
  }
  const title = wrap(station.title, w - 16, 15, true, 3);
  const id = wrap(station.id, w - 16, 11);
  const count = Math.max(1, ...corners.map(corner => Math.ceil(badges[corner].length / 4)));
  return Array.from({ length: count }, (_, page) => {
    const visible = Object.fromEntries(corners.map(corner => [corner, badges[corner].slice(page * 4, page * 4 + 4)]));
    const top = Math.max(visible['top-left'].length, visible['top-right'].length) * 15;
    const bottom = Math.max(visible['bottom-left'].length, visible['bottom-right'].length) * 15;
    const note = marks.length ? [] : wrap(station.dataMarkNote || '数据角标待核', w - 16, 11, false, 2);
    if (count > 1) note.push('数据角标 ' + (page + 1) + ' / ' + count);
    const h = 16 + top + bottom + 18 * title.length + 14 * id.length + 14 * note.length;
    return { id: station.id, w, h, top, title, idLines: id, note, badges: visible };
  });
}

function drawCard(ctx, card, midX, midY) {
  const x = midX - card.w / 2;
  const y = midY - card.h / 2;
  if (card.terminal) {
    const warn = ['HOLD', 'REVIEW'].includes(card.id);
    box(ctx, x, y, card.w, card.h, card.h / 2, warn ? '#FFF2DD' : '#E6EFF7', warn ? '#BA8549' : '#88A5BD');
    text(ctx, card.terminal, midX, midY, 14, warn ? '#845A29' : teal, 'center', true);
    return;
  }
  box(ctx, x, y, card.w, card.h, 6, '#FFFFFF', '#7896AE');
  let top = y + 8 + card.top;
  for (const title of card.title) {
    text(ctx, title, midX, top + 9, 15, '#1A3348', 'center', true);
    top += 18;
  }
  for (const id of card.idLines) {
    text(ctx, id, midX, top + 7, 11, '#3D6165', 'center');
    top += 14;
  }
  for (const note of card.note) {
    text(ctx, note, midX, top + 7, 11, '#77552C', 'center');
    top += 14;
  }
  for (const corner of corners) {
    const lines = card.badges[corner];
    if (!lines.length) continue;
    ctx.font = type(12, true);
    const bw = Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width))) + 12;
    const bh = lines.length * 15 + 1;
    const bx = corner.endsWith('left') ? x : x + card.w - bw;
    const by = corner.startsWith('top') ? y : y + card.h - bh;
    box(ctx, bx, by, bw, bh, 3, teal);
    lines.forEach((line, i) => text(ctx, line, bx + bw / 2, by + 8 + 15 * i, 12, '#FFFFFF', 'center', true));
  }
}

function routeLabel(route, number) {
  const lines = wrap('R' + String(number).padStart(2, '0') + '  ' + (route.label ?? route.condition), 154, 12, false, 3);
  measure.font = type(12);
  return { ...route, number, lines,
    w: Math.ceil(Math.max(...lines.map(s => measure.measureText(s).width))) + 10,
    h: lines.length * 16 + 4 };
}

function layout(viz, cards, routes) {
  const ids = [...new Set(routes.flatMap(route => [route.from, route.to]))];
  const keys = new Map(ids.map((id, i) => [id, 'n' + i]));
  const nodes = ids.map(id => {
    const c = cards.get(id);
    return keys.get(id) + ' [width=' + (c.w / 72).toFixed(4) + ',height=' + (c.h / 72).toFixed(4) + ']';
  });
  // Only generated identifiers and numeric dimensions enter DOT. User text is painted from the plan.
  const edges = routes.map(route => {
    const label = '<TABLE BORDER="0" FIXEDSIZE="true" WIDTH="' + route.w + '" HEIGHT="' + route.h + '"><TR><TD> </TD></TR></TABLE>';
    const sideBranch = [route.from, route.to].some(id => id === 'HOLD' || id === 'REVIEW');
    const weight = sideBranch ? 1 : 12;
    return keys.get(route.from) + ' -> ' + keys.get(route.to) + ' [id="r' + route.number +
      '",weight=' + weight + ',label=<' + label + '>]';
  });
  const graph = viz.renderJSON('digraph {graph [rankdir=TB,ranksep=0.17,nodesep=0.24];' +
    'node [shape=box,fixedsize=true,label=""];edge [arrowsize=0.75];' + [...nodes, ...edges].join(';') + '}');
  const [, , w, h] = graph.bb.split(',').map(Number);
  const scale = Math.min(1, (maxWidth - 2 * pad) / w, (maxHeight - 2 * pad) / h);
  return { graph, ids, w, h, scale };
}

function imageFor(w, h, draw) {
  const width = Math.min(maxWidth, Math.ceil(w));
  const height = Math.min(maxHeight, Math.ceil(h));
  const raster = createCanvas(width * 2, height * 2);
  const ctx = raster.getContext('2d');
  ctx.scale(2, 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  draw(ctx);
  return { png: raster.toBuffer('image/png'), width, height };
}

function renderRoutes(page, cards, routes) {
  const { ids, graph, w, h, scale } = page;
  const byNumber = new Map(routes.map(route => ['r' + route.number, route]));
  return imageFor(w * scale + 2 * pad, h * scale + 2 * pad, ctx => {
    ctx.translate(pad, pad);
    ctx.scale(scale, scale);
    for (const edge of graph.edges) {
      const color = ['HOLD', 'REVIEW'].includes(byNumber.get(edge.id).to) ? '#946424' : '#467377';
      for (const op of [...edge._draw_, ...(edge._hdraw_ || [])]) {
        if (!['b', 'P'].includes(op.op)) continue;
        const pts = op.points.map(([x, y]) => [x, h - y]);
        ctx.beginPath();
        ctx.moveTo(...pts[0]);
        if (op.op === 'b') {
          for (let i = 1; i + 2 < pts.length; i += 3) ctx.bezierCurveTo(...pts[i], ...pts[i + 1], ...pts[i + 2]);
          ctx.lineWidth = 1.45;
          ctx.strokeStyle = color;
          ctx.stroke();
        } else {
          pts.slice(1).forEach(p => ctx.lineTo(...p));
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.fill();
        }
      }
    }
    for (const edge of graph.edges) {
      const route = byNumber.get(edge.id);
      const [x, y] = edge.lp.split(',').map(Number);
      const top = h - y - route.h / 2;
      box(ctx, x - route.w / 2, top, route.w, route.h, 3, '#FFFFFF');
      route.lines.forEach((line, i) => text(ctx, line, x, top + 10 + 16 * i, 12, '#324F54', 'center'));
    }
    for (const o of graph.objects) {
      const [x, y] = o.pos.split(',').map(Number);
      drawCard(ctx, cards.get(ids[Number(o.name.slice(1))]), x, h - y);
    }
  });
}

function independentPages(cards) {
  const rows = [];
  for (let i = 0; i < cards.length; i += 2) rows.push(cards.slice(i, i + 2));
  const pages = [];
  let current = [], used = pad;
  function finish() {
    if (!current.length) return;
    const cols = Math.max(...current.map(row => row.length));
    pages.push(imageFor(cols * 194 + pad, used, ctx => {
      let y = pad;
      for (const row of current) {
        const rh = Math.max(...row.map(card => card.h));
        row.forEach((card, i) => drawCard(ctx, card, pad + 89 + 194 * i, y + rh / 2));
        y += rh + pad;
      }
    }));
    current = [];
    used = pad;
  }
  for (const row of rows) {
    const rh = Math.max(...row.map(card => card.h)) + pad;
    if (used + rh > maxHeight) finish();
    current.push(row);
    used += rh;
  }
  finish();
  return pages;
}

// For a single production path, draw explicit off-ramps in a separate lane.
// Keep arbitrary graphs, repeat tests, and multi-SKU splits on the general graph layout.
function productionLane(cards, routes) {
  const exceptions = new Set(['HOLD', 'REVIEW']);
  const main = routes.filter(r => !exceptions.has(r.from) && !exceptions.has(r.to));
  const branches = routes.filter(r => exceptions.has(r.to));
  if (!main.length || main.length + branches.length !== routes.length ||
      new Set(branches.map(r => r.to)).size > 1 || new Set(branches.map(r => r.from)).size !== branches.length) return;
  const next = new Map(main.map(r => [r.from, r]));
  if (next.size !== main.length || next.has('END')) return;
  const ids = ['START'];
  while (next.has(ids.at(-1))) {
    const id = next.get(ids.at(-1)).to;
    if (ids.includes(id)) return;
    ids.push(id);
  }
  if (ids.at(-1) !== 'END' || ids.length !== main.length + 1 || branches.some(r => !ids.includes(r.from) || ['START','END'].includes(r.from))) return;
  const positions = new Map();
  const branchOf = new Map(branches.map(r => [r.from, r]));
  const mx = 126, branchX = 438;
  let y = 46;
  for (const id of ids) {
    const card = cards.get(id);
    positions.set(id, y + card.h / 2);
    const outgoing = next.get(id);
    y += card.h + (outgoing ? Math.max(40, outgoing.h + 12) : 0);
  }
  if (y + 12 > maxHeight) return;
  const height = y + 10;
  return imageFor(branches.length ? 498 : 360, height, ctx => {
    box(ctx, 4, 4, branches.length ? 289 : 352, height - 8, 6, '#F3F7FA');
    text(ctx, '工站主线', 17, 22, 13, teal, 'left', true);
    if (branches.length) {
      box(ctx, 300, 4, 194, height - 8, 6, '#FBF8F3');
      text(ctx, '异常分流', 312, 22, 13, '#835F34', 'left', true);
    }
    function line(x1, y1, x2, y2, color, arrow = false) {
      ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = 1.45;
      ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke();
      if (arrow) {
        ctx.beginPath(); ctx.fillStyle = color; ctx.moveTo(x2,y2);
        ctx.lineTo(x2-3.5,y2-7); ctx.lineTo(x2+3.5,y2-7); ctx.closePath(); ctx.fill();
      }
    }
    for (const id of ids) {
      const card = cards.get(id), cy = positions.get(id);
      const route = next.get(id), branch = branchOf.get(id);
      if (route) {
        const bottom = cy + card.h / 2, top = positions.get(route.to) - cards.get(route.to).h / 2;
        line(mx,bottom,mx,top-1,'#5B7B96',true);
        route.lines.forEach((label,i) => text(ctx,label,mx+12,(bottom+top)/2+(i-(route.lines.length-1)/2)*15,12,'#355672'));
      }
      if (branch) {
        line(mx + card.w / 2,cy,branchX,cy,'#AE8350');
        branch.lines.forEach((label,i) => text(ctx,label,branchX-9,cy-10-(branch.lines.length-1-i)*15,12,'#805728','right'));
      }
      drawCard(ctx,card,mx,cy);
    }
    if (branches.length) {
      const last = cards.get(branches[0].to), cy = positions.get('END');
      const startY = Math.min(...branches.map(route => positions.get(route.from)));
      line(branchX,startY,branchX,cy-last.h/2-1,'#AE8350',true);
      for (const route of branches) {
        ctx.beginPath();ctx.fillStyle='#AE8350';ctx.arc(branchX,positions.get(route.from),2.3,0,2*Math.PI);ctx.fill();
      }
      drawCard(ctx,last,branchX,cy);
    }
  });
}

async function flowImages(plan) {
  const legend = new Map((plan.dataLegend || []).map(entry => [entry.code, entry]));
  const panels = plan.stations.map(station => stationPanels(station, legend));
  const stationCards = panels.map(station => station[0]);
  const cards = new Map(stationCards.map(card => [card.id, card]));
  for (const [id, terminal] of terminals) cards.set(id, { id, terminal, w: 76, h: 32 });
  const routes = (plan.routes || []).map((r, i) => routeLabel(r, i + 1));
  if (!routes.length) return independentPages(panels.flat());
  const lane = productionLane(cards, routes);
  const viz = lane ? null : await instance();
  const pages = lane ? [lane] : [];
  // Retain full topology when legible. Split oversized graphs by explicit routes,
  // repeating endpoint cards across pages so each labeled edge can be verified.
  function add(chunk) {
    const page = layout(viz, cards, chunk);
    if (page.scale < 0.78 && chunk.length > 1) {
      const split = Math.ceil(chunk.length / 2);
      add(chunk.slice(0, split));
      add(chunk.slice(split));
    } else {
      pages.push(renderRoutes(page, cards, chunk));
    }
  }
  if (!lane) for (let i = 0; i < routes.length; i += 16) add(routes.slice(i, i + 16));
  const connected = new Set(routes.flatMap(route => [route.from, route.to]));
  const isolatedAndContinued = panels.flatMap(station => connected.has(station[0].id) ? station.slice(1) : station);
  return [...pages, ...independentPages(isolatedAndContinued)];
}

module.exports = { flowImages };
