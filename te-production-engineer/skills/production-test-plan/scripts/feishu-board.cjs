'use strict';

const terminals = new Map([['START', '进站'], ['END', '完成'], ['HOLD', '隔离'], ['REVIEW', '复判']]);
const corners = new Map([['top-left', '左上'], ['top-right', '右上'], ['bottom-left', '左下'], ['bottom-right', '右下']]);
const cardWidth = 248;
const routeChunk = 8;

function compact(text, max = 940) {
  const characters = [...String(text).trim().replace(/\s+/gu, ' ')];
  return characters.length > max ? characters.slice(0, max - 1).join('') + '…' : characters.join('');
}

function displayWidth(text, size) {
  return [...text].reduce((n, c) => n + (c.codePointAt(0) < 128 ? size * 0.61 : size), 0);
}

function lines(text, size, width) {
  return text.split('\n').reduce((count, line) => count + Math.max(1, Math.ceil(displayWidth(line, size) / width)), 0);
}

function lettering(value, size, color, bold = false, align = 'center') {
  return { text: value, font_size: size, font_weight: bold ? 'bold' : 'regular', horizontal_align: align,
    vertical_align: 'mid', text_color_type: 1, text_color: color };
}

function colors(fill, border) {
  return { fill_color_type: 1, fill_color: fill, fill_opacity: 100, border_color_type: 1,
    border_color: border, border_opacity: 100, border_width: 'narrow', border_style: 'solid' };
}

function describeCard(id, stations, legend) {
  const station = stations.get(id);
  if (!station) return { id, label: terminals.get(id), width: 116, height: 48, badges: [] };
  const badges = [];
  for (const corner of corners.keys()) {
    const codes = (station.dataMarks ?? []).filter(mark => legend.get(mark.code)?.corner === corner).map(mark => mark.code);
    if (!codes.length) continue;
    const label = compact(codes.join(' · '));
    const width = Math.min(cardWidth / 2 - 8, Math.max(30, Math.ceil(displayWidth(label, 13)) + 16));
    badges.push({ corner, label, width, height: 8 + 19 * lines(label, 13, width - 12) });
  }
  let label = compact(station.title, 220) + '\n' + station.id;
  if (!badges.length) label += '\n' + compact(station.dataMarkNote || '数据角标待核', 70);
  const margin = Math.max(16, ...badges.map(b => b.height + 4));
  return { id, label, badges, station, width: cardWidth, height: margin * 2 + lines(label, 16, cardWidth - 24) * 24 + 8 };
}

// Derive levels only from the supplied edges. Start unrooted subgraphs from
// a remaining node so a chunk containing a retest cycle can still be shown.
function levelsFor(ids, routes) {
  const next = new Map(ids.map(id => [id, []]));
  const targets = new Set();
  for (const route of routes) { next.get(route.from).push(route.to); targets.add(route.to); }
  const levels = new Map();
  function walk(seeds) {
    const queue = [...seeds];
    for (const seed of queue) levels.set(seed, 0);
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      for (const to of next.get(id)) {
        if (levels.has(to)) continue;
        levels.set(to, levels.get(id) + 1);
        queue.push(to);
      }
    }
  }
  walk(ids.filter(id => id === 'START' || !targets.has(id)));
  for (const id of ids) if (!levels.has(id)) walk([id]);
  return levels;
}

const pins = { top: [0.5, 0], bottom: [0.5, 1], left: [0, 0.5], right: [1, 0.5] };
function endpoint(card, side, arrow) {
  const [x, y] = pins[side];
  return { attached_object: { id: card.node.id, snap_to: side, position: { x, y } }, arrow_style: arrow };
}

