/* 지리 자료실 — 쪽 블록 뽑기·규칙 분석·차례 읽기 (화면 없이도 돌아가는 부분) */
(function (g) {
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const mul = (a, b) => [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  function rectOf(m, x0, y0, x1, y1, W, H) {
    const p = [ap(m, x0, y0), ap(m, x1, y0), ap(m, x0, y1), ap(m, x1, y1)];
    const xs = p.map((q) => q[0] / W), ys = p.map((q) => q[1] / H);
    const a = clamp(Math.min(...xs)), b = clamp(Math.min(...ys));
    return { x: a, y: b, w: clamp(Math.max(...xs)) - a, h: clamp(Math.max(...ys)) - b };
  }
  const area = (r) => r.w * r.h;
  const union = (rs) => {
    const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
    const x1 = Math.max(...rs.map((r) => r.x + r.w)), y1 = Math.max(...rs.map((r) => r.y + r.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  const inter = (a, b) => {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
  };
  const near = (a, b, d) => !(a.x > b.x + b.w + d || b.x > a.x + a.w + d || a.y > b.y + b.h + d || b.y > a.y + a.h + d);
  const inside = (pt, r, pad = 0) => pt.x >= r.x - pad && pt.x <= r.x + r.w + pad && pt.y >= r.y - pad && pt.y <= r.y + r.h + pad;
  const round = (r) => ({ x: +r.x.toFixed(4), y: +r.y.toFixed(4), w: +r.w.toFixed(4), h: +r.h.toFixed(4) });

  /* 글 조각 → 정규화 좌표 */
  function textItems(tc, vp) {
    const W = vp.width, H = vp.height, out = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const t = it.transform;
      const fs = Math.hypot(t[2], t[3]) || it.height || 10;
      const wid = it.width || fs * it.str.length * 0.55;
      const r = vp.convertToViewportRectangle([t[4], t[5] - fs * 0.22, t[4] + wid, t[5] + fs * 0.88]);
      const x = Math.min(r[0], r[2]) / W, y = Math.min(r[1], r[3]) / H;
      out.push({ s: it.str, fs: +fs.toFixed(2), x, y, w: Math.abs(r[2] - r[0]) / W, h: Math.abs(r[3] - r[1]) / H, W, H });
    }
    return out;
  }

  /* 조각 → 줄 */
  function toLines(items) {
    const its = items.slice().sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2) || a.x - b.x);
    const lines = [];
    for (const it of its) {
      const cy = it.y + it.h / 2, gap = (it.fs * 2.2) / it.W;
      let best = null;
      for (let i = lines.length - 1; i >= 0 && i >= lines.length - 8; i--) {
        const L = lines[i];
        if (Math.abs(L.cy - cy) < Math.min(L.h, it.h) * 0.55 && it.x - (L.x + L.w) < gap && it.x > L.x - gap * 0.3) { best = L; break; }
      }
      if (best) {
        const x1 = Math.max(best.x + best.w, it.x + it.w), y0 = Math.min(best.y, it.y), y1 = Math.max(best.y + best.h, it.y + it.h);
        const sp = it.x - (best.x + best.w) > (it.fs * 0.25) / it.W ? ' ' : '';
        best.parts.push(it); best.t += sp + it.s; best.w = x1 - best.x; best.y = y0; best.h = y1 - y0; best.cy = (y0 + y1) / 2;
        best.fs = Math.max(best.fs, it.fs);
      } else lines.push({ x: it.x, y: it.y, w: it.w, h: it.h, cy, t: it.s, fs: it.fs, parts: [it] });
    }
    for (const L of lines) L.t = L.t.replace(/\s+/g, ' ').trim();
    return lines.sort((a, b) => a.y - b.y || a.x - b.x);
  }

  /* 줄 → 글 블록 */
  function toBlocks(lines) {
    const blocks = [];
    for (const L of lines) {
      let hit = null;
      for (let i = blocks.length - 1; i >= 0 && i >= blocks.length - 12; i--) {
        const B = blocks[i];
        const gapY = L.y - (B.y + B.h);
        const ratio = L.fs / B.fs;
        const overlap = Math.min(L.x + L.w, B.x + B.w) - Math.max(L.x, B.x);
        if (gapY < L.h * 0.9 && gapY > -L.h * 0.5 && ratio > 0.8 && ratio < 1.25 && overlap > Math.min(L.w, B.w) * 0.3) { hit = B; break; }
      }
      if (hit) {
        const u = union([hit, L]); Object.assign(hit, u); hit.lines.push(L);
      } else blocks.push({ x: L.x, y: L.y, w: L.w, h: L.h, fs: L.fs, lines: [L] });
    }
    for (const B of blocks) { B.text = B.lines.map((l) => l.t).join('\n'); B.chars = B.text.replace(/\s/g, '').length; }
    return blocks;
  }

  /* 그리기 명령 → 그림·상자 영역 */
  function graphics(ol, OPS, vp) {
    const W = vp.width, H = vp.height, vt = vp.transform;
    let ctm = [1, 0, 0, 1, 0, 0]; const st = []; const imgs = [], paths = [];
    const paint = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
    const imgOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask].filter((x) => x !== undefined));
    let dash = false;
    for (let i = 0; i < ol.fnArray.length; i++) {
      const fn = ol.fnArray[i], a = ol.argsArray[i];
      if (fn === OPS.save) st.push([ctm, dash]);
      else if (fn === OPS.restore) { const s = st.pop(); if (s) { ctm = s[0]; dash = s[1]; } }
      else if (fn === OPS.transform) ctm = mul(ctm, a);
      else if (fn === OPS.setDash) dash = !!(a && a[0] && a[0].length);
      else if (fn === OPS.paintFormXObjectBegin) { st.push([ctm, dash]); if (a && a[0]) ctm = mul(ctm, a[0]); }
      else if (fn === OPS.paintFormXObjectEnd) { const s = st.pop(); if (s) { ctm = s[0]; dash = s[1]; } }
      else if (imgOps.has(fn)) imgs.push(rectOf(mul(vt, ctm), 0, 0, 1, 1, W, H));
      else if (fn === OPS.constructPath) {
        const mm = a && a[2]; const nx = ol.fnArray[i + 1];
        if (!mm || !isFinite(mm[0]) || !paint.has(nx)) continue;
        const r = rectOf(mul(vt, ctm), mm[0], mm[2], mm[1], mm[3], W, H); // minMax = [minX, maxX, minY, maxY]
        r.dash = dash; paths.push(r);
      }
    }
    return { imgs, paths };
  }

  /* 쪽 하나의 블록 목록을 만든다 */
  function buildBlocks(items, gr) {
    const lines = toLines(items);
    const tblocks = toBlocks(lines);
    const chars = tblocks.reduce((s, b) => s + b.chars, 0);
    const out = [];
    tblocks.sort((a, b) => a.y - b.y || a.x - b.x).forEach((b) => out.push({ type: 'text', ...round(b), fs: b.fs, text: b.text, lines: b.lines.map((l) => ({ ...round(l), t: l.t, fs: l.fs })) }));
    // 사진·그림
    let imgs = gr.imgs.filter((r) => area(r) > 0.002 && r.w > 0.02 && r.h > 0.02);
    let scan = null;
    imgs = imgs.filter((r) => {
      if (area(r) > 0.75) { if (chars < 40) scan = r; return false; }
      return true;
    });
    const merged = [];
    for (const r of imgs) {
      const m = merged.find((q) => inter(q, r) > 0.5 * Math.min(area(q), area(r)));
      if (m) Object.assign(m, union([m, r])); else merged.push({ ...r });
    }
    // 선·면 → 상자와 그림 덩어리
    const boxes = [], small = [];
    for (const p of gr.paths) {
      const A = area(p);
      if (A > 0.85 || (p.w < 0.003 && p.h < 0.003)) continue;
      if (p.w > 0.2 && p.h > 0.05 && A > 0.025) boxes.push(p); else small.push(p);
    }
    const par = small.map((_, i) => i);
    const find = (i) => (par[i] === i ? i : (par[i] = find(par[i])));
    for (let i = 0; i < small.length; i++) for (let j = i + 1; j < small.length; j++) if (near(small[i], small[j], 0.008)) par[find(i)] = find(j);
    const groups = {};
    small.forEach((p, i) => { (groups[find(i)] = groups[find(i)] || []).push(p); });
    const figs = Object.values(groups).filter((g) => g.length >= 4 || area(union(g)) > 0.02).map((g) => ({ ...union(g), n: g.length }))
      .filter((r) => area(r) > 0.006 && r.w > 0.04 && r.h > 0.03).sort((a, b) => area(b) - area(a)).slice(0, 30);
    const vis = [];
    for (const r of merged.concat(figs)) {
      const m = vis.find((q) => inter(q, r) > 0.6 * Math.min(area(q), area(r)));
      if (m) Object.assign(m, union([m, r])); else vis.push({ ...r });
    }
    vis.sort((a, b) => a.y - b.y || a.x - b.x).forEach((r) => out.push({ type: 'fig', ...round(r) }));
    const bx = [];
    for (const r of boxes) if (!bx.find((q) => inter(q, r) > 0.9 * Math.min(area(q), area(r)))) bx.push(r);
    bx.sort((a, b) => a.y - b.y || a.x - b.x).slice(0, 20).forEach((r) => out.push({ type: 'box', ...round(r) }));
    if (scan) out.push({ type: 'scan', ...round(scan) });
    out.forEach((b, i) => (b.id = i + 1));
    return { blocks: out, chars, scanned: !!scan, lines };
  }

  /* 본문 글꼴 크기: 글자 수로 무게를 둔 최빈값 */
  function bodyFont(blockLists) {
    const c = {};
    for (const bl of blockLists) for (const b of bl) if (b.type === 'text') for (const l of b.lines) {
      const k = Math.round(l.fs * 2) / 2; c[k] = (c[k] || 0) + l.t.replace(/\s/g, '').length;
    }
    let best = null, n = 0; for (const k in c) if (c[k] > n) { n = c[k]; best = +k; }
    return best;
  }

  /* 영역 안의 글 */
  function regionText(lines, r) {
    const pad = 0.004;
    return lines.filter((l) => inside({ x: l.x + l.w / 2, y: l.y + l.h / 2 }, r, pad)).sort((a, b) => a.y - b.y || a.x - b.x).map((l) => l.t).join('\n');
  }
  function regionTextFromItems(items, r) { return regionText(toLines(items.filter((it) => inside({ x: it.x + it.w / 2, y: it.y + it.h / 2 }, r, 0.004))), r); }

  const CAP = /^\s*[<\[〈《(]?\s*(그림|지도|표|사진|그래프|자료|도표|기후\s?그래프|읽기\s?자료|사례)\s*([0-9Ⅰ-Ⅹ]+(?:\s*[-–.]\s*[0-9]+)?)\s*[>\]〉》)]?/;
  const SRC = /(출처|자료)\s*[:：]\s*[^\n]{2,60}|(통계청|국토지리정보원|기상청|국가통계포털|KOSIS|UN\b|유엔|세계은행|World Bank|FAO|OECD|한국은행|환경부|국토교통부|NASA|IPCC)[^\n]{0,40}/;
  function guessKind(word, txt, hasVis) {
    if (/기온|강수/.test(txt) && /(월|℃|mm)/.test(txt)) return '기후 그래프';
    if (/읽기|사례/.test(word) || (/자료/.test(word) && !hasVis)) return '읽기 자료';
    if (/^그림$|자료/.test(word) && /(위성|항공)\s?사진|사진/.test(txt.split('\n')[0] + txt)) return '사진';
    if (/지도/.test(word)) return '지도';
    if (/^표$|도표/.test(word)) return '통계표';
    if (/사진/.test(word)) return '사진';
    if (/그래프/.test(word)) return '그래프';
    if (/읽기|사례/.test(word)) return '읽기 자료';
    if (/단면|모식|구조/.test(txt)) return '모식도·단면도';
    if (/분포|지도/.test(txt)) return '지도';
    if (/단위|\(%\)|만\s?명|백만|변화|추이/.test(txt)) return '그래프';
    if (/자료/.test(word)) return hasVis ? '기타' : '읽기 자료';
    return hasVis ? '기타' : '읽기 자료';
  }
  function findSource(t) { const m = (t || '').match(SRC); return m ? m[0].replace(/^(출처|자료)\s*[:：]\s*/, '').trim() : ''; }

  /* 규칙으로 쪽 분석 */
  function rulePage(blocks, lines, body) {
    const texts = blocks.filter((b) => b.type === 'text');
    const vis = blocks.filter((b) => b.type === 'fig');
    const boxes = blocks.filter((b) => b.type === 'box');
    const used = new Set(); const items = [];
    for (const tb of texts) {
      const first = tb.text.split('\n')[0];
      const m = first.match(CAP);
      if (!m) continue;
      if (body && tb.fs > body * 1.6) continue;
      const word = m[1].replace(/\s/g, ' '), num = m[2].replace(/\s/g, '');
      let best = null, bd = 1;
      for (const v of vis.concat(boxes)) {
        if (used.has(v.id)) continue;
        const ov = Math.min(v.x + v.w, tb.x + tb.w) - Math.max(v.x, tb.x);
        if (ov < Math.min(v.w, tb.w) * 0.3) continue;
        const d = tb.y >= v.y + v.h ? tb.y - (v.y + v.h) : v.y >= tb.y + tb.h ? v.y - (tb.y + tb.h) : 0;
        const dd = d + (v.type === 'box' ? 0.02 : 0);
        if (d < 0.08 && dd < bd) { bd = dd; best = v; }
      }
      const parts = [tb]; if (best) { parts.push(best); used.add(best.id); }
      const boxOnly = best && best.type === 'box';
      let reg = union(parts);
      const src = texts.find((t) => !used.has(t.id) && t !== tb && /^\s*(출처|자료)\s*[:：]/.test(t.text) && t.y >= reg.y + reg.h - 0.005 && t.y - (reg.y + reg.h) < 0.035 && Math.min(t.x + t.w, reg.x + reg.w) - Math.max(t.x, reg.x) > 0);
      if (src) { parts.push(src); used.add(src.id); reg = union(parts); }
      if (best && !boxOnly) for (const t of texts) {
        if (used.has(t.id) || t === tb || (body && t.fs >= body * 0.95) || t.chars > 40) continue;
        if (near(t, best, 0.015)) { parts.push(t); used.add(t.id); }
      }
      reg = union(parts);
      const t = regionText(lines, reg);
      const title = first.replace(CAP, '').replace(/^[\s.:·]+/, '').trim() || `${word} ${num}`;
      items.push({ blocks: parts.map((p) => p.id), region: round(reg), title, label: `${word.replace(/\s/g, '')} ${num}`, kind: guessKind(word, t, !!best && !boxOnly), source: findSource(t), text: t, conf: best ? 0.55 : 0.4, cont: /\(계속\)/.test(first) ? 'prev' : 'none' });
      used.add(tb.id);
    }
    const taken = items.map((i) => i.region);
    for (const v of vis) {
      if (used.has(v.id) || area(v) < 0.03) continue;
      if (taken.some((r) => inter(r, v) > 0.5 * area(v))) continue;
      const t = regionText(lines, v);
      items.push({ blocks: [v.id], region: round(v), title: '제목 없는 그림', label: '', kind: guessKind('', t, true), source: findSource(t), text: t, conf: 0.3, cont: 'none' });
      used.add(v.id); taken.push(v);
    }
    for (const b of boxes) {
      if (used.has(b.id) || taken.some((r) => inter(r, b) > 0.4 * area(b))) continue;
      const inner = texts.filter((t) => inter(t, b) > 0.8 * area(t));
      const nl = inner.reduce((s, t) => s + t.lines.length, 0);
      if (nl < 3) continue;
      const t = regionText(lines, b);
      items.push({ blocks: [b.id], region: round(b), title: (inner[0] && inner[0].text.split('\n')[0].slice(0, 40)) || '읽기 자료', label: '', kind: '읽기 자료', source: findSource(t), text: t, conf: 0.35, cont: 'none' });
      taken.push(b);
    }
    return items;
  }

  /* 차례 */
  const TOC_HEAD = /차\s*례|목\s*차|CONTENTS/i;
  const ROMAN = 'ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ';
  function isTocLike(lines) { return rows(lines).filter((l) => (/\d{1,3}\s*$/.test(l.t) || /^\s*\d{1,3}\s+\S/.test(l.t)) && l.t.length > 3).length >= 5; }
  function rows(lines) {
    const rs = [];
    for (const l of lines.map((q) => ({ ...q, cy: q.cy ?? q.y + q.h / 2 })).sort((a, b) => a.cy - b.cy || a.x - b.x)) {
      const r = rs.find((q) => Math.abs(q.cy - (l.y + l.h / 2)) < Math.min(q.h, l.h) * 0.6);
      if (r) { r.parts.push(l); r.h = Math.max(r.h, l.h); r.fs = Math.max(r.fs, l.fs); } else rs.push({ cy: l.y + l.h / 2, h: l.h, fs: l.fs, parts: [l] });
    }
    return rs.map((r) => ({ t: r.parts.sort((a, b) => a.x - b.x).map((p) => p.t).join(' '), fs: r.fs, x: Math.min(...r.parts.map((p) => p.x)) }));
  }
  function parseTocLines(lines) {
    const out = [];
    for (const l of rows(lines)) {
      const t = l.t.replace(/\s+/g, ' ').trim();
      let m = t.match(/^(.*?\S)[\s·.…‥_-]{1,}(\d{1,3})$/);
      if (!m) { const f = t.match(/^(\d{1,3})\s+(\D.*\S)$/); if (f) m = [t, f[2], f[1]]; }
      if (!m) {
        if (new RegExp('^[' + ROMAN + ']').test(t) || /^\d{1,2}\.\s*\D/.test(t) || /^\(\d+\)/.test(t)) m = [t, t, ''];
        else continue;
      }
      let title = m[1].replace(/[·.…‥\s]+$/, '').trim(); const page = m[2] ? +m[2] : null;
      if (title.length < 2 || /^\d+$/.test(title)) continue;
      let level = 3;
      if (new RegExp('^[' + ROMAN + ']').test(title) || /^[IVX]+\s*[.)]/.test(title) || /^(제\s*)?\d+\s*단원|^대단원/.test(title)) level = 1;
      else if (/^\d{1,2}\s*[.)]?\s*\D/.test(title) && !/^\d+\s*-\s*\d+/.test(title)) level = 2;
      else if (/^\(?\d+\)|^[①-⑳]|^\d+\s*-\s*\d+|^[가-하]\./.test(title)) level = 3;
      else level = l.fs >= 12 ? 1 : 2;
      out.push({ level, title, page });
    }
    for (let i = out.length - 1; i >= 0; i--) if (out[i].page == null) out[i].page = (out[i + 1] && out[i + 1].page) || null;
    const lv = [...new Set(out.map((o) => o.level))].sort();
    if (lv.length && lv[0] > 1) out.forEach((o) => (o.level -= lv[0] - 1));
    return out;
  }

  /* 인쇄 쪽 번호 찾기: 위·아래 여백의 숫자만 있는 글 */
  function printedNumber(items) {
    const c = items.filter((it) => /^\s*\d{1,3}\s*$/.test(it.s) && (it.y < 0.07 || it.y + it.h > 0.93));
    return c.length ? +c[0].s.trim() : null;
  }
  function offsetFrom(pairs) {
    const c = {};
    for (const [pdf, pr] of pairs) if (pr != null) { const k = pdf - pr; c[k] = (c[k] || 0) + 1; }
    let best = null, n = 0; for (const k in c) if (c[k] > n) { n = c[k]; best = +k; }
    if (best === null || n < Math.max(2, pairs.filter((p) => p[1] != null).length * 0.5)) return null;
    const p = pairs.find((q) => q[1] != null && q[0] - q[1] === best);
    return { pdf: p[0], printed: p[1] };
  }

  g.GeoExtract = { textItems, toLines, toBlocks, graphics, buildBlocks, bodyFont, regionText, regionTextFromItems, rulePage, TOC_HEAD, isTocLike, parseTocLines, printedNumber, offsetFrom, union, area, inter, round, findSource, CAP };
})(typeof window !== 'undefined' ? window : globalThis);
