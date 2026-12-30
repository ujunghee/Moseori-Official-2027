(function () {
  var root = document.querySelector('.p26');
  if (!root) return;

  /* 공백으로 맞춘 사이즈 표를 실제 표로 변환 */
  function clean(text) {
    return text.replace(/\u00a0/g, ' ').trim();
  }

  function splitHeader(text) {
    var rest = clean(text).replace(/^SIZE/i, '').trim();
    if (!rest) return null;
    var cells = rest.split(/\s{2,}/);
    if (cells.length === 1 && !/^one\s*size$/i.test(rest)) cells = rest.split(/\s+/);
    return cells.map(function (c) { return c.trim(); });
  }

  function splitRow(text, count) {
    var value = clean(text);
    var match = value.match(/^(.*?[^\d\s.])\s*((?:\d+(?:\.\d+)?(?:\s*[-~]\s*\d+(?:\.\d+)?)?\s*)+)$/);
    if (!match) return null;
    var nums = match[2].replace(/\s*([-~])\s*/g, '$1').trim().split(/\s+/);
    if (nums.length !== count) return null;
    return [match[1].trim()].concat(nums);
  }

  function buildSizeTable(body) {
    var nodes = Array.prototype.slice.call(body.children);
    var headerIndex = nodes.findIndex(function (n) {
      return n.tagName === 'P' && /^SIZE\s/i.test(clean(n.textContent));
    });
    if (headerIndex < 0) return;
    var header = splitHeader(nodes[headerIndex].textContent);
    if (!header) return;

    var rows = [];
    var used = [nodes[headerIndex]];
    for (var i = headerIndex + 1; i < nodes.length; i++) {
      var node = nodes[i];
      var items = node.tagName === 'UL' ? Array.prototype.slice.call(node.children) : [node];
      var parsed = items.map(function (item) { return splitRow(item.textContent, header.length); });
      if (!parsed.length || parsed.some(function (r) { return !r; })) break;
      rows = rows.concat(parsed);
      used.push(node);
    }
    if (!rows.length) return;

    var table = document.createElement('table');
    table.className = 'p26-size-table';
    var headRow = table.createTHead().insertRow();
    [''].concat(header).forEach(function (label) {
      var th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      headRow.appendChild(th);
    });
    var tbody = table.createTBody();
    rows.forEach(function (cells) {
      var tr = tbody.insertRow();
      cells.forEach(function (cell, idx) {
        var el = document.createElement(idx === 0 ? 'th' : 'td');
        if (idx === 0) el.scope = 'row';
        el.textContent = cell;
        tr.appendChild(el);
      });
    });
    body.insertBefore(table, used[0]);
    used.forEach(function (n) { n.remove(); });
  }

  root.querySelectorAll('.p26-description__body--size').forEach(buildSizeTable);

  /* 화면보다 긴 상품정보는 스크롤 방향에 따라 끝까지 보이도록 sticky 위치 보정 */
  function fitSticky(el) {
    if (!el) return;
    var preferred = 80;
    var gap = 24;
    var top = preferred;
    var lastY = window.scrollY;

    var apply = function (next) {
      var lowest = window.innerHeight - el.offsetHeight - gap;
      top = lowest >= preferred ? preferred : Math.max(lowest, Math.min(preferred, next));
      el.style.setProperty('--sticky-top', top + 'px');
    };

    apply(top);
    window.addEventListener('scroll', function () {
      var y = window.scrollY;
      apply(top - (y - lastY));
      lastY = y;
    }, { passive: true });
    window.addEventListener('resize', function () { apply(top); });
    if ('ResizeObserver' in window) new ResizeObserver(function () { apply(top); }).observe(el);
  }

  fitSticky(root.querySelector('.p26__info--sticky'));
  fitSticky(root.querySelector('.p26-thumbs'));
})();
