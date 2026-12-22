'use strict';

(() => {
  const PREF_KEY = 'coa_minimal_prefs_v2';
  const PAGE_SIZE = 32;

  let DB = null;
  let CH_MAP = new Map();
  let Q_MAP = new Map();

  const state = {
    chapterId: 'all', // 'all' | 'wrong' | 'ch1'..'ch7'
    kind: 'all',
    circledOnly: false,
    query: '',
    renderLimit: PAGE_SIZE,
    filtered: [],
  };

  let prefs = loadPrefs();
  if (!prefs.wrong || typeof prefs.wrong !== 'object') prefs.wrong = {};

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const els = {
    app: $('#app'),
    sidebar: $('#sidebar'),
    drawerBackdrop: $('#drawerBackdrop'),
    collapseSidebarBtn: $('#collapseSidebarBtn'),
    sidebarToggleBtn: $('#sidebarToggleBtn'),
    toggleBtnLabel: $('#toggleBtnLabel'),
    navAllBtn: $('#navAllBtn'),
    navAllCount: $('#navAllCount'),
    navWrongBtn: $('#navWrongBtn'),
    navWrongCount: $('#navWrongCount'),
    chapterList: $('#chapterList'),
    openDedupBtn: $('#openDedupBtn'),
    searchInput: $('#searchInput'),
    clearSearchBtn: $('#clearSearchBtn'),
    themeToggleBtn: $('#themeToggleBtn'),
    themeIconSun: $('#themeIconSun'),
    themeIconMoon: $('#themeIconMoon'),
    kindPills: $('#kindPills'),
    circledOnlyBtn: $('#circledOnlyBtn'),
    chapterTitle: $('#chapterTitle'),
    clearWrongBtn: $('#clearWrongBtn'),
    visibleCount: $('#visibleCount'),
    cardsContainer: $('#cardsContainer'),
    loadMoreWrap: $('#loadMoreWrap'),
    loadMoreBtn: $('#loadMoreBtn'),
    loadMoreMeta: $('#loadMoreMeta'),
    emptyState: $('#emptyState'),
    emptyMsg: $('#emptyMsg'),
    resetBtn: $('#resetBtn'),
    backToTopBtn: $('#backToTopBtn'),
    dedupModal: $('#dedupModal'),
    dedupModalBody: $('#dedupModalBody'),
    closeDedupBtn: $('#closeDedupBtn'),
    lightbox: $('#lightbox'),
    lightboxImg: $('#lightboxImg'),
    lightboxCaption: $('#lightboxCaption'),
    lightboxClose: $('#lightboxClose'),
  };

  function isMobile() {
    return window.innerWidth < 1024;
  }

  function loadPrefs() {
    try {
      return JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    } catch {
      return {};
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    } catch {}
  }

  function applyTheme(theme) {
    const resolved = theme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', resolved);
    els.themeIconSun.hidden = resolved === 'dark';
    els.themeIconMoon.hidden = resolved !== 'dark';
  }

  function applySidebarCollapsed(collapsed) {
    els.app.classList.toggle('sidebar-collapsed', !!collapsed);
    els.sidebarToggleBtn.setAttribute('aria-expanded', String(!collapsed));
    updateToggleLabel();
  }

  function updateToggleLabel() {
    if (isMobile()) {
      if (state.chapterId === 'all') {
        els.toggleBtnLabel.textContent = '全部章节';
      } else if (state.chapterId === 'wrong') {
        els.toggleBtnLabel.textContent = '错题本';
      } else {
        const ch = CH_MAP.get(state.chapterId);
        els.toggleBtnLabel.textContent = ch ? `第 ${ch.num} 章` : '目录';
      }
    } else {
      const collapsed = els.app.classList.contains('sidebar-collapsed');
      els.toggleBtnLabel.textContent = collapsed ? '展开目录' : '收起目录';
    }
  }

  function getWrongCount() {
    if (!DB) return Object.keys(prefs.wrong).filter((k) => prefs.wrong[k]).length;
    return DB.questions.reduce((acc, q) => acc + (prefs.wrong[q.id] ? 1 : 0), 0);
  }

  function updateWrongBadge() {
    const cnt = getWrongCount();
    els.navWrongCount.textContent = cnt;
    els.navWrongCount.classList.toggle('has-wrong', cnt > 0);
  }

  function openMobileDrawer() {
    els.app.classList.add('drawer-open');
    els.drawerBackdrop.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeMobileDrawer() {
    els.app.classList.remove('drawer-open');
    els.drawerBackdrop.hidden = true;
    if (els.dedupModal.hidden && els.lightbox.hidden) {
      document.body.style.overflow = '';
    }
  }

  function escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normSearch(s) {
    return String(s || '').replace(/\s+/g, '').toLowerCase();
  }

  function looksLikeCodeOrTableLine(line) {
    const t = line.trim();
    if (!t) return false;
    if (/[（(]　+[)）]/.test(t) || /[。？?]$/.test(t)) return false;
    if (/^(for\s*\(|if\s*\(|while\s*\(|struct\s+\w+|int\s+\w+|short\s+\w+|unsigned\s+|signed\s+|double\s+\w+|float\s+\w+|printf\s*\(|return\s+|\{|\}|temp\b|sum\s*[+=]|s\[|a\[|C\d\s)/.test(t)) return true;
    if (/\t/.test(line) || (/　{2,}/.test(line) && !/[，。？！：]$/.test(t))) return true;
    if (/^(指令类型|所占比例|CPI[₁₂\s]|虚页号|有效位|地址　|字符　|VP　|图\s*5\.33|表\s*6\.23|ADDI\s|LW\s|SW\s|BEQ\s|SLT\s|0000\s+0000)/.test(t)) return true;
    if (/^[0-9A-F]{6}[\s　]+[0-9A-F]{8}$/i.test(t)) return true;
    if (/^(0|1)[\s　]+[0-9A-F]{4,5}H/i.test(t)) return true;
    if (/^\d+[\s　]+[0-9A-F]{3}H[\s　]+[01]$/.test(t)) return true;
    if (/^[3+D=Y]\d?[\s　]+[01X]/.test(t)) return true;
    return false;
  }

  function formatStemHtml(stemText) {
    const lines = String(stemText || '').split('\n');
    const blocks = [];
    let codeBuf = [];
    const flush = () => {
      if (codeBuf.length) {
        blocks.push(`<pre class="stem-code">${escHtml(codeBuf.join('\n'))}</pre>`);
        codeBuf = [];
      }
    };
    for (const line of lines) {
      if (looksLikeCodeOrTableLine(line)) {
        codeBuf.push(line);
      } else {
        flush();
        const trimmed = line.trim();
        if (!trimmed) continue;
        const isSub = /^[（(]\d+[)）]/.test(trimmed);
        blocks.push(`<p${isSub ? ' class="sub-q"' : ''}>${escHtml(trimmed)}</p>`);
      }
    }
    flush();
    return blocks.join('');
  }

  function renderSidebarChapters() {
    els.navAllCount.textContent = DB.meta.totalCount;
    els.chapterList.innerHTML = DB.chapters.map((ch) => `
      <button class="chapter-link${state.chapterId === ch.id ? ' active' : ''}" data-chapter="${ch.id}">
        <span class="chapter-link-title">${escHtml(ch.short)}</span>
        <span class="chapter-link-count">${ch.count}</span>
      </button>
    `).join('');
  }

  function syncSidebarActive() {
    els.navAllBtn.classList.toggle('active', state.chapterId === 'all');
    els.navWrongBtn.classList.toggle('active', state.chapterId === 'wrong');
    $$('[data-chapter]', els.chapterList).forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.chapter === state.chapterId);
    });
    updateWrongBadge();
    updateToggleLabel();
  }

  function getFiltered() {
    const key = normSearch(state.query);
    return DB.questions.filter((q) => {
      if (state.chapterId === 'wrong') {
        if (!prefs.wrong[q.id]) return false;
      } else if (state.chapterId !== 'all' && q.chapterId !== state.chapterId) {
        return false;
      }
      if (state.kind !== 'all' && q.kind !== state.kind) return false;
      if (state.circledOnly && !q.circled) return false;
      if (key && !q._search.includes(key)) return false;
      return true;
    });
  }

  function renderCard(q) {
    const isWrong = !!prefs.wrong[q.id];
    const ch = CH_MAP.get(q.chapterId);
    const tags = [
      `<span class="q-id">${escHtml(q.id)}</span>`,
      `<span class="badge badge-kind">${escHtml(q.kind)}</span>`,
    ];
    if (state.chapterId === 'wrong' && ch) {
      tags.push(`<span class="badge badge-ch">第 ${ch.num} 章</span>`);
    }
    if (q.circled) tags.push(`<span class="badge badge-circled">老师圈画</span>`);
    if (q.mergedDuplicates && q.mergedDuplicates.length) {
      tags.push(`<span class="badge badge-merged">已去重 +${q.mergedDuplicates.length}</span>`);
    }

    const tablesHtml = (q.tables || []).map((tb) => `
      <div class="q-table-wrap">
        ${tb.caption ? `<div class="q-table-caption">${escHtml(tb.caption)}</div>` : ''}
        <table class="q-table">
          <thead><tr>${tb.headers.map((h) => `<th>${escHtml(h)}</th>`).join('')}</tr></thead>
          <tbody>${tb.rows.map((r) => `<tr>${r.map((c) => `<td>${escHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </div>
    `).join('');

    const mediaHtml = (q.media && q.media.length) ? `
      <div class="q-media-grid">
        ${q.media.map((m) => `
          <figure class="q-figure" data-zoom-src="${escHtml(m.src)}" data-zoom-cap="${escHtml(m.caption)}">
            <img src="${escHtml(m.src)}" alt="${escHtml(m.caption)}" loading="lazy">
            <figcaption>
              <span>${escHtml(m.caption)}</span>
              <span class="zoom-hint">点击放大</span>
            </figcaption>
          </figure>
        `).join('')}
      </div>
    ` : '';

    const optionsHtml = q.options ? `
      <ul class="q-options">
        ${Object.entries(q.options).map(([k, v]) => `
          <li class="q-opt"><span class="q-opt-key">${escHtml(k)}.</span><span>${escHtml(v)}</span></li>
        `).join('')}
      </ul>
    ` : '';

    const noteHtml = q.note ? `<div class="q-note">校注：${escHtml(q.note)}</div>` : '';

    const origCount = (q.originalVersions?.length || 0) + (q.mergedDuplicates?.length || 0);
    let origDetailsHtml = '';
    if (origCount > 0) {
      const items = [];
      for (const dup of (q.mergedDuplicates || [])) {
        items.push(`
          <div class="orig-item merged">
            <div class="orig-item-title">已合并原题：${escHtml(dup.id)}（${escHtml(dup.label)}）</div>
            <div class="orig-item-reason">${escHtml(dup.mergeReason)}</div>
            <div class="orig-item-text">${escHtml(dup.stem)}</div>
            ${dup.options ? `<div class="orig-item-text" style="margin-top:4px">${Object.entries(dup.options).map(([k, v]) => `${k}. ${escHtml(v)}`).join('\n')}</div>` : ''}
          </div>
        `);
      }
      for (const ov of (q.originalVersions || [])) {
        items.push(`
          <div class="orig-item">
            <div class="orig-item-title">${escHtml(ov.label)}</div>
            ${ov.stem ? `<div class="orig-item-text">${escHtml(ov.stem)}</div>` : ''}
            ${ov.options ? `<div class="orig-item-text" style="margin-top:4px">${Object.entries(ov.options).map(([k, v]) => `${k}. ${escHtml(v)}`).join('\n')}</div>` : ''}
          </div>
        `);
      }
      origDetailsHtml = `
        <details class="orig-details">
          <summary>查看其他版本原题 (${origCount})</summary>
          <div class="orig-list">${items.join('')}</div>
        </details>
      `;
    }

    return `
      <article class="q-card${isWrong ? ' is-wrong' : ''}" data-card-id="${escHtml(q.id)}">
        <div class="q-head">
          <div class="q-tags">${tags.join('')}</div>
          <button class="wrong-btn${isWrong ? ' active' : ''}" data-toggle-wrong="${escHtml(q.id)}" aria-pressed="${isWrong}" title="${isWrong ? '移出错题本' : '加入错题本'}">
            ${isWrong ? '✕ 已标错题' : '+ 标记错题'}
          </button>
        </div>
        <div class="q-source">${escHtml((q.sourceLabels || []).join(' / '))}</div>
        <div class="q-stem">${formatStemHtml(q.stem)}</div>
        ${tablesHtml}
        ${mediaHtml}
        ${optionsHtml}
        ${noteHtml}
        ${origDetailsHtml}
      </article>
    `;
  }

  function render() {
    state.filtered = getFiltered();
    const total = state.filtered.length;
    const isWrongView = state.chapterId === 'wrong';

    if (state.chapterId === 'all') {
      els.chapterTitle.textContent = '全部题目';
    } else if (isWrongView) {
      els.chapterTitle.textContent = '错题本';
    } else {
      const ch = CH_MAP.get(state.chapterId);
      els.chapterTitle.textContent = ch ? ch.short : '全部题目';
    }
    els.visibleCount.textContent = `${total} 题`;
    els.clearWrongBtn.hidden = !(isWrongView && getWrongCount() > 0);

    if (total === 0) {
      els.cardsContainer.innerHTML = '';
      els.loadMoreWrap.hidden = true;
      els.emptyState.hidden = false;
      if (isWrongView && getWrongCount() === 0) {
        els.emptyMsg.textContent = '错题本目前为空，点击任意题目右上角的「+ 标记错题」即可收录。';
        els.resetBtn.textContent = '去浏览全部题目';
      } else {
        els.emptyMsg.textContent = '当前条件下没有匹配的题目';
        els.resetBtn.textContent = '重置筛选';
      }
      return;
    }

    els.emptyState.hidden = true;
    const slice = state.filtered.slice(0, state.renderLimit);
    els.cardsContainer.innerHTML = slice.map(renderCard).join('');

    if (total > slice.length) {
      els.loadMoreWrap.hidden = false;
      els.loadMoreMeta.textContent = `已显示 ${slice.length} / ${total} 题`;
    } else {
      els.loadMoreWrap.hidden = true;
    }
  }

  function jumpToQuestion(qid) {
    const q = Q_MAP.get(qid);
    if (!q) return;
    closeDedupModal();
    closeMobileDrawer();

    state.chapterId = q.chapterId;
    state.kind = 'all';
    state.circledOnly = false;
    state.query = '';
    els.searchInput.value = '';
    els.clearSearchBtn.hidden = true;
    els.circledOnlyBtn.classList.remove('active');
    $$('[data-kind]', els.kindPills).forEach((b) => b.classList.toggle('active', b.dataset.kind === 'all'));
    syncSidebarActive();

    const list = getFiltered();
    const idx = list.findIndex((item) => item.id === qid);
    if (idx >= state.renderLimit) state.renderLimit = idx + 12;
    render();

    requestAnimationFrame(() => {
      const el = $(`[data-card-id="${CSS.escape(qid)}"]`, els.cardsContainer);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('flash-highlight');
        setTimeout(() => el.classList.remove('flash-highlight'), 1600);
      }
    });
  }

  function openDedupModal() {
    closeMobileDrawer();
    els.dedupModalBody.innerHTML = `
      <p style="margin-top:0;color:var(--ink-secondary)">共从原始 324 条题目中合并 8 组完全同题，得到 316 道独立原题。被合并的原题文本均完整保留在主卡的「查看其他版本原题」中。</p>
      ${DB.dedupLog.map((d) => `
        <div class="dedup-item">
          <div class="dedup-item-top">
            <span class="dedup-ids"><span class="dedup-old">${escHtml(d.removedId)}</span> → ${escHtml(d.mergedInto)}</span>
            <button class="dedup-jump" data-jump="${escHtml(d.mergedInto)}">定位原题</button>
          </div>
          <div style="color:var(--ink-secondary);font-size:12.5px">${escHtml(d.reason)}</div>
        </div>
      `).join('')}
    `;
    els.dedupModal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeDedupModal() {
    els.dedupModal.hidden = true;
    document.body.style.overflow = '';
  }

  function openLightbox(src, cap) {
    els.lightboxImg.src = src;
    els.lightboxCaption.textContent = cap || '';
    els.lightbox.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    els.lightbox.hidden = true;
    els.lightboxImg.src = '';
    document.body.style.overflow = '';
  }

  function bindEvents() {
    // Unified Sidebar Toggle: desktop collapses/expands, mobile opens/closes drawer
    els.sidebarToggleBtn.addEventListener('click', () => {
      if (isMobile()) {
        if (els.app.classList.contains('drawer-open')) closeMobileDrawer();
        else openMobileDrawer();
      } else {
        const next = !els.app.classList.contains('sidebar-collapsed');
        prefs.sidebarCollapsed = next;
        savePrefs();
        applySidebarCollapsed(next);
      }
    });

    // Sidebar header collapse/close button
    els.collapseSidebarBtn.addEventListener('click', () => {
      if (isMobile()) {
        closeMobileDrawer();
      } else {
        prefs.sidebarCollapsed = true;
        savePrefs();
        applySidebarCollapsed(true);
      }
    });

    els.drawerBackdrop.addEventListener('click', closeMobileDrawer);
    window.addEventListener('resize', updateToggleLabel);

    // Chapter navigation
    const selectChapter = (chId) => {
      state.chapterId = chId;
      state.renderLimit = PAGE_SIZE;
      syncSidebarActive();
      render();
      if (isMobile()) closeMobileDrawer();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    els.navAllBtn.addEventListener('click', () => selectChapter('all'));
    els.navWrongBtn.addEventListener('click', () => selectChapter('wrong'));
    els.chapterList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-chapter]');
      if (btn) selectChapter(btn.dataset.chapter);
    });

    // Clear all wrong marks
    els.clearWrongBtn.addEventListener('click', () => {
      if (window.confirm('确定清空错题本中的全部标记吗？')) {
        prefs.wrong = {};
        savePrefs();
        updateWrongBadge();
        render();
      }
    });

    // Kind pills & circled toggle
    els.kindPills.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-kind]');
      if (btn) {
        state.kind = btn.dataset.kind;
        state.renderLimit = PAGE_SIZE;
        $$('[data-kind]', els.kindPills).forEach((b) => b.classList.toggle('active', b.dataset.kind === state.kind));
        render();
        return;
      }
      if (e.target.closest('#circledOnlyBtn')) {
        state.circledOnly = !state.circledOnly;
        state.renderLimit = PAGE_SIZE;
        els.circledOnlyBtn.classList.toggle('active', state.circledOnly);
        render();
      }
    });

    // Search
    let timer = null;
    els.searchInput.addEventListener('input', () => {
      const val = els.searchInput.value;
      els.clearSearchBtn.hidden = !val;
      clearTimeout(timer);
      timer = setTimeout(() => {
        state.query = val;
        state.renderLimit = PAGE_SIZE;
        render();
      }, 100);
    });

    els.clearSearchBtn.addEventListener('click', () => {
      els.searchInput.value = '';
      els.clearSearchBtn.hidden = true;
      state.query = '';
      render();
      els.searchInput.focus();
    });

    // Reset & Load More
    els.resetBtn.addEventListener('click', () => {
      state.chapterId = 'all';
      state.kind = 'all';
      state.circledOnly = false;
      state.query = '';
      state.renderLimit = PAGE_SIZE;
      els.searchInput.value = '';
      els.clearSearchBtn.hidden = true;
      els.circledOnlyBtn.classList.remove('active');
      $$('[data-kind]', els.kindPills).forEach((b) => b.classList.toggle('active', b.dataset.kind === 'all'));
      syncSidebarActive();
      render();
    });

    els.loadMoreBtn.addEventListener('click', () => {
      state.renderLimit += PAGE_SIZE;
      render();
    });

    // Theme
    els.themeToggleBtn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'light';
      const next = cur === 'dark' ? 'light' : 'dark';
      prefs.theme = next;
      savePrefs();
      applyTheme(next);
    });

    // Card interactions: toggle wrong mark & zoom figures
    els.cardsContainer.addEventListener('click', (e) => {
      const wrongBtn = e.target.closest('[data-toggle-wrong]');
      if (wrongBtn) {
        const qid = wrongBtn.dataset.toggleWrong;
        if (prefs.wrong[qid]) delete prefs.wrong[qid];
        else prefs.wrong[qid] = true;
        savePrefs();
        updateWrongBadge();

        if (state.chapterId === 'wrong') {
          render();
        } else {
          const isNowWrong = !!prefs.wrong[qid];
          wrongBtn.classList.toggle('active', isNowWrong);
          wrongBtn.setAttribute('aria-pressed', String(isNowWrong));
          wrongBtn.title = isNowWrong ? '移出错题本' : '加入错题本';
          wrongBtn.textContent = isNowWrong ? '✕ 已标错题' : '+ 标记错题';
          const card = wrongBtn.closest('.q-card');
          if (card) card.classList.toggle('is-wrong', isNowWrong);
        }
        return;
      }

      const fig = e.target.closest('[data-zoom-src]');
      if (fig) openLightbox(fig.dataset.zoomSrc, fig.dataset.zoomCap);
    });

    // Dedup modal
    els.openDedupBtn.addEventListener('click', openDedupModal);
    els.closeDedupBtn.addEventListener('click', closeDedupModal);
    els.dedupModal.addEventListener('click', (e) => {
      if (e.target === els.dedupModal) closeDedupModal();
      const j = e.target.closest('[data-jump]');
      if (j) jumpToQuestion(j.dataset.jump);
    });

    // Lightbox
    els.lightboxClose.addEventListener('click', closeLightbox);
    els.lightbox.addEventListener('click', (e) => {
      if (e.target === els.lightbox) closeLightbox();
    });

    // Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!els.lightbox.hidden) closeLightbox();
        else if (!els.dedupModal.hidden) closeDedupModal();
        else if (els.app.classList.contains('drawer-open')) closeMobileDrawer();
      }
    });

    // Back to top button
    window.addEventListener('scroll', () => {
      els.backToTopBtn.hidden = window.scrollY < 420;
    }, { passive: true });
    els.backToTopBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }

  async function init() {
    applyTheme(prefs.theme);
    applySidebarCollapsed(!!prefs.sidebarCollapsed);
    bindEvents();

    try {
      if (window.COA_DATA) {
        DB = window.COA_DATA;
      } else {
        const res = await fetch('data/questions.json?v=2', { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        DB = await res.json();
      }

      for (const ch of DB.chapters) CH_MAP.set(ch.id, ch);
      for (const q of DB.questions) {
        Q_MAP.set(q.id, q);
        q._search = normSearch([
          q.id,
          q.kind,
          q.stem,
          q.note || '',
          ...(q.aliases || []),
          ...(q.options ? Object.values(q.options) : []),
          ...(q.mergedDuplicates || []).map((d) => `${d.id} ${d.stem}`),
        ].join(' '));
      }

      renderSidebarChapters();
      syncSidebarActive();
      render();
    } catch (err) {
      els.cardsContainer.innerHTML = `<div class="state-box">题库加载失败（${escHtml(err.message)}）</div>`;
    }
  }

  init();
})();
