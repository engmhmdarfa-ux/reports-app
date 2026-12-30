/* ocr-slip.js — قراءة أرقام جدول القسيمة من صورة، على الجهاز نفسه.
   لا اتصال بالنت ولا مكتبات خارجية.
   API:
     OcrSlip.setTemplates([{label:'5', vec:Float32Array(784), cell:'r0A'}, ...])
     OcrSlip.read(imgOrCanvas, {rows:6, pens:'ABCDEFGH', prior:{'r0A':'1640'}})
       -> {ok, cells:[{text,conf,crop,n}], grid:{v,h}, ms}
     OcrSlip.templatesFromCell(crop, text)  -> قوالب من صورة خانة معروفة القيمة
*/
(function (global) {
  'use strict';
  var N = 28, MAXW = 2000;

  /* ---------- صورة ---------- */
  function toGray(imgData) {
    var d = imgData.data, n = imgData.width * imgData.height, g = new Float32Array(n);
    for (var i = 0; i < n; i++) g[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
    return g;
  }
  function boxMean(g, w, h, r) {
    var I = new Float64Array((w + 1) * (h + 1)), x, y, s;
    for (y = 0; y < h; y++) {
      s = 0;
      for (x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; }
    }
    var out = new Float32Array(w * h);
    for (y = 0; y < h; y++) {
      var y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r), a0 = y0 * (w + 1), a1 = (y1 + 1) * (w + 1);
      for (x = 0; x < w; x++) {
        var x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
        var area = (y1 - y0 + 1) * (x1 - x0 + 1);
        out[y * w + x] = (I[a1 + x1 + 1] - I[a0 + x1 + 1] - I[a1 + x0] + I[a0 + x0]) / area;
      }
    }
    return out;
  }
  /* عتبة أوتسو على الصورة كلها */
  function otsu(g, n) {
    var hist = new Int32Array(256), i, t;
    for (i = 0; i < n; i++) hist[Math.max(0, Math.min(255, Math.round(g[i])))]++;
    var total = n, sum = 0;
    for (t = 0; t < 256; t++) sum += t * hist[t];
    var sumB = 0, wB = 0, best = 0, thr = 128;
    for (t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      var wF = total - wB; if (!wF) break;
      sumB += t * hist[t];
      var mB = sumB / wB, mF = (sum - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = t; }
    }
    return thr;
  }

  function binarize(g, w, h, delta) {
    var mean = boxMean(g, w, h, 20), m = new Uint8Array(w * h);
    for (var i = 0; i < m.length; i++) m[i] = (g[i] < mean[i] - delta) ? 1 : 0;
    return m;
  }

  /* ---------- خطوط ---------- */
  function peaksOf(score, min, merge) {
    var out = [], st = -1, i;
    for (i = 0; i < score.length; i++) {
      if (score[i] >= min) { if (st < 0) st = i; }
      else if (st >= 0) { out.push([st, i - 1]); st = -1; }
    }
    if (st >= 0) out.push([st, score.length - 1]);
    var res = [];
    for (i = 0; i < out.length; i++) {
      if (res.length && out[i][0] - res[res.length - 1][1] <= merge) res[res.length - 1][1] = out[i][1];
      else res.push([out[i][0], out[i][1]]);
    }
    return res.map(function (p) { return Math.round((p[0] + p[1]) / 2); });
  }
  function verticalLines(m, w, h) {
    var score = new Float32Array(w), x, y;
    for (x = 0; x < w; x++) {
      var best = 0, cur = 0;
      for (y = 0; y < h; y++) { if (m[y * w + x]) { cur++; if (cur > best) best = cur; } else cur = 0; }
      score[x] = best;
    }
    var lines = peaksOf(score, Math.round(h * 0.15), 6);
    // لو فيه خطوط أكتر من 13 (خط زايد): نشيل الأقرب للتاني
    while (lines.length > 13) {
      var bi = -1, bv = 1e18;
      for (var k = 1; k < lines.length; k++) { var gg = lines[k] - lines[k - 1]; if (gg < bv) { bv = gg; bi = k; } }
      var rem = (bi === lines.length - 1) ? bi - 1 : bi;
      lines.splice(rem, 1);
    }
    return lines;
  }
  function horizontalLines(m, w, h, bandX0, bandX1) {
    var bw = bandX1 - bandX0, score = new Float32Array(h), x, y;
    for (y = 0; y < h; y++) {
      var best = 0, cur = 0;
      for (x = bandX0; x < bandX1; x++) { if (m[y * w + x]) { cur++; if (cur > best) best = cur; } else cur = 0; }
      score[y] = best;
    }
    var lines = peaksOf(score, Math.round(bw * 0.55), 5);
    // أطول سلسلة مسافات متساوية (ارتفاع صف معقول)
    var lo = h * 0.015, hi = h * 0.075, best = null, cur = [lines[0]];
    for (var i = 1; i < lines.length; i++) {
      var g = lines[i] - lines[i - 1];
      if (g >= lo && g <= hi) cur.push(lines[i]);
      else { if (!best || cur.length > best.length) best = cur; cur = [lines[i]]; }
    }
    if (!best || cur.length > best.length) best = cur;
    return best;
  }

  /* ---------- تقطيع خانة ---------- */
  function cellData(m, w, x0, x1, y0, y1) {
    var pad = 3;
    x0 += pad; x1 -= pad; y0 += pad; y1 -= pad;
    var cw = x1 - x0, ch = y1 - y0;
    if (cw < 5 || ch < 5) return null;
    var sub = new Uint8Array(cw * ch), x, y, i, j, k;
    for (y = 0; y < ch; y++) for (x = 0; x < cw; x++) sub[y * cw + x] = m[(y0 + y) * w + (x0 + x)];
    // شيل بقايا الخطوط
    for (y = 0; y < ch; y++) {
      i = 0;
      while (i < cw) {
        if (sub[y * cw + i]) { j = i; while (j < cw && sub[y * cw + j]) j++; if (j - i > cw * 0.65) for (k = i; k < j; k++) sub[y * cw + k] = 0; i = j; }
        else i++;
      }
    }
    for (x = 0; x < cw; x++) {
      i = 0;
      while (i < ch) {
        if (sub[i * cw + x]) { j = i; while (j < ch && sub[j * cw + x]) j++; if ((j - i > ch * 0.6 && (x <= 2 || x >= cw - 3)) || (j - i > ch * 0.9 && i <= 1 && j >= ch - 1)) for (k = i; k < j; k++) sub[k * cw + x] = 0; i = j; }
        else i++;
      }
    }
    var colOn = new Uint8Array(cw);
    for (x = 0; x < cw; x++) { var s = 0; for (y = 0; y < ch; y++) s += sub[y * cw + x]; colOn[x] = s > 0 ? 1 : 0; }
    var runs = [], st = -1;
    for (x = 0; x < cw; x++) {
      if (colOn[x]) { if (st < 0) st = x; }
      else if (st >= 0) { runs.push([st, x]); st = -1; }
    }
    if (st >= 0) runs.push([st, cw]);
    var merged = [];
    for (i = 0; i < runs.length; i++) {
      if (merged.length && runs[i][0] - merged[merged.length - 1][1] <= 2) merged[merged.length - 1][1] = runs[i][1];
      else merged.push([runs[i][0], runs[i][1]]);
    }
    var groups = [];
    for (i = 0; i < merged.length; i++) {
      var a = merged[i][0], b = merged[i][1], ys = -1, ye = -1, ink = 0;
      for (y = 0; y < ch; y++) for (x = a; x < b; x++) if (sub[y * cw + x]) { ink++; if (ys < 0) ys = y; ye = y; }
      if (ys < 0 || ink < 22) continue;
      var bw = b - a, bh = ye - ys + 1;
      if (bh <= 9 && bw >= 8 && ink < 260) continue;                 // شرطة أفقية
      if (bw <= 3 && bh >= 0.85 * ch && (a <= 3 || b >= cw - 3)) continue;  // بقايا خط رأسي عند الحد
      if (ink < 0.16 * bw * bh && bh < 0.8 * ch) continue;            // خط رفيع = مش رقم
      groups.push({ a: a, b: b, y0: ys, y1: ye + 1, ink: ink });
    }
    return { sub: sub, cw: cw, ch: ch, groups: groups };
  }

  /* ---------- 28×28 ---------- */
  function crop28(src, sw, sx0, sx1, sy0, sy1) {
    var w = sx1 - sx0, h = sy1 - sy0;
    if (w < 2 || h < 2) return null;
    var sc = Math.min(20 / h, 20 / w);
    var nw = Math.max(1, Math.round(w * sc)), nh = Math.max(1, Math.round(h * sc));
    var out = new Float32Array(N * N), oy = Math.floor((N - nh) / 2), ox = Math.floor((N - nw) / 2);
    var x, y, ix, iy, sxA, sxB, syA, syB, cnt, sum;
    for (y = 0; y < nh; y++) {
      syA = sy0 + Math.floor(y * h / nh);
      syB = sy0 + Math.max(syA - sy0 + 1, Math.floor((y + 1) * h / nh));
      for (x = 0; x < nw; x++) {
        sxA = sx0 + Math.floor(x * w / nw);
        sxB = sx0 + Math.max(sxA - sx0 + 1, Math.floor((x + 1) * w / nw));
        sum = 0; cnt = 0;
        for (iy = syA; iy < syB; iy++) for (ix = sxA; ix < sxB; ix++) { sum += src[iy * sw + ix] ? 1 : 0; cnt++; }
        out[(oy + y) * N + (ox + x)] = cnt ? sum / cnt : 0;
      }
    }
    return out;
  }

  /* ---------- قوالب ---------- */
  var TPL = [], MEDAR = 0.75;
  function recalcAR() {
    var a = [];
    for (var i = 0; i < TPL.length; i++) if (TPL[i].ar) a.push(TPL[i].ar);
    if (a.length < 8) return;
    a.sort(function (p, q) { return p - q; });
    MEDAR = a[Math.floor(a.length / 2)] || 0.75;
  }
  function setTemplates(l) { TPL = (l || []).filter(function (t) { return t && t.vec && t.vec.length === N * N; }); recalcAR(); }
  function addTemplates(l) { for (var i = 0; i < l.length; i++) TPL.push(l[i]); recalcAR(); }
  function nearest(vec, excludeCell) {
    var bd = 1e9, bl = '', i, j;
    for (i = 0; i < TPL.length; i++) {
      var t = TPL[i];
      if (excludeCell && t.cell === excludeCell) continue;
      var d = 0, v = t.vec;
      for (j = 0; j < vec.length; j++) { var df = vec[j] - v[j]; d += df * df; if (d > bd) break; }
      if (d < bd) { bd = d; bl = t.label; }
    }
    return { label: bl, dist: Math.sqrt(bd) };
  }

  /* ---------- تقسيم مجموعة إلى k أرقام ---------- */
  function splitGroup(cd, g, k) {
    var sub = cd.sub, cw = cd.cw, a = g.a, b = g.b, gy0 = g.y0, gy1 = g.y1, w = b - a, x, y, i;
    if (k < 1) return [];
    var col = new Float32Array(w), mx = 1;
    for (x = 0; x < w; x++) { var s = 0; for (y = gy0; y < gy1; y++) s += sub[y * cw + a + x]; col[x] = s; if (s > mx) mx = s; }
    if (k === 1) return [[a, b, gy0, gy1]];
    // نختار k-1 نقطة قطع عند أقل حبر حول المكان المتوقع
    var cuts = [];
    for (i = 1; i < k; i++) {
      var tgt = Math.round(w * i / k), lo = Math.max(1, tgt - Math.round(w / (2 * k))), hi = Math.min(w - 2, tgt + Math.round(w / (2 * k)));
      var bi = tgt, bv = 1e9;
      for (x = lo; x <= hi; x++) if (col[x] < bv) { bv = col[x]; bi = x; }
      cuts.push(bi);
    }
    cuts.sort(function (p, q) { return p - q; });
    var bounds = [0].concat(cuts, [w]), out = [];
    for (i = 0; i + 1 < bounds.length; i++) {
      var x0 = bounds[i], x1 = bounds[i + 1];
      var ys = -1, ye = -1;
      for (y = gy0; y < gy1; y++) { for (x = a + x0; x < a + x1; x++) if (sub[y * cw + x]) { if (ys < 0) ys = y; ye = y; break; } }
      if (ys < 0) continue;
      out.push([a + x0, a + x1, ys, ye + 1]);
    }
    return out;
  }

  /* تقسيم الخانة إلى L رقم: مجموعات طبيعية ثم دمج/تقسيم للوصول للعدد */
  function segsToL(cd, L) {
    var sub = cd.sub, cw = cd.cw, ch = cd.ch, x, y, i;
    var groups = cd.groups.map(function (g) { return { a: g.a, b: g.b, y0: g.y0, y1: g.y1 }; });
    if (!groups.length) return [];
    // دمج الأقرب لحد ما نوصل لـ L
    while (groups.length > L) {
      var bi = 0, bv = 1e18;
      for (i = 1; i < groups.length; i++) {
        var gap = groups[i].a - groups[i - 1].b;
        if (gap < bv) { bv = gap; bi = i; }
      }
      groups[bi - 1].b = groups[bi].b;
      groups[bi - 1].y0 = Math.min(groups[bi - 1].y0, groups[bi].y0);
      groups[bi - 1].y1 = Math.max(groups[bi - 1].y1, groups[bi].y1);
      groups.splice(bi, 1);
    }
    // تقسيم الأوسع (بالحبر) لحد ما نوصل لـ L
    while (groups.length < L) {
      var wi = 0, ww = -1;
      for (i = 0; i < groups.length; i++) {
        var ink = 0;
        for (y = groups[i].y0; y < groups[i].y1; y++) for (x = groups[i].a; x < groups[i].b; x++) if (sub[y * cw + x]) ink++;
        var score = (groups[i].b - groups[i].a) * (ink > 0 ? 1 : 0.1);
        if (score > ww) { ww = score; wi = i; }
      }
      var g = groups[wi], w = g.b - g.a;
      if (w < 4) break;
      var col = new Float32Array(w), mx = 1;
      for (x = 0; x < w; x++) { var s2 = 0; for (y = g.y0; y < g.y1; y++) s2 += sub[y * cw + g.a + x]; col[x] = s2; if (s2 > mx) mx = s2; }
      var mid = w / 2, lo = Math.max(1, Math.round(mid - w * 0.25)), hi = Math.min(w - 2, Math.round(mid + w * 0.25));
      var cut = Math.round(mid), cv2 = 1e18;
      for (x = lo; x <= hi; x++) if (col[x] < cv2) { cv2 = col[x]; cut = x; }
      groups.splice(wi, 1, { a: g.a, b: g.a + cut, y0: g.y0, y1: g.y1 }, { a: g.a + cut, b: g.b, y0: g.y0, y1: g.y1 });
    }
    var out = [];
    for (i = 0; i < groups.length; i++) {
      var gg = groups[i], sy = -1, ey = -1;
      for (y = 0; y < ch; y++) { for (x = gg.a; x < gg.b; x++) if (sub[y * cw + x]) { if (sy < 0) sy = y; ey = y; break; } }
      if (sy < 0) continue;
      out.push([gg.a, gg.b, sy, ey + 1]);
    }
    return out;
  }

  function classifySeg(cd, seg, cellId) {
    var vec = crop28(cd.sub, cd.cw, seg[0], seg[1], seg[2], seg[3]);
    if (!vec) return { label: '', dist: 9 };
    return nearest(vec, cellId);
  }

  /* ---------- قراءة الورقة ---------- */
  function read(source, opts) {
    opts = opts || {};
    var t0 = (global.performance ? performance.now() : Date.now());
    var rows = opts.rows || 6, pens = opts.pens || 'ABCDEFGH', prior = opts.prior || {};
    var w0 = source.naturalWidth || source.width, h0 = source.naturalHeight || source.height;
    var sc = Math.min(1, MAXW / w0), w = Math.round(w0 * sc), h = Math.round(h0 * sc);
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, w, h);
    var g = toGray(ctx.getImageData(0, 0, w, h));
    var mLine = binarize(g, w, h, 6);
    var inkT = opts.inkAbs || otsu(g, w * h);
    var mInk = new Uint8Array(w * h);
    for (var q0 = 0; q0 < w * h; q0++) mInk[q0] = g[q0] < inkT ? 1 : 0;

    var v = verticalLines(mLine, w, h);
    if (v.length < 8) return { ok: false, reason: 'nogrid', ms: 0 };
    // نطاق عمود البيان = أعرض فراغ بين خطين
    var bestGap = 0, bx0 = 0, bx1 = 0;
    for (var i = 1; i < v.length; i++) if (v[i] - v[i - 1] > bestGap) { bestGap = v[i] - v[i - 1]; bx0 = v[i - 1]; bx1 = v[i]; }
    var hl = horizontalLines(mLine, w, h, bx0 + 6, bx1 - 6);
    if (hl.length < rows + 2) return { ok: false, reason: 'norows', ms: 0 };

    // الخانات: نحتاج 12 عمود. لو العدد مش 12 نقسم بالتساوي.
    var cols = v;
    if (cols.length !== 13) {
      var lo = v[0], hi = v[v.length - 1];
      cols = [];
      for (i = 0; i <= 12; i++) cols.push(Math.round(lo + (hi - lo) * i / 12));
    }
    var colIdx = { A: 10, B: 9, C: 8, D: 7, E: 6, F: 5, G: 3, H: 2 };

    // صفوف الإدخال = أول (rows) صفوف من جسم الجدول
    var bodyTop = 0;
    for (i = 0; i + 1 < hl.length; i++) { }
    // آخر 12 خط = جسم الجدول (11 صف) — ناخد أول rows منها
    var start = Math.max(0, hl.length - 12);
    // لو أول فراغ أكبر من ارتفاع صف (خط رأس الجدول) نبدأ بعده
    var gaps = [];
    for (i = Math.max(1, hl.length - 11); i < hl.length; i++) gaps.push(hl[i] - hl[i - 1]);
    gaps.sort(function (p, q) { return p - q; });
    var medGap = gaps[Math.floor(gaps.length / 2)] || 40;
    while (start + 1 < hl.length && (hl[start + 1] - hl[start]) > 1.6 * medGap) start++;

    var cells = [], flat = [];
    for (var r = 0; r < rows; r++) {
      var rowOut = [];
      for (var c = 0; c < pens.length; c++) {
        var pen = pens.charAt(c), ci = colIdx[pen], id = 'r' + r + pen;
        var cx0 = cols[ci], cx1 = cols[ci + 1];
        var cy0 = hl[start + r], cy1 = hl[start + r + 1];
        var cd = cellData(mInk, w, cx0, cx1, cy0, cy1);
        var text = '', dist = 0, n = 0, crop = null, nGroups = 0, pv = '';
        if (cd && cd.groups.length) {
          nGroups = cd.groups.length;
          pv = prior[id] ? String(prior[id]).replace(/[^0-9]/g, '') : '';
          var segs = [], inkH = 0, inkW = 0;
          // ارتفاع الحبر لتقدير عدد الأرقام لو مفيش مرجع
          var bx0 = -1, bx1 = -1, by0 = -1, by1 = -1;
          for (var yy = 0; yy < cd.ch; yy++) for (var xx = 0; xx < cd.cw; xx++) if (cd.sub[yy * cd.cw + xx]) { if (by0 < 0) by0 = yy; by1 = yy; if (bx0 < 0 || xx < bx0) bx0 = xx; if (xx > bx1) bx1 = xx; }
          var Ld = pv ? pv.length : 0;
          if (!Ld && by0 >= 0) Ld = Math.max(1, Math.min(5, Math.round((bx1 - bx0 + 1) / Math.max(8, MEDAR * (by1 - by0 + 1)))));
          /* 2026-12-30: اختيار عدد الأرقام اللي يطلع أقل مسافة تصنيف (بدل التقدير بالعرض) */
          if (TPL.length) {
            var best = null;
            for (var LL = 1; LL <= 5; LL++) {
              var sg = segsToL(cd, LL);
              if (!sg.length || sg.length !== LL) continue;
              var tx = '', ds = 0, okd = 0;
              for (var qq = 0; qq < sg.length; qq++) {
                var c2 = classifySeg(cd, sg[qq], id);
                if (!c2.label) continue;
                okd++; tx += c2.label; ds += c2.dist;
              }
              if (!okd) continue;
              var wsum = 0, wmax = 1, wmin = 1e9;
              for (var wq = 0; wq < sg.length; wq++) { var wd = sg[wq][1] - sg[wq][0]; wsum += wd; if (wd > wmax) wmax = wd; if (wd < wmin) wmin = wd; }
              var wmean = wsum / Math.max(1, sg.length);
              var sc2 = (ds / okd) + (Ld && LL !== Ld ? 0.6 : 0) + 0.45 * (LL - 1) + (wmean > 0 ? 0.25 * ((wmax - wmin) / wmean) : 0) + (wmean > 0 && wmin < 0.35 * wmean ? 1.0 : 0);   // ميل خفيف للتقدير القديم
              if (!best || sc2 < best.sc) best = { sc: sc2, tx: tx, ds: ds, n: okd, segs: sg };
            }
            if (best) { text = best.tx; dist = best.ds; n = best.n; segs = best.segs; }
          }
          dist = n ? dist / n : 9;
          crop = preview(cd);
        }
        var conf = n ? Math.max(0, 1 - dist / 12) : 0;

        if (text && pv) {   // مرجع أمس
          var a1 = parseFloat(text), a2 = parseFloat(pv);
          if (!isNaN(a1) && !isNaN(a2) && a2 > 0 && Math.abs(a1 - a2) / a2 < 0.25) conf = Math.min(1, conf + 0.25);
        }
        rowOut.push({ text: text, conf: conf, crop: crop, n: n, groups: nGroups, _cd: cd });
      }
      cells.push(rowOut);
    }
    var t1 = (global.performance ? performance.now() : Date.now());
    return { ok: true, cells: cells, grid: { v: cols, h: hl, start: start }, ms: Math.round(t1 - t0) };
  }

  function preview(cd) {
    try {
      var c = document.createElement('canvas'); c.width = cd.cw; c.height = cd.ch;
      var x = c.getContext('2d'), im = x.createImageData(cd.cw, cd.ch);
      for (var i = 0; i < cd.cw * cd.ch; i++) {
        var v = cd.sub[i] ? 25 : 255;
        im.data[i * 4] = v; im.data[i * 4 + 1] = v; im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255;
      }
      x.putImageData(im, 0, 0);
      return c.toDataURL('image/png');
    } catch (e) { return null; }
  }

  /* ---------- تعلّم: قوالب من خانة المستخدم أكّد قيمتها ---------- */
  function segCount(cd, g, k, cellId) {
    // أحسن تقطيع للمجموعة بعدد أرقام k
    var sub = cd.sub, cw = cd.cw, a = g.a, b = g.b, gy0 = g.y0, gy1 = g.y1, w = b - a, x, y;
    if (w < 3 || k < 1) return null;
    var col = new Float32Array(w), mx = 1;
    for (x = 0; x < w; x++) { var s = 0; for (y = gy0; y < gy1; y++) s += sub[y * cw + a + x]; col[x] = s; if (s > mx) mx = s; }
    var cuts = [0];
    for (x = 1; x < w - 1; x++) if (col[x] < 0.30 * mx) cuts.push(x);
    cuts.push(w);
    var best = {}; best[0] = { 0: { sc: 0, path: [] } };
    for (var j = 1; j < cuts.length; j++) {
      for (var i = 0; i < j; i++) {
        if (!best[cuts[i]]) continue;
        var x0 = cuts[i], x1 = cuts[j];
        if (x1 - x0 < 3) continue;
        var ys = -1, ye = -1;
        for (y = gy0; y < gy1; y++) { for (x = a + x0; x < a + x1; x++) if (sub[y * cw + x]) { if (ys < 0) ys = y; ye = y; break; } }
        if (ys < 0) continue;
        var vec = crop28(sub, cw, a + x0, a + x1, ys, ye + 1);
        if (!vec) continue;
        for (var kk in best[cuts[i]]) {
          var n2 = parseInt(kk, 10) + 1;
          if (n2 > k) continue;
          var d = 0;
          if (TPL.length) { var r = nearest(vec, cellId); d = r.dist / N; }
          var sc = best[cuts[i]][kk].sc + (TPL.length ? (1 - d) : 1);
          if (!best[cuts[j]]) best[cuts[j]] = {};
          if (!best[cuts[j]][n2] || sc > best[cuts[j]][n2].sc) best[cuts[j]][n2] = { sc: sc, path: best[cuts[i]][kk].path.concat([[a + x0, a + x1, ys, ye + 1]]) };
        }
      }
    }
    var fin = best[w] && best[w][k];
    return fin ? fin.path : null;
  }

  function shiftVec(v, dx, dy) {
    var o = new Float32Array(N * N);
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
      var sx = x - dx, sy = y - dy;
      if (sx < 0 || sy < 0 || sx >= N || sy >= N) continue;
      o[y * N + x] = v[sy * N + sx];
    }
    return o;
  }

  function learnCell(cd, text, cellId) {
    var out = [];
    if (!cd) return out;
    var digits = String(text).replace(/[^0-9]/g, '');
    if (!digits) return out;

    var segs = segsToL(cd, digits.length);
    for (var i = 0; i < segs.length && i < digits.length; i++) {
      var b = segs[i];
      var vec = crop28(cd.sub, cd.cw, b[0], b[1], b[2], b[3]);
      if (vec) {
        var ar = (b[1] - b[0]) / Math.max(1, b[3] - b[2]);
        out.push({ label: digits.charAt(i), vec: vec, cell: cellId, ar: ar });
        // نسخ مزحزحة شوية عشان تفرق بين الكتابات
        var shifts = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        for (var si = 0; si < shifts.length; si++) {
          var sh = shiftVec(vec, shifts[si][0], shifts[si][1]);
          if (sh) out.push({ label: digits.charAt(i), vec: sh, cell: cellId, ar: ar });
        }
      }
    }
    return out;
  }

  /* تنضيف القوالب: نشيل اللي مش متسق مع أقرب قالب تاني */
  function pruneTemplates() {
    var keep = [], i, j;
    for (i = 0; i < TPL.length; i++) {
      var bd = 1e18, bl = '', t = TPL[i];
      for (j = 0; j < TPL.length; j++) {
        if (i === j) continue;
        var o = TPL[j], d = 0;
        for (var q = 0; q < t.vec.length; q++) { var df = t.vec[q] - o.vec[q]; d += df * df; if (d > bd) break; }
        if (d < bd) { bd = d; bl = o.label; }
      }
      if (bl === t.label) keep.push(t);
    }
    TPL = keep;
    return keep.length;
  }

  global.OcrSlip = {
    read: read,
    setTemplates: setTemplates,
    addTemplates: addTemplates,
    countTemplates: function () { return TPL.length; },
    setSegParams: function (w, p) { SEG_W = w; SEG_PEN = p; },
    _otsu: otsu,
    pruneTemplates: pruneTemplates,
    learnCell: learnCell,
    _segsToL: segsToL,
    _cellData: cellData, _crop28: crop28, _preview: preview,
    _binarize: binarize, _toGray: toGray, _verticalLines: verticalLines, _horizontalLines: horizontalLines
  };
})(window);
