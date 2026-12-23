'use strict';

(() => {
  const PREF_KEY = 'coa_minimal_prefs_v2';
  const PAGE_SIZE = 32;
  const CHOICES_TITLE = '选择/判断练习';
  const CHOICE_PRACTICE_KINDS = new Set(['单选', '判断']);
  const ANSWERABLE_KINDS = new Set(['填空', '简答', '综合', '名词', '实践']);

  let DB = null;
  let CH_MAP = new Map();
  let Q_MAP = new Map();

  const state = {
    chapterId: 'all', // 'all' | 'choices' | 'wrong' | 'ch1'..'ch7'
    kind: 'all',
    circledOnly: false,
    query: '',
    renderLimit: PAGE_SIZE,
    filtered: [],
    editingAnswers: new Set(),
    hiddenAnswers: new Set(),
  };

  let prefs = loadPrefs();
  if (!prefs.wrong || typeof prefs.wrong !== 'object') prefs.wrong = {};
  if (!prefs.answers || typeof prefs.answers !== 'object') prefs.answers = {};
  if (!prefs.choices || typeof prefs.choices !== 'object') prefs.choices = {};
  if (!prefs.submittedChoices || typeof prefs.submittedChoices !== 'object') prefs.submittedChoices = {};
  if (prefs.bookmark && typeof prefs.bookmark !== 'object') prefs.bookmark = null;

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
    navChoicesBtn: $('#navChoicesBtn'),
    navChoicesCount: $('#navChoicesCount'),
    navWrongBtn: $('#navWrongBtn'),
    navWrongCount: $('#navWrongCount'),
    navBookmarkBtn: $('#navBookmarkBtn'),
    navBookmarkId: $('#navBookmarkId'),
    chapterList: $('#chapterList'),
    openDedupBtn: $('#openDedupBtn'),
    topbar: $('.topbar'),
    progressPill: $('#progressPill'),
    readProgressFill: $('#readProgressFill'),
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
    bookmarkBanner: $('#bookmarkBanner'),
    bookmarkBannerJump: $('#bookmarkBannerJump'),
    bookmarkBannerText: $('#bookmarkBannerText'),
    bookmarkBannerClear: $('#bookmarkBannerClear'),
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
      } else if (state.chapterId === 'choices') {
        els.toggleBtnLabel.textContent = CHOICES_TITLE;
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

  function updateBookmarkUI() {
    const bm = prefs.bookmark;
    const q = bm && bm.id ? Q_MAP.get(bm.id) : null;
    if (!q) {
      els.navBookmarkBtn.hidden = true;
      els.bookmarkBanner.hidden = true;
      return;
    }
    const ch = CH_MAP.get(q.chapterId);
    let scopeLabel = ch ? `第 ${ch.num} 章` : '全部题目';
    if (bm.chapterId === 'wrong') scopeLabel = '错题本';
    if (bm.chapterId === 'choices') scopeLabel = CHOICES_TITLE;
    const showKindSuffix = bm.kind && bm.kind !== 'all' && (bm.chapterId !== 'choices' || CHOICE_PRACTICE_KINDS.has(bm.kind));
    const kindSuffix = showKindSuffix ? ` · ${bm.kind}` : '';
    els.navBookmarkId.textContent = q.id;
    els.navBookmarkBtn.hidden = false;
    els.bookmarkBannerText.textContent = `上次书签：${scopeLabel}${kindSuffix} · ${q.id}`;
    els.bookmarkBanner.hidden = false;
  }

  function updateReadingProgress() {
    const total = state.filtered.length;
    if (total === 0) {
      els.progressPill.textContent = '0 / 0';
      els.readProgressFill.style.width = '0%';
      return;
    }
    const cards = $$('.q-card', els.cardsContainer);
    if (!cards.length) {
      els.progressPill.textContent = `0 / ${total}`;
      els.readProgressFill.style.width = '0%';
      return;
    }

    const topbarBottom = els.topbar ? els.topbar.getBoundingClientRect().bottom : 96;
    const anchorY = topbarBottom + 96;

    // If scrolled right to bottom and all items in current view are loaded, snap cleanly to total/total
    const nearPageEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 24;
    let current = 1;
    if (nearPageEnd && cards.length >= total) {
      current = total;
    } else {
      for (let i = 0; i < cards.length; i++) {
        if (cards[i].getBoundingClientRect().top <= anchorY) {
          current = i + 1;
        } else {
          break;
        }
      }
    }

    const pct = Math.min(100, Math.max(0, (current / total) * 100));
    els.progressPill.textContent = `${current} / ${total}`;
    els.readProgressFill.style.width = `${pct.toFixed(1)}%`;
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
    els.navChoicesCount.textContent = DB.questions.filter((q) => CHOICE_PRACTICE_KINDS.has(q.kind)).length;
    els.chapterList.innerHTML = DB.chapters.map((ch) => `
      <button class="chapter-link${state.chapterId === ch.id ? ' active' : ''}" data-chapter="${ch.id}">
        <span class="chapter-link-title">${escHtml(ch.short)}</span>
        <span class="chapter-link-count">${ch.count}</span>
      </button>
    `).join('');
  }

  function syncSidebarActive() {
    const isChoicesView = state.chapterId === 'choices';
    els.navAllBtn.classList.toggle('active', state.chapterId === 'all');
    els.navChoicesBtn.classList.toggle('active', isChoicesView);
    els.navWrongBtn.classList.toggle('active', state.chapterId === 'wrong');
    $$('[data-kind]', els.kindPills).forEach((btn) => {
      const k = btn.dataset.kind;
      btn.hidden = isChoicesView && k !== 'all' && !CHOICE_PRACTICE_KINDS.has(k);
      btn.classList.toggle('active', k === state.kind);
    });
    els.circledOnlyBtn.hidden = isChoicesView;
    els.circledOnlyBtn.classList.toggle('active', state.circledOnly);
    $$('[data-chapter]', els.chapterList).forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.chapter === state.chapterId);
    });
    updateWrongBadge();
    updateToggleLabel();
  }

  function getFiltered() {
    const key = normSearch(state.query);
    const isChoicesView = state.chapterId === 'choices';
    return DB.questions.filter((q) => {
      if (state.chapterId === 'wrong') {
        if (!prefs.wrong[q.id]) return false;
      } else if (isChoicesView) {
        if (!CHOICE_PRACTICE_KINDS.has(q.kind)) return false;
      } else if (CH_MAP.has(state.chapterId) && q.chapterId !== state.chapterId) {
        return false;
      }
      const activeKind = isChoicesView && state.kind !== 'all' && !CHOICE_PRACTICE_KINDS.has(state.kind)
        ? 'all'
        : state.kind;
      if (activeKind !== 'all' && q.kind !== activeKind) return false;
      if (!isChoicesView && state.circledOnly && !q.circled) return false;
      if (key) {
        const saved = prefs.answers[q.id] ? normSearch(prefs.answers[q.id]) : '';
        if (!q._search.includes(key) && !saved.includes(key)) return false;
      }
      return true;
    });
  }

  function renderAnswerSection(q) {
    if (!ANSWERABLE_KINDS.has(q.kind)) return '';
    const saved = (prefs.answers[q.id] || '').trim();
    const isEditing = state.editingAnswers.has(q.id);
    const isHidden = state.hiddenAnswers.has(q.id);

    if (isEditing) {
      const rows = q.kind === '填空' ? 2 : 4;
      const rawVal = prefs.answers[q.id] || '';
      return `
        <div class="ans-section" data-ans-box="${escHtml(q.id)}">
          <div class="ans-editor">
            <textarea class="ans-textarea" data-ans-input="${escHtml(q.id)}" rows="${rows}" placeholder="${q.kind === '填空' ? '输入填空答案…' : '输入你的解答过程或答案要点…'}">${escHtml(rawVal)}</textarea>
            <div class="ans-editor-bar">
              <span class="ans-status" data-ans-status="${escHtml(q.id)}">输入自动保存 · Ctrl+Enter 完成</span>
              <div class="ans-editor-btns">
                ${rawVal ? `<button class="ans-btn danger" data-ans-delete="${escHtml(q.id)}">清空</button>` : ''}
                <button class="ans-btn primary" data-ans-save="${escHtml(q.id)}">保存</button>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    if (saved) {
      return `
        <div class="ans-section" data-ans-box="${escHtml(q.id)}">
          <div class="ans-saved-box">
            <div class="ans-saved-head">
              <span class="ans-saved-label">我的答案</span>
              <div class="ans-saved-acts">
                <button class="ans-mini-btn" data-ans-mask="${escHtml(q.id)}">${isHidden ? '显示' : '遮住'}</button>
                <button class="ans-mini-btn" data-ans-edit="${escHtml(q.id)}">编辑</button>
                <button class="ans-mini-btn danger" data-ans-delete="${escHtml(q.id)}">删除</button>
              </div>
            </div>
            ${isHidden
              ? `<button class="ans-masked" data-ans-mask="${escHtml(q.id)}">已遮住答案 · 点击显示</button>`
              : `<div class="ans-saved-body">${escHtml(prefs.answers[q.id])}</div>`}
          </div>
        </div>
      `;
    }

    return `
      <div class="ans-section" data-ans-box="${escHtml(q.id)}">
        <button class="ans-add-btn" data-ans-edit="${escHtml(q.id)}">✎ 存答案</button>
      </div>
    `;
  }

  function rerenderCard(qid, focusTextarea = false) {
    const q = Q_MAP.get(qid);
    if (!q) return;
    const node = $(`[data-card-id="${CSS.escape(qid)}"]`, els.cardsContainer);
    if (!node) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = renderCard(q).trim();
    const fresh = tmp.firstElementChild;
    if ($('.orig-details[open]', node)) $('.orig-details', fresh).open = true;
    node.replaceWith(fresh);
    if (focusTextarea) {
      const ta = $(`[data-ans-input="${CSS.escape(qid)}"]`, fresh);
      if (ta) {
        ta.focus();
        ta.selectionStart = ta.selectionEnd = ta.value.length;
      }
    }
    return fresh;
  }

  function renderChoiceSection(q) {
    if (!q.options) return '';
    const isJudge = q.kind === '判断';
    const submittedChoice = prefs.submittedChoices[q.id];
    const selectedChoice = submittedChoice || prefs.choices[q.id];
    const isCorrect = submittedChoice === q.correctChoice;
    const resultHtml = submittedChoice ? `
      <p class="q-choice-result ${isCorrect ? 'is-correct' : 'is-incorrect'}" data-choice-result tabindex="-1">
        <strong>${isCorrect ? '回答正确' : '回答错误'}</strong>
        <span>正确答案 ${escHtml(q.correctChoice)}. ${escHtml(q.options[q.correctChoice])}</span>
      </p>
    ` : '';

    return `
      <div class="q-choice-section">
        <fieldset class="q-options${isJudge ? ' is-judge' : ''}" aria-label="${escHtml(q.id)} 的选项"${submittedChoice ? ' disabled' : ''}>
          ${Object.entries(q.options).map(([key, value]) => {
            let resultClass = '';
            if (submittedChoice && key === q.correctChoice) resultClass = ' is-correct';
            else if (key === submittedChoice) resultClass = ' is-incorrect';
            return `
              <label class="q-opt${resultClass}">
                <input type="radio" name="choice-${escHtml(q.id)}" value="${escHtml(key)}"${selectedChoice === key ? ' checked' : ''}>
                <span class="q-opt-key">${escHtml(key)}.</span><span>${escHtml(value)}</span>
              </label>
            `;
          }).join('')}
        </fieldset>
        ${resultHtml}
        <div class="q-choice-actions">
          ${submittedChoice ? '' : `<button type="button" class="ans-btn primary q-choice-submit" data-submit-choice${selectedChoice ? '' : ' disabled'}>提交答案</button>`}
          <button type="button" class="ans-btn" data-reset-choice${selectedChoice ? '' : ' hidden'}>${submittedChoice ? '重做' : '清空选择'}</button>
        </div>
      </div>
    `;
  }

  function renderCard(q) {
    const isWrong = !!prefs.wrong[q.id];
    const isBookmarked = Boolean(prefs.bookmark && prefs.bookmark.id === q.id);
    const hasSavedAns = ANSWERABLE_KINDS.has(q.kind) && Boolean((prefs.answers[q.id] || '').trim());
    const ch = CH_MAP.get(q.chapterId);
    const tags = [
      `<span class="q-id">${escHtml(q.id)}</span>`,
      `<span class="badge badge-kind">${escHtml(q.kind)}</span>`,
    ];
    if ((state.chapterId === 'wrong' || state.chapterId === 'choices') && ch) {
      tags.push(`<span class="badge badge-ch">第 ${ch.num} 章</span>`);
    }
    if (q.circled) tags.push(`<span class="badge badge-circled">老师圈画</span>`);
    if (q.mergedDuplicates && q.mergedDuplicates.length) {
      tags.push(`<span class="badge badge-merged">已去重 +${q.mergedDuplicates.length}</span>`);
    }
    if (hasSavedAns) {
      tags.push(`<span class="badge badge-saved">已存答案</span>`);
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

    const answerHtml = renderAnswerSection(q);
    const bmIcon = isBookmarked
      ? `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M6 3a2 2 0 00-2 2v16l8-4 8 4V5a2 2 0 00-2-2H6z"/></svg>`
      : `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 011 1v17l-7-3.5L5 21V4a1 1 0 011-1z"/></svg>`;

    return `
      <article class="q-card${isWrong ? ' is-wrong' : ''}${isBookmarked ? ' is-bookmarked' : ''}" data-card-id="${escHtml(q.id)}">
        <div class="q-head">
          <div class="q-tags">${tags.join('')}</div>
          <div class="q-head-actions">
            <button class="bookmark-btn${isBookmarked ? ' active' : ''}" data-toggle-bookmark="${escHtml(q.id)}" aria-pressed="${isBookmarked}" aria-label="${isBookmarked ? '取消书签' : '设为书签'}" title="${isBookmarked ? '取消书签' : '设为书签（下次打开快速定位）'}">
              ${bmIcon}
            </button>
            <button class="wrong-btn${isWrong ? ' active' : ''}" data-toggle-wrong="${escHtml(q.id)}" aria-pressed="${isWrong}" title="${isWrong ? '移出错题本' : '加入错题本'}">
              ${isWrong ? '✕ 已标错题' : '+ 标记错题'}
            </button>
          </div>
        </div>
        <div class="q-source">${escHtml((q.sourceLabels || []).join(' / '))}</div>
        <div class="q-stem">${formatStemHtml(q.stem)}</div>
        ${tablesHtml}
        ${mediaHtml}
        ${renderChoiceSection(q)}
        ${answerHtml}
        ${noteHtml}
        ${origDetailsHtml}
      </article>
    `;
  }

  function render() {
    if (!DB) return;
    state.filtered = getFiltered();
    const total = state.filtered.length;
    const isWrongView = state.chapterId === 'wrong';

    if (state.chapterId === 'all') {
      els.chapterTitle.textContent = '全部题目';
    } else if (state.chapterId === 'choices') {
      els.chapterTitle.textContent = CHOICES_TITLE;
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
      updateReadingProgress();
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
    requestAnimationFrame(updateReadingProgress);
  }

  function appendMoreCards() {
    const prev = Math.min(state.renderLimit, state.filtered.length);
    if (prev >= state.filtered.length) return;
    state.renderLimit = Math.min(state.filtered.length, prev + PAGE_SIZE);
    const nextSlice = state.filtered.slice(prev, state.renderLimit);
    if (nextSlice.length) {
      els.cardsContainer.insertAdjacentHTML('beforeend', nextSlice.map(renderCard).join(''));
    }
    if (state.filtered.length > state.renderLimit) {
      els.loadMoreWrap.hidden = false;
      els.loadMoreMeta.textContent = `已显示 ${state.renderLimit} / ${state.filtered.length} 题`;
    } else {
      els.loadMoreWrap.hidden = true;
    }
    requestAnimationFrame(updateReadingProgress);
  }

  function jumpToBookmark() {
    const bm = prefs.bookmark;
    if (!bm || !bm.id) return;
    const q = Q_MAP.get(bm.id);
    if (!q) return;
    closeDedupModal();
    closeMobileDrawer();

    // Restore saved view context; fallback safely if bookmarked item isn't in that filter anymore
    state.chapterId = bm.chapterId || q.chapterId;
    state.kind = bm.kind || 'all';
    state.circledOnly = !!bm.circledOnly;
    state.query = '';
    els.searchInput.value = '';
    els.clearSearchBtn.hidden = true;

    let list = getFiltered();
    let idx = list.findIndex((item) => item.id === q.id);
    if (idx === -1) {
      state.chapterId = q.chapterId;
      state.kind = 'all';
      state.circledOnly = false;
      list = getFiltered();
      idx = list.findIndex((item) => item.id === q.id);
    }

    els.circledOnlyBtn.classList.toggle('active', state.circledOnly);
    $$('[data-kind]', els.kindPills).forEach((b) => b.classList.toggle('active', b.dataset.kind === state.kind));
    syncSidebarActive();

    if (idx >= state.renderLimit) state.renderLimit = idx + 12;
    render();

    requestAnimationFrame(() => {
      const el = $(`[data-card-id="${CSS.escape(q.id)}"]`, els.cardsContainer);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('flash-highlight');
        setTimeout(() => {
          el.classList.remove('flash-highlight');
          updateReadingProgress();
        }, 1600);
      }
      setTimeout(updateReadingProgress, 450);
    });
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
      if (chId === 'choices') {
        state.circledOnly = false;
        if (state.kind !== 'all' && !CHOICE_PRACTICE_KINDS.has(state.kind)) {
          state.kind = 'all';
        }
      } else if (chId === 'wrong') {
        state.kind = 'all';
        state.circledOnly = false;
      }
      state.renderLimit = PAGE_SIZE;
      syncSidebarActive();
      render();
      if (isMobile()) closeMobileDrawer();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    els.navAllBtn.addEventListener('click', () => selectChapter('all'));
    els.navChoicesBtn.addEventListener('click', () => selectChapter('choices'));
    els.navWrongBtn.addEventListener('click', () => selectChapter('wrong'));
    els.navBookmarkBtn.addEventListener('click', jumpToBookmark);
    els.bookmarkBannerJump.addEventListener('click', jumpToBookmark);
    els.bookmarkBannerClear.addEventListener('click', () => {
      const prevId = prefs.bookmark?.id;
      prefs.bookmark = null;
      savePrefs();
      updateBookmarkUI();
      if (prevId) rerenderCard(prevId);
    });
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
      if (state.chapterId !== 'choices') state.chapterId = 'all';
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

    els.loadMoreBtn.addEventListener('click', appendMoreCards);

    // Theme
    els.themeToggleBtn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'light';
      const next = cur === 'dark' ? 'light' : 'dark';
      prefs.theme = next;
      savePrefs();
      applyTheme(next);
    });

    els.cardsContainer.addEventListener('change', (e) => {
      const radio = e.target.closest('.q-opt input[type="radio"]');
      if (!radio) return;
      const { cardId } = radio.closest('.q-card').dataset;
      prefs.choices[cardId] = radio.value;
      savePrefs();
      const section = radio.closest('.q-choice-section');
      $('[data-submit-choice]', section).disabled = false;
      $('[data-reset-choice]', section).hidden = false;
    });

    // Card interactions: choices, bookmark, wrong mark, saved answers, zoom figures
    els.cardsContainer.addEventListener('click', (e) => {
      const choiceAction = e.target.closest('[data-submit-choice], [data-reset-choice]');
      if (choiceAction) {
        const { cardId } = choiceAction.closest('.q-card').dataset;
        const isSubmit = choiceAction.hasAttribute('data-submit-choice');
        if (isSubmit) {
          const { correctChoice } = Q_MAP.get(cardId);
          const selectedChoice = prefs.choices[cardId];
          if (!correctChoice || !selectedChoice) return;
          prefs.submittedChoices[cardId] = selectedChoice;
          if (selectedChoice !== correctChoice) {
            prefs.wrong[cardId] = true;
            updateWrongBadge();
          }
        } else {
          delete prefs.submittedChoices[cardId];
        }
        delete prefs.choices[cardId];
        savePrefs();
        const card = rerenderCard(cardId);
        $(isSubmit ? '[data-choice-result]' : '.q-opt input', card).focus({ preventScroll: true });
        return;
      }

      const bmBtn = e.target.closest('[data-toggle-bookmark]');
      if (bmBtn) {
        const qid = bmBtn.dataset.toggleBookmark;
        const prevId = prefs.bookmark?.id;
        if (prevId === qid) {
          prefs.bookmark = null;
        } else {
          prefs.bookmark = {
            id: qid,
            chapterId: state.chapterId,
            kind: state.kind,
            circledOnly: state.circledOnly,
          };
        }
        savePrefs();
        updateBookmarkUI();
        if (prevId && prevId !== qid) rerenderCard(prevId);
        rerenderCard(qid);
        return;
      }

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

      const editBtn = e.target.closest('[data-ans-edit]');
      if (editBtn) {
        const qid = editBtn.dataset.ansEdit;
        state.editingAnswers.add(qid);
        state.hiddenAnswers.delete(qid);
        rerenderCard(qid, true);
        return;
      }

      const saveBtn = e.target.closest('[data-ans-save]');
      if (saveBtn) {
        const qid = saveBtn.dataset.ansSave;
        const ta = $(`[data-ans-input="${CSS.escape(qid)}"]`, els.cardsContainer);
        const val = ta ? ta.value.trim() : '';
        if (val) prefs.answers[qid] = val;
        else delete prefs.answers[qid];
        savePrefs();
        state.editingAnswers.delete(qid);
        rerenderCard(qid);
        return;
      }

      const delBtn = e.target.closest('[data-ans-delete]');
      if (delBtn) {
        const qid = delBtn.dataset.ansDelete;
        delete prefs.answers[qid];
        savePrefs();
        state.editingAnswers.delete(qid);
        state.hiddenAnswers.delete(qid);
        rerenderCard(qid);
        return;
      }

      const maskBtn = e.target.closest('[data-ans-mask]');
      if (maskBtn) {
        const qid = maskBtn.dataset.ansMask;
        if (state.hiddenAnswers.has(qid)) state.hiddenAnswers.delete(qid);
        else state.hiddenAnswers.add(qid);
        rerenderCard(qid);
        return;
      }

      const fig = e.target.closest('[data-zoom-src]');
      if (fig) openLightbox(fig.dataset.zoomSrc, fig.dataset.zoomCap);
    });

    // Auto-save answer as user types (debounced) & Ctrl/Cmd+Enter shortcut
    const autoSaveTimers = new Map();
    els.cardsContainer.addEventListener('input', (e) => {
      const ta = e.target.closest('[data-ans-input]');
      if (!ta) return;
      const qid = ta.dataset.ansInput;
      clearTimeout(autoSaveTimers.get(qid));
      const statusEl = $(`[data-ans-status="${CSS.escape(qid)}"]`, els.cardsContainer);
      if (statusEl) statusEl.textContent = '保存中…';
      autoSaveTimers.set(qid, setTimeout(() => {
        const val = ta.value.trim();
        if (val) prefs.answers[qid] = val;
        else delete prefs.answers[qid];
        savePrefs();
        if (statusEl) statusEl.textContent = '已自动保存 ✓';
      }, 300));
    });

    els.cardsContainer.addEventListener('keydown', (e) => {
      const ta = e.target.closest('[data-ans-input]');
      if (!ta) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        const qid = ta.dataset.ansInput;
        const btn = $(`[data-ans-save="${CSS.escape(qid)}"]`, els.cardsContainer);
        if (btn) btn.click();
      }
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

    // Scroll: update reading progress bar, back-to-top, and seamlessly auto-load next batch
    let scrollRaf = 0;
    window.addEventListener('scroll', () => {
      els.backToTopBtn.hidden = window.scrollY < 420;
      if (!scrollRaf) {
        scrollRaf = requestAnimationFrame(() => {
          scrollRaf = 0;
          updateReadingProgress();
          // Smooth infinite-scroll append when near bottom so user can scroll seamlessly 1..N
          if (
            state.filtered.length > state.renderLimit &&
            window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 360
          ) {
            appendMoreCards();
          }
        });
      }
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
        const res = await fetch('data/questions.json?v=4', { cache: 'no-cache' });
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
      updateBookmarkUI();
      render();
    } catch (err) {
      els.cardsContainer.innerHTML = `<div class="state-box">题库加载失败（${escHtml(err.message)}）</div>`;
    }
  }

  init();
})();