function buildNativeFlow(plan) {
  const nodes = [];
  function add(prefix, node) {
    if (nodes.length >= 3000) throw new Error('飞书原生画板超过单批 3000 个节点，请按阶段拆分工艺图。');
    node.id = prefix + '1:' + (nodes.length + 1);
    nodes.push(node);
    return node;
  }
  function caption(text, x, y, width, size = 16) {
    const height = 12 + lines(text, size, width - 16) * (size + 8);
    add('a', { type: 'text_shape', x, y, width, height, text: lettering(text, size, '#234852', size >= 18, 'left') });
    return height;
  }
  const stations = new Map(plan.stations.map(s => [s.id, s]));
  const legend = new Map((plan.dataLegend ?? []).map(item => [item.code, item]));
  let left = 0, top = 0, columnWidth = 0;
  for (const entry of legend.values()) {
    const text = compact(entry.code + '（' + corners.get(entry.corner) + '）  ' + entry.meaning);
    top += caption(text, left, top, 660, 15);
  }
  function drawCard(card, x, y) {
    const bounds = { x, y, width: card.width, height: card.height };
    const parent = card.badges.length ? add('n', { type: 'group', ...bounds }) : null;
    const group = parent ? { parent_id: parent.id } : {};
    const warn = ['HOLD', 'REVIEW'].includes(card.id);
    card.node = add('o', { type: 'composite_shape', ...bounds, ...group, z_index: 1,
      composite_shape: { type: 'round_rect' }, style: warn ? colors('#FFF2DB', '#A57135') : colors('#EEF6F6', '#60898C'),
      text: lettering(card.label, 16, '#153E46', true) });
    for (const badge of card.badges) {
      add('o', { type: 'composite_shape', ...group, width: badge.width, height: badge.height, z_index: 2,
        x: x + (badge.corner.endsWith('left') ? 2 : card.width - badge.width - 2),
        y: y + (badge.corner.startsWith('top') ? 2 : card.height - badge.height - 2),
        composite_shape: { type: 'round_rect' }, style: colors('#25575E', '#25575E'),
        text: lettering(badge.label, 13, '#FFFFFF', true) });
    }
  }
  function panel(ids, routes, heading, offset) {
    // Stack consecutive panels so fitting the board to document width keeps
    // the station text legible. Start a new column only near the API's Y limit.
    if (top > 115000) { left += Math.max(850, columnWidth) + 120; top = 0; columnWidth = 0; }
    top += caption(heading, left, top, 660, 20) + 10;
    const cards = new Map(ids.map(id => [id, describeCard(id, stations, legend)]));
    const exception = id => id === 'HOLD' || id === 'REVIEW';
    const mainIds = ids.filter(id => !exception(id));
    const mainEdges = routes.filter(r => !exception(r.to));
    const levels = routes.length ? levelsFor(mainIds, mainEdges) : new Map(mainIds.map((id, i) => [id, Math.floor(i / 2)]));
    const bands = new Map();
    for (const id of mainIds) {
      const level = levels.get(id);
      if (!bands.has(level)) bands.set(level, []);
      bands.get(level).push(cards.get(id));
    }
    let rowTop = top, mainWidth = 0, bottom = top;
    for (const level of [...bands.keys()].sort((a, b) => a - b)) {
      const band = bands.get(level);
      for (let i = 0; i < band.length; i += 2) {
        const pair = band.slice(i, i + 2);
        pair.forEach((card, lane) => {
          const x = left + 32 + lane * (cardWidth + 42) + (cardWidth - card.width) / 2;
          drawCard(card, x, rowTop);
          mainWidth = Math.max(mainWidth, x + card.width - left);
        });
        bottom = rowTop + Math.max(...pair.map(card => card.height));
        rowTop = bottom + (routes.length ? 64 : 28);
      }
    }
    const sideX = left + Math.max(mainWidth + 95, 495);
    let occupiedUntil = top;
    for (const id of ids.filter(exception)) {
      const card = cards.get(id);
      const sources = routes.filter(r => r.to === id).map(r => cards.get(r.from));
      const centers = sources.map(s => s.node.y + s.height / 2);
      const center = centers.length ? (Math.min(...centers) + Math.max(...centers)) / 2 : top;
      const y = Math.max(occupiedUntil, center - card.height / 2);
      drawCard(card, sideX, y);
      occupiedUntil = y + card.height + 50;
      bottom = Math.max(bottom, y + card.height);
    }
    for (const [i, route] of routes.entries()) {
      const a = cards.get(route.from), b = cards.get(route.to);
      let start = 'bottom', end = 'top';
      const isException = exception(route.to);
      if (a === b) { start = 'right'; end = 'bottom'; }
      else if (isException) {
        start = 'right';
        const dy = a.node.y + a.height / 2 - b.node.y - b.height / 2;
        end = Math.abs(dy) < 24 ? 'left' : dy < 0 ? 'top' : 'bottom';
      } else if (a.node.y > b.node.y) { start = 'left'; end = 'left'; }
      else if (a.node.y === b.node.y) {
        start = a.node.x < b.node.x ? 'right' : 'left';
        end = start === 'right' ? 'left' : 'right';
      }
      const label = 'R' + String(offset + i + 1).padStart(2, '0') + ' ' + compact(route.label || route.condition, 65);
      add('c', { type: 'connector', z_index: 0, style: { border_color_type: 1, border_color: isException ? '#98621E' : '#35696A', border_width: 'narrow' },
        connector: { start: endpoint(a, start, 'none'), end: endpoint(b, end, 'triangle_arrow'),
          shape: 'right_angled_polyline', caption_auto_direction: false, caption_position: isException ? 0.44 : 0.5,
          captions: { data: [lettering(label, 14, isException ? '#794C13' : '#234852')] } } });
    }
    top = bottom + 100;
    columnWidth = Math.max(columnWidth, mainWidth, sideX - left + 116);
  }
  const routes = plan.routes ?? [];
  if (!routes.length) {
    const ids = [...stations.keys()];
    for (let i = 0; i < ids.length; i += 12) panel(ids.slice(i, i + 12), [], '工站清单（流转待确认）', 0);
  }
  for (let i = 0; i < routes.length; i += routeChunk) {
    const group = routes.slice(i, i + routeChunk);
    const ids = [...new Set(group.flatMap(route => [route.from, route.to]))];
    const title = routes.length > routeChunk ? '工站流程 · 路由 ' + (i + 1) + '–' + (i + group.length) : '工站流程';
    panel(ids, group, title, i);
  }
  return { nodes };
}

module.exports = { buildNativeFlow };
