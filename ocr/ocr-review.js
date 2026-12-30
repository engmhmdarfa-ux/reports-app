/* ocr-review.js — شاشة مراجعة أرقام القسيمة (تعرض صورة كل خانة + القراءة + تعديل) */
(function (global) {
  'use strict';

  var STYLE_ID = 'ocrRevStyle';
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent =
      '.ocrbox{background:var(--card,#fff);border-radius:16px;padding:12px;width:100%;max-width:760px;margin:0 auto}' +
      '.ocrhd{font-size:15px;font-weight:800;margin-bottom:2px}' +
      '.ocrsub{font-size:10.5px;color:var(--mute,#6b7f78);margin-bottom:8px}' +
      '.ocrnote{font-size:10.5px;background:var(--bg,#FDF6E4);border:1px solid var(--line,#efe6d4);border-radius:10px;padding:7px 8px;margin-bottom:8px;line-height:1.7}' +
      '.ocrtbl{width:100%;border-collapse:collapse;table-layout:fixed}' +
      '.ocrtbl th,.ocrtbl td{border:1px solid var(--line,#efe6d4);padding:1px;text-align:center;font-size:10px}' +
      '.ocrtbl th.rw{width:58px;font-size:9px;font-weight:800;background:var(--bg,#FDF6E4);line-height:1.25;padding:3px 2px}' +
      '.ocrtbl th.pen{background:var(--card,#fff);font-size:10px;font-weight:800;color:var(--mute,#4A5F55)}' +
      '.ocrtbl td.c{background:var(--card,#fff);height:56px;vertical-align:top;padding:0}' +
      '.ocrtbl td.c img{display:block;margin:2px auto 1px;max-width:38px;max-height:17px;opacity:.95}' +
      '.ocrtbl td.c input{display:block;width:100%;border:0;border-top:1px solid var(--line,#efe6d4);background:transparent;font:inherit;font-size:11.5px;font-weight:800;text-align:center;color:var(--ink,#214332);direction:ltr;padding:2px 0 3px}' +
      '.ocrtbl td.hi{background:#FBF3D6}' +
      '.ocrtbl td.lo{background:#fde7e5}' +
      '.ocracts{display:flex;gap:8px;margin-top:10px}' +
      '.ocracts button{flex:1;border:0;border-radius:10px;padding:10px;font-size:13px;font-weight:800;font-family:inherit}' +
      '.ocracts .ok{background:#214332;color:#fff}' +
      '.ocracts .sec{background:var(--card,#fff);color:var(--ink,#214332);border:1px solid var(--line,#efe6d4)}' +
      '.ocrmsg{font-size:11px;color:#b3261e;font-weight:800;margin-top:8px;line-height:1.7}';
    document.head.appendChild(st);
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* open(opts)
     opts = { title, sub, rows:[{key,name}], pens:['A'..], cells:[[{text,conf,crop}]],
              prior:[[..]], onApply(gridOfStrings), onCancel() } */
  function open(opts) {
    ensureStyle();
    var old = document.getElementById('ocrOv'); if (old) old.remove();
    var ov = document.createElement('div');
    ov.id = 'ocrOv'; ov.className = 'impov';
    var h = '<div class="ocrbox"><div class="ocrhd">' + esc(opts.title || 'مراجعة أرقام') + '</div>';
    h += '<div class="ocrsub">' + esc(opts.sub || '') + '</div>';
    h += '<div class="ocrnote">الصورة اتقرأت على جهازك. <b>الأصفر</b> = قراءة مش متأكد منها، <b>الأحمر</b> = فاضي أو مش واضح — عدّلها أو سيبها فاضية.</div>';
    h += '<div style="overflow:auto"><table class="ocrtbl"><tr><th class="rw">البيان</th>';
    for (var c = 0; c < opts.pens.length; c++) h += '<th class="pen">' + esc(opts.pens[c]) + '</th>';
    h += '</tr>';
    for (var r = 0; r < opts.rows.length; r++) {
      h += '<tr><th class="rw">' + esc(opts.rows[r].name) + '</th>';
      for (c = 0; c < opts.pens.length; c++) {
        var cell = (opts.cells[r] || [])[c] || { text: '', conf: 0, crop: null };
        var cls = 'c';
        if (!cell.text) cls += ' lo';
        else if (cell.conf < 0.55) cls += ' hi';
        h += '<td class="' + cls + '" data-ocr="' + r + '|' + c + '">' +
             (cell.crop ? '<img src="' + cell.crop + '" alt="">' : '') +
             '<input inputmode="decimal" value="' + esc(cell.text) + '"></td>';
      }
      h += '</tr>';
    }
    h += '</table></div><div class="ocrmsg" id="ocrWarn"></div>';
    h += '<div class="ocracts"><button type="button" class="ok" id="ocrOk">موافق</button>' +
         '<button type="button" class="sec" id="ocrCancel">إلغاء</button></div></div>';
    ov.innerHTML = h;
    document.body.appendChild(ov);

    // تنقل بالكيبورد بين الخانات
    var inputs = Array.prototype.slice.call(ov.querySelectorAll('input'));
    inputs.forEach(function (inp, i) {
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); if (inputs[i + opts.pens.length]) inputs[i + opts.pens.length].focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); if (inputs[i - opts.pens.length]) inputs[i - opts.pens.length].focus(); }
      });
    });

    document.getElementById('ocrCancel').onclick = function () { ov.remove(); if (opts.onCancel) opts.onCancel(); };
    document.getElementById('ocrOk').onclick = function () {
      var grid = [];
      for (var rr = 0; rr < opts.rows.length; rr++) {
        var row = [];
        for (var cc = 0; cc < opts.pens.length; cc++) {
          var td = ov.querySelector('[data-ocr="' + rr + '|' + cc + '"]');
          var v = td ? td.querySelector('input').value : '';
          row.push(String(v || '').replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }).replace(/[٫،]/g, '.').replace(/[^\d.\-]/g, ''));
        }
        grid.push(row);
      }
      ov.remove();
      if (opts.onApply) opts.onApply(grid);
    };
    return ov;
  }

  function close() { var o = document.getElementById('ocrOv'); if (o) o.remove(); }

  global.OcrReview = { open: open, close: close };
})(window);
