'use strict';

(() => {
  const STORAGE_KEY = 'coa_final_review_state_v1';
  const PAGE_SIZE = 28;
  const SOURCES_CYCLE = [
    { key: 'all', label: '来源：全部' },
    { key: '教材', label: '来源：教材' },
    { key: '群文件', label: '来源：群文件' },
    { key: '学习通', label: '来源：学习通' },
    { key: 'multi', label: '来源：多源重合' },
  ];

  // App State
  let DB = null;
  let Q_MAP = new Map();
  let CH_MAP = new Map();

  const ui = {
    collection: 'all', // all | core | circled | unmastered | wrong | fav | errata
    chapterId: null,   // null | 'ch1'..'ch7'
    subtopic: null,    // null | string
    kind: 'all',       // all | 单选 | 判断 | 填空 | 综合 | 简答 | 名词 | 实践
    sourceIdx: 0,
    query: '',
    mode: 'quiz',      // quiz | study | original
    view: 'list',      // list | focus
    shuffled: false,
    shuffleSeed: [],
    focusIndex: 0,
    renderLimit: PAGE_SIZE,
    revealedAnswers: new Set(),
    openOriginals: new Set(),
    filtered: [],
  };

  let progress = loadProgress();
  let toastTimer = null;

  // DOM References
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const els = {
    sidebar: $('#sidebar'),
    drawerBackdrop: $('#drawerBackdrop'),
    openDrawerBtn: $('#openDrawerBtn'),
    closeDrawerBtn: $('#closeDrawerBtn'),
    mobileChapterLabel: $('#mobileChapterLabel'),
    sidebarProgressText: $('#sidebarProgressText'),
    sidebarProgressFill: $('#sidebarProgressFill'),
    metricAccuracy: $('#metricAccuracy'),
    metricWrong: $('#metricWrong'),
    metricFav: $('#metricFav'),
    collectionNav: $('#collectionNav'),
    chapterNav: $('#chapterNav'),
    searchInput: $('#searchInput'),
    clearSearchBtn: $('#clearSearchBtn'),
    studyModeGroup: $('#studyModeGroup'),
    viewModeBtn: $('#viewModeBtn'),
    viewModeLabel: $('#viewModeLabel'),
    themeToggleBtn: $('#themeToggleBtn'),
    themeIconSun: $('#themeIconSun'),
    themeIconMoon: $('#themeIconMoon'),
    kindPills: $('#kindPills'),
    sourceFilterBtn: $('#sourceFilterBtn'),
    shuffleBtn: $('#shuffleBtn'),
    heroKicker: $('#heroKicker'),
    heroTitle: $('#heroTitle'),
    heroDesc: $('#heroDesc'),
    visibleCount: $('#visibleCount'),
    visibleMastered: $('#visibleMastered'),
    subtopicBar: $('#subtopicBar'),
    activeFiltersBar: $('#activeFiltersBar'),
    activeFiltersText: $('#activeFiltersText'),
    resetFiltersBtn: $('#resetFiltersBtn'),
    focusBar: $('#focusBar'),
    focusCounter: $('#focusCounter'),
    focusPrevBtn: $('#focusPrevBtn'),
    focusNextBtn: $('#focusNextBtn'),
    exitFocusBtn: $('#exitFocusBtn'),
    cardsContainer: $('#cardsContainer'),
    loadMoreWrap: $('#loadMoreWrap'),
    loadMoreBtn: $('#loadMoreBtn'),
    loadMoreMeta: $('#loadMoreMeta'),
    emptyState: $('#emptyState'),
    emptyTitle: $('#emptyTitle'),
    emptyDesc: $('#emptyDesc'),
    emptyResetBtn: $('#emptyResetBtn'),
    dockFocusBtn: $('#dockFocusBtn'),
    dockFocusLabel: $('#dockFocusLabel'),
    dockTopBtn: $('#dockTopBtn'),
    modalOverlay: $('#modalOverlay'),
    modalKicker: $('#modalKicker'),
    modalTitle: $('#modalTitle'),
    modalBody: $('#modalBody'),
    modalCloseBtn: $('#modalCloseBtn'),
    lightbox: $('#lightbox'),
    lightboxImg: $('#lightboxImg'),
    lightboxCaption: $('#lightboxCaption'),
    lightboxClose: $('#lightboxClose'),
    toast: $('#toast'),
  };

  // =========================================================================
  // Persistence & Theme
  // =========================================================================
  function defaultProgress() {
    return {
      answers: {},   // { [id]: 'A'|'B'|'C'|'D'|'T'|'F' }
      mastered: {},  // { [id]: true }
      wrong: {},     // { [id]: true }
      fav: {},       // { [id]: true }
      theme: null,   // 'light' | 'dark' | null
    };
  }

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultProgress();
      const parsed = JSON.parse(raw);
      return { ...defaultProgress(), ...parsed };
    } catch {
      return defaultProgress();
    }
  }

  function saveProgress() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
    } catch {
      // Ignore quota errors in private mode
    }
  }

  function applyTheme(theme) {
    const resolved = theme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', resolved);
    els.themeIconSun.hidden = resolved === 'dark';
    els.themeIconMoon.hidden = resolved !== 'dark';
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    progress.theme = next;
    saveProgress();
    applyTheme(next);
    showToast(next === 'dark' ? '已切换至深色护眼模式' : '已切换至浅色纸墨模式');
  }

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2200);
  }

  // =========================================================================
  // Utilities & Formatting
  // =========================================================================
  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatInlineMarkdown(text) {
    return escHtml(text)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  function looksLikeCodeOrTableLine(line) {
    const t = line.trim();
    if (!t) return false;
    // Never treat normal Chinese question sentences with （　　） blanks as code/table
    if (/[（(]　+[)）]/.test(t) || /[。？?]$/.test(t)) return false;
    // C code / pseudocode heuristics
    if (/^(for\s*\(|if\s*\(|while\s*\(|struct\s+\w+|int\s+\w+|short\s+\w+|unsigned\s+|signed\s+|double\s+\w+|float\s+\w+|printf\s*\(|return\s+|\{|\}|temp\b|sum\s*[+=]|s\[|a\[|C\d\s)/.test(t)) return true;
    // Multi-column aligned data rows (tabs or wide spacing outside parens)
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

    const flushCode = () => {
      if (codeBuf.length) {
        blocks.push(`<pre class="stem-code">${escHtml(codeBuf.join('\n'))}</pre>`);
        codeBuf = [];
      }
    };

    for (const line of lines) {
      if (looksLikeCodeOrTableLine(line)) {
        codeBuf.push(line);
      } else {
        flushCode();
        const trimmed = line.trim();
        if (!trimmed) continue;
        const isSubQ = /^[（(]\d+[)）]/.test(trimmed);
        blocks.push(`<p${isSubQ ? ' class="sub-q"' : ''}>${escHtml(trimmed)}</p>`);
      }
    }
    flushCode();
    return blocks.join('');
  }

  function normSearch(s) {
    return String(s || '').replace(/\s+/g, '').toLowerCase();
  }

  // =========================================================================
  // Filtering & Sorting
  // =========================================================================
  function getFilteredQuestions() {
    if (!DB) return [];
    const key = normSearch(ui.query);
    const srcKey = SOURCES_CYCLE[ui.sourceIdx].key;

    let list = DB.questions.filter((q) => {
      // Collection / Chapter filter
      if (ui.chapterId) {
        if (q.chapterId !== ui.chapterId) return false;
        if (ui.subtopic && q.subtopic !== ui.subtopic) return false;
      } else {
        if (ui.collection === 'core' && q.priority !== 'core') return false;
        if (ui.collection === 'circled' && !q.circled) return false;
        if (ui.collection === 'unmastered' && progress.mastered[q.id]) return false;
        if (ui.collection === 'wrong' && !progress.wrong[q.id]) return false;
        if (ui.collection === 'fav' && !progress.fav[q.id]) return false;
        if (ui.collection === 'errata' && !q.needsReview) return false;
      }

      // Kind filter
      if (ui.kind !== 'all' && q.kind !== ui.kind) return false;

      // Source filter
      if (srcKey === 'multi') {
        if ((q.sourceNames || []).length < 2) return false;
      } else if (srcKey !== 'all') {
        if (!(q.sourceNames || []).includes(srcKey)) return false;
      }

      // Search query (matches canonical ID, merged IDs, source labels, stem, options, subtopic, note)
      if (key && !q._searchIndex.includes(key)) return false;

      return true;
    });

    if (ui.shuffled) {
      const rank = new Map(ui.shuffleSeed.map((id, idx) => [id, idx]));
      list = [...list].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    }

    return list;
  }

  function refreshShuffleSeed() {
    const ids = DB.questions.map((q) => q.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    ui.shuffleSeed = ids;
  }

  // =========================================================================
  // Sidebar & Metrics Rendering
  // =========================================================================
  function updateMetrics() {
    if (!DB) return;
    const total = DB.questions.length;
    const masteredCount = DB.questions.reduce((acc, q) => acc + (progress.mastered[q.id] ? 1 : 0), 0);
    const wrongCount = DB.questions.reduce((acc, q) => acc + (progress.wrong[q.id] ? 1 : 0), 0);
    const favCount = DB.questions.reduce((acc, q) => acc + (progress.fav[q.id] ? 1 : 0), 0);

    // Objective quiz accuracy
    let graded = 0;
    let correct = 0;
    for (const q of DB.questions) {
      if ((q.kind === '单选' || q.kind === '判断') && progress.answers[q.id]) {
        graded++;
        if (progress.answers[q.id] === q.answer) correct++;
      }
    }

    const pct = total ? Math.round((masteredCount / total) * 100) : 0;
    els.sidebarProgressText.textContent = `${masteredCount} / ${total}`;
    els.sidebarProgressFill.style.width = `${pct}%`;
    els.metricAccuracy.textContent = graded ? `正确率 ${Math.round((correct / graded) * 100)}%` : '正确率 --';
    els.metricWrong.textContent = `错题 ${wrongCount}`;
    els.metricFav.textContent = `收藏 ${favCount}`;

    const setBadge = (k, val) => {
      const b = $(`[data-badge="${k}"]`, els.collectionNav);
      if (b) b.textContent = val;
    };
    setBadge('all', total);
    setBadge('core', DB.meta.priorityCounts.core || 0);
    setBadge('circled', DB.meta.circledCount || 0);
    setBadge('unmastered', total - masteredCount);
    setBadge('wrong', wrongCount);
    setBadge('fav', favCount);
    setBadge('errata', DB.meta.errataCount || 0);

    // Update chapter mini progress bars
    for (const ch of DB.chapters) {
      const chQs = DB.questions.filter((q) => q.chapterId === ch.id);
      const chM = chQs.reduce((acc, q) => acc + (progress.mastered[q.id] ? 1 : 0), 0);
      const fill = $(`[data-ch-fill="${ch.id}"]`, els.chapterNav);
      if (fill) fill.style.width = `${chQs.length ? Math.round((chM / chQs.length) * 100) : 0}%`;
    }
  }

  function renderChapterNav() {
    els.chapterNav.innerHTML = DB.chapters.map((ch) => {
      const active = ui.chapterId === ch.id;
      const subHtml = active ? `
        <div class="sidebar-subtopics">
          <button class="subtopic-nav-btn${!ui.subtopic ? ' active' : ''}" data-ch="${ch.id}" data-sub="">
            <span>本章全部考点</span>
            <span>${ch.count}</span>
          </button>
          ${ch.subtopics.map((st) => `
            <button class="subtopic-nav-btn${ui.subtopic === st.name ? ' active' : ''}" data-ch="${ch.id}" data-sub="${escHtml(st.name)}">
              <span>${escHtml(st.name)}</span>
              <span>${st.count}</span>
            </button>
          `).join('')}
        </div>
      ` : '';

      return `
        <div class="chapter-item-wrap">
          <button class="chapter-btn${active ? ' active' : ''}" data-chapter="${ch.id}">
            <div class="chapter-btn-row">
              <span class="chapter-name">${escHtml(ch.short)}</span>
              <span class="nav-count">${ch.count}</span>
            </div>
            <div class="chapter-mini-bar"><div class="chapter-mini-fill" data-ch-fill="${ch.id}" style="width:0%"></div></div>
          </button>
          ${subHtml}
        </div>
      `;
    }).join('');
  }

  function syncNavActiveStates() {
    $$('[data-collection]', els.collectionNav).forEach((btn) => {
      btn.classList.toggle('active', !ui.chapterId && btn.dataset.collection === ui.collection);
    });
    renderChapterNav();
    updateMetrics();
  }

  // =========================================================================
  // Hero Context & Filters Bar
  // =========================================================================
  function renderHero() {
    let kicker = '计算机组成原理 · 期末精编';
    let title = '全部题库';
    let desc = '融合老师圈画教材原题、群文件复习题与学习通 80 题，合并 8 组完全重复题并按 7 大章节归类，点击卡片可溯源多版本原题与变式题。';
    let mobileLabel = '全部题库';

    if (ui.chapterId) {
      const ch = CH_MAP.get(ui.chapterId);
      kicker = `第 ${ch.num} 章 · 共 ${ch.count} 题（必考焦点 ${ch.coreCount}）`;
      title = ch.title;
      desc = ch.desc;
      mobileLabel = ch.short;

      // Render subtopic chips right in hero
      els.subtopicBar.hidden = false;
      els.subtopicBar.innerHTML = `
        <button class="subtopic-chip${!ui.subtopic ? ' active' : ''}" data-hero-sub="">全部考点 <em>${ch.count}</em></button>
        ${ch.subtopics.map((st) => `
          <button class="subtopic-chip${ui.subtopic === st.name ? ' active' : ''}" data-hero-sub="${escHtml(st.name)}">${escHtml(st.name)} <em>${st.count}</em></button>
        `).join('')}
      `;
    } else {
      els.subtopicBar.hidden = true;
      const map = {
        all: ['全部题库', '324 原题 → 316 去重独立考题', desc, '全部题库'],
        core: ['必考焦点', '最高优先级 · 考前冲刺首选', '汇总老师教材亲手圈画的 35 道大题、三源重合高频单选，以及多题型重复出现的核心考题。', '✦ 必考焦点'],
        circled: ['老师圈画大题', '教材重点圈画 · 35 题', '依据老师教材照片红圈标注整理的全部简答、综合计算与实践重点题。', '◎ 圈画大题'],
        unmastered: ['待攻克题目', '尚未标记掌握的题目', '专注刷完尚未掌握的薄弱项，标记“已掌握”后将自动从本列表移出。', '○ 待攻克'],
        wrong: ['我的错题本', '答错自动收录 · 考前复盘', '刷题模式答错的客观题，以及自评“待复习”的主观题均自动归集于此。', '✕ 错题本'],
        fav: ['星标收藏夹', '个人重点标记', '你手动点亮星标的重点、难题或易错题。', '★ 收藏夹'],
        errata: ['勘误与审题提醒', '教材印错 / 口径差异避坑指南', '集中汇总原题中存在错印（如 Q071、Q117、Q042、原 Q023）、节拍口径差异（填空 29）或数值舍入歧义的题目，考试提前避坑！', '! 勘误提醒'],
      };
      const [t, k, d, m] = map[ui.collection] || map.all;
      title = t;
      kicker = k;
      desc = d;
      mobileLabel = m;
    }

    els.heroKicker.textContent = kicker;
    els.heroTitle.textContent = title;
    els.heroDesc.textContent = desc;
    els.mobileChapterLabel.textContent = mobileLabel;

    const masteredInView = ui.filtered.reduce((acc, q) => acc + (progress.mastered[q.id] ? 1 : 0), 0);
    els.visibleCount.textContent = ui.filtered.length;
    els.visibleMastered.textContent = masteredInView;

    // Active secondary filters hint
    const parts = [];
    if (ui.subtopic) parts.push(`考点：${ui.subtopic}`);
    if (ui.kind !== 'all') parts.push(`题型：${ui.kind}`);
    if (ui.sourceIdx > 0) parts.push(SOURCES_CYCLE[ui.sourceIdx].label);
    if (ui.query.trim()) parts.push(`搜索：“${ui.query.trim()}”`);
    if (ui.shuffled) parts.push('已随机乱序');

    if (parts.length) {
      els.activeFiltersBar.hidden = false;
      els.activeFiltersText.textContent = `当前筛选：${parts.join(' · ')}（匹配 ${ui.filtered.length} 题）`;
    } else {
      els.activeFiltersBar.hidden = true;
    }
  }

  // =========================================================================
  // Question Card Rendering
  // =========================================================================
  function getProvenanceClass(src) {
    if (!src) return 'ai';
    if (src.includes('平台答案')) return 'platform';
    if (src.includes('学习通')) return 'ref';
    return 'ai';
  }

  function renderCardHtml(q) {
    const ch = CH_MAP.get(q.chapterId);
    const isMastered = !!progress.mastered[q.id];
    const isWrong = !!progress.wrong[q.id];
    const isFav = !!progress.fav[q.id];
    const userAns = progress.answers[q.id];

    const isOriginalMode = ui.mode === 'original';
    const isStudyMode = ui.mode === 'study';
    const showAnswerPanel = !isOriginalMode && (isStudyMode || ui.revealedAnswers.has(q.id) || Boolean(userAns));
    const hasOriginals = (q.originalVersions && q.originalVersions.length > 0) || (q.mergedDuplicates && q.mergedDuplicates.length > 0);
    const showOriginals = ui.openOriginals.has(q.id);

    // Priority & Status Badges
    const badges = [];
    badges.push(`<span class="q-id">${escHtml(q.id)}</span>`);
    badges.push(`<span class="badge badge-kind">${escHtml(q.kind)}</span>`);
    if (q.circled) {
      badges.push(`<span class="badge badge-hot">✦ 老师圈画</span>`);
    } else if (q.priority === 'core') {
      badges.push(`<span class="badge badge-hot">✦ 必考焦点</span>`);
    } else if (q.priority === 'high') {
      badges.push(`<span class="badge badge-high">多源重合</span>`);
    }
    if (q.mergedDuplicates && q.mergedDuplicates.length) {
      badges.push(`<span class="badge badge-dedup">已去重合并 +${q.mergedDuplicates.length}</span>`);
    }
    if (q.year) {
      badges.push(`<span class="badge badge-year">${q.year}真题</span>`);
    }
    if (q.bupai) {
      badges.push(`<span class="badge badge-year">补拍</span>`);
    }
    badges.push(`<span class="badge badge-subtopic">${escHtml(q.subtopic)}</span>`);

    // Stem: in original mode show rawStem if it exists (e.g. 判断30/32)
    const displayStem = isOriginalMode && q.rawStem ? q.rawStem : q.stem;

    // Structured Tables
    let tablesHtml = '';
    if (q.tables && q.tables.length) {
      tablesHtml = q.tables.map((tb) => `
        <div class="q-table-wrap">
          ${tb.caption ? `<div class="q-table-caption">${escHtml(tb.caption)}</div>` : ''}
          <table class="q-table">
            <thead><tr>${tb.headers.map((h) => `<th>${escHtml(h)}</th>`).join('')}</tr></thead>
            <tbody>${tb.rows.map((row) => `<tr>${row.map((cell) => `<td>${escHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
          </table>
        </div>
      `).join('');
    }

    // Diagrams / Media
    let mediaHtml = '';
    if (q.media && q.media.length) {
      mediaHtml = `<div class="q-media-grid">${q.media.map((m) => `
        <figure class="q-figure" data-zoom-src="${escHtml(m.src)}" data-zoom-cap="${escHtml(m.caption)}">
          <img src="${escHtml(m.src)}" alt="${escHtml(m.caption)}" loading="lazy">
          <figcaption>
            <span>${escHtml(m.caption)}</span>
            <span class="zoom-hint">点击放大查看 ⤢</span>
          </figcaption>
        </figure>
      `).join('')}</div>`;
    }

    // Options (MCQ or True/False)
    let optionsHtml = '';
    if (q.kind === '单选' && q.options) {
      const keys = Object.keys(q.options);
      optionsHtml = `<div class="q-options">${keys.map((k) => {
        let cls = 'opt-btn';
        if (isOriginalMode) {
          cls += ' is-plain';
        } else if (showAnswerPanel) {
          if (k === q.answer) cls += ' is-correct';
          else if (userAns === k && k !== q.answer) cls += ' is-wrong';
        }
        const disabled = isOriginalMode || Boolean(userAns) ? 'disabled' : '';
        return `
          <button class="${cls}" data-choose="${k}" data-qid="${escHtml(q.id)}" ${disabled}>
            <span class="opt-key">${k}</span>
            <span>${escHtml(q.options[k])}</span>
          </button>
        `;
      }).join('')}</div>`;
    } else if (q.kind === '判断' && !isOriginalMode) {
      const tfOpts = [
        { k: 'T', label: '正确（T）' },
        { k: 'F', label: '错误（F）' },
      ];
      optionsHtml = `<div class="q-options tf-grid">${tfOpts.map((o) => {
        let cls = 'opt-btn';
        if (showAnswerPanel) {
          if (o.k === q.answer) cls += ' is-correct';
          else if (userAns === o.k && o.k !== q.answer) cls += ' is-wrong';
        }
        const disabled = Boolean(userAns) ? 'disabled' : '';
        return `
          <button class="${cls}" data-choose="${o.k}" data-qid="${escHtml(q.id)}" ${disabled}>
            <span class="opt-key">${o.k === 'T' ? '✓' : '✕'}</span>
            <span>${o.label}</span>
          </button>
        `;
      }).join('')}</div>`;
    }

    // Callouts (Original editorial note & Errata warning)
    let calloutsHtml = '';
    if (q.note) {
      calloutsHtml += `<div class="q-callout note"><span>📝</span><span><strong>校注：</strong>${escHtml(q.note)}</span></div>`;
    }
    if (q.errata && !isOriginalMode) {
      calloutsHtml += `<div class="q-callout errata"><span>⚠️</span><span><strong>审题/勘误提醒：</strong>${escHtml(q.errata)}</span></div>`;
    }

    // Answer & Explanation Panel
    let answerHtml = '';
    if (showAnswerPanel) {
      const provCls = getProvenanceClass(q.answerSource);
      let ansBadge = '';
      if (q.kind === '单选') {
        ansBadge = `<span class="ans-pill">${escHtml(q.answer)}</span>`;
      } else if (q.kind === '判断') {
        ansBadge = `<span class="ans-pill">${q.answer === 'T' ? '正确 (T)' : '错误 (F)'}</span>`;
      } else if (q.kind === '填空' && q.answer) {
        ansBadge = `<span class="ans-pill">${escHtml(q.answer)}</span>`;
      }

      const selfGrade = (q.kind !== '单选' && q.kind !== '判断') ? `
        <div class="self-grade-row">
          <span>对照解析自评本题：</span>
          <div class="self-grade-btns">
            <button class="grade-btn ok${isMastered ? ' active' : ''}" data-self-grade="master" data-qid="${escHtml(q.id)}">✓ 已掌握</button>
            <button class="grade-btn err${isWrong ? ' active' : ''}" data-self-grade="wrong" data-qid="${escHtml(q.id)}">✕ 加入错题本</button>
          </div>
        </div>
      ` : '';

      answerHtml = `
        <div class="answer-panel">
          <div class="answer-panel-head">
            <div class="answer-key-line">
              <span>${q.answer ? '参考答案' : '参考解析与得分要点'}</span>
              ${ansBadge}
            </div>
            <span class="ans-provenance ${provCls}">${escHtml(q.answerSource)}</span>
          </div>
          <div class="answer-body">${formatInlineMarkdown(q.explanation)}</div>
          ${q.answerNote ? `<div class="q-callout note" style="margin-top:8px"><span>💡</span><span>${escHtml(q.answerNote)}</span></div>` : ''}
          ${selfGrade}
        </div>
      `;
    }

    // Originals & Merged Duplicates Panel
    let originalsHtml = '';
    if (hasOriginals && showOriginals) {
      const blocks = [];
      for (const dup of (q.mergedDuplicates || [])) {
        blocks.push(`
          <div class="orig-item merged">
            <div class="orig-item-head">
              <span>已去重合并原题：${escHtml(dup.id)}（${escHtml(dup.kind)}）</span>
              <span class="badge badge-dedup">${escHtml(dup.label)}</span>
            </div>
            <div class="orig-reason">合并说明：${escHtml(dup.mergeReason)}</div>
            <div class="orig-stem">${escHtml(dup.stem)}</div>
            ${dup.options ? `<div class="orig-opts">${Object.entries(dup.options).map(([k, v]) => `<div>${k}. ${escHtml(v)}</div>`).join('')}</div>` : ''}
            ${dup.xuexitong && dup.xuexitong.solution ? `<div class="orig-stem" style="margin-top:6px;color:var(--accent)">原附解答：${escHtml(dup.xuexitong.solution)}</div>` : ''}
          </div>
        `);
      }
      for (const ov of (q.originalVersions || [])) {
        blocks.push(`
          <div class="orig-item">
            <div class="orig-item-head">
              <span>${escHtml(ov.label)}</span>
              ${ov.answer ? `<span class="badge badge-kind">原答案：${escHtml(ov.answer)}${ov.answerStatus ? ' · ' + escHtml(ov.answerStatus) : ''}</span>` : ''}
            </div>
            ${ov.stem ? `<div class="orig-stem">${escHtml(ov.stem)}</div>` : ''}
            ${ov.options ? `<div class="orig-opts">${Object.entries(ov.options).map(([k, v]) => `<div>${k}. ${escHtml(v)}</div>`).join('')}</div>` : ''}
            ${ov.note ? `<div class="orig-reason">备注：${escHtml(ov.note)}</div>` : ''}
            ${ov.solution ? `<div class="orig-stem" style="margin-top:6px;color:var(--accent)">原附解答：${escHtml(ov.solution)}</div>` : ''}
          </div>
        `);
      }
      originalsHtml = `<div class="originals-panel">${blocks.join('')}</div>`;
    }

    // Variant Links
    let variantsHtml = '';
    if (q.variants && q.variants.length) {
      variantsHtml = `
        <div class="variants-strip">
          <span class="variants-label">同类变式：</span>
          ${q.variants.map((v) => `
            <button class="variant-chip" data-jump="${escHtml(v.id)}" title="${escHtml(v.note)}">
              <code>${escHtml(v.id)}</code>
              <span>${escHtml(v.note.length > 26 ? v.note.slice(0, 26) + '…' : v.note)}</span>
            </button>
          `).join('')}
        </div>
      `;
    }

    // Footer Actions Bar
    const totalOrigCount = (q.originalVersions?.length || 0) + (q.mergedDuplicates?.length || 0);
    const footerHtml = !isOriginalMode ? `
      <div class="q-footer-bar">
        <div class="q-footer-left">
          ${!isStudyMode ? `
            <button class="reveal-btn" data-toggle-ans="${escHtml(q.id)}">
              ${showAnswerPanel ? '收起解析' : '查看答案与精析'}
            </button>
          ` : ''}
          ${hasOriginals ? `
            <button class="orig-btn${showOriginals ? ' open' : ''}" data-toggle-orig="${escHtml(q.id)}">
              原题对照 (${totalOrigCount})
            </button>
          ` : ''}
          ${q.id === '填空29' ? `
            <button class="orig-btn" data-modal="focus652">📐 对比 6.5.2 教材三例</button>
          ` : ''}
        </div>
        <div class="q-footer-right">
          ${userAns ? `<button class="reset-ans-btn" data-reset-one="${escHtml(q.id)}">重做本题</button>` : ''}
        </div>
      </div>
    ` : (hasOriginals ? `
      <div class="q-footer-bar">
        <div class="q-footer-left">
          <button class="orig-btn${showOriginals ? ' open' : ''}" data-toggle-orig="${escHtml(q.id)}">
            查看多版本原题 (${totalOrigCount})
          </button>
        </div>
      </div>
    ` : '');

    return `
      <article class="q-card${isMastered ? ' is-mastered' : ''}${isWrong && !isMastered ? ' is-wrong' : ''}" data-card-id="${escHtml(q.id)}">
        <div class="q-head">
          <div class="q-meta">${badges.join('')}</div>
          ${!isOriginalMode ? `
            <div class="q-actions">
              <button class="q-act-btn${isFav ? ' fav-active' : ''}" data-toggle-fav="${escHtml(q.id)}" title="${isFav ? '取消收藏' : '星标收藏'}" aria-label="收藏">
                ${isFav ? '★' : '☆'}
              </button>
              <button class="q-act-btn${isMastered ? ' master-active' : ''}" data-toggle-master="${escHtml(q.id)}" title="${isMastered ? '取消已掌握' : '标记已掌握'}">
                ${isMastered ? '✓ 已掌握' : '○ 掌握'}
              </button>
            </div>
          ` : ''}
        </div>
        <div class="q-sources-line">
          <span>${escHtml(ch.short)}</span>
          <span class="src-sep">·</span>
          <span>${escHtml((q.sourceLabels || []).join(' / '))}</span>
        </div>
        <div class="q-stem">${formatStemHtml(displayStem)}</div>
        ${tablesHtml}
        ${mediaHtml}
        ${optionsHtml}
        ${calloutsHtml}
        ${variantsHtml}
        ${footerHtml}
        ${answerHtml}
        ${originalsHtml}
      </article>
    `;
  }

  function renderCards() {
    ui.filtered = getFilteredQuestions();
    renderHero();

    const total = ui.filtered.length;
    if (total === 0) {
      els.cardsContainer.innerHTML = '';
      els.loadMoreWrap.hidden = true;
      els.focusBar.hidden = true;
      els.emptyState.hidden = false;
      if (ui.collection === 'wrong' && !ui.chapterId) {
        els.emptyTitle.textContent = '错题本目前为空';
        els.emptyDesc.textContent = '在刷题模式下答错客观题，或在主观题自评“加入错题本”即可自动收录。';
      } else if (ui.collection === 'fav' && !ui.chapterId) {
        els.emptyTitle.textContent = '还没有收藏任何题目';
        els.emptyDesc.textContent = '点击题目右上角的 ☆ 即可将重点题加入收藏夹。';
      } else {
        els.emptyTitle.textContent = '当前筛选条件下没有匹配题目';
        els.emptyDesc.textContent = '可以尝试切换题型、来源或重置筛选条件。';
      }
      return;
    }

    els.emptyState.hidden = true;

    if (ui.view === 'focus') {
      if (ui.focusIndex >= total) ui.focusIndex = total - 1;
      if (ui.focusIndex < 0) ui.focusIndex = 0;
      const current = ui.filtered[ui.focusIndex];
      els.focusBar.hidden = false;
      els.focusCounter.textContent = `${ui.focusIndex + 1} / ${total}`;
      els.focusPrevBtn.disabled = ui.focusIndex === 0;
      els.focusNextBtn.disabled = ui.focusIndex >= total - 1;
      els.cardsContainer.innerHTML = renderCardHtml(current);
      els.loadMoreWrap.hidden = true;
    } else {
      els.focusBar.hidden = true;
      const slice = ui.filtered.slice(0, ui.renderLimit);
      els.cardsContainer.innerHTML = slice.map(renderCardHtml).join('');
      if (total > slice.length) {
        els.loadMoreWrap.hidden = false;
        els.loadMoreMeta.textContent = `已显示 ${slice.length} / ${total} 题`;
      } else {
        els.loadMoreWrap.hidden = true;
      }
    }
  }

  function rerenderSingleCard(qid) {
    const q = Q_MAP.get(qid);
    if (!q) return;
    const node = $(`[data-card-id="${CSS.escape(qid)}"]`, els.cardsContainer);
    if (!node) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = renderCardHtml(q).trim();
    node.replaceWith(tmp.firstElementChild);
  }

  // =========================================================================
  // Jump to Specific Question (from Variant / Dedup Audit / 6.5.2 Focus)
  // =========================================================================
  function jumpToQuestion(qid) {
    const q = Q_MAP.get(qid);
    if (!q) return;
    closeModal();
    closeDrawer();

    // Ensure question is visible by switching to its chapter & resetting blocking filters
    ui.chapterId = q.chapterId;
    ui.subtopic = null;
    ui.kind = 'all';
    ui.sourceIdx = 0;
    ui.query = '';
    els.searchInput.value = '';
    els.clearSearchBtn.hidden = true;
    els.sourceFilterBtn.textContent = SOURCES_CYCLE[0].label;
    els.sourceFilterBtn.classList.remove('active');
    syncKindPills();
    syncNavActiveStates();

    const list = getFilteredQuestions();
    const idx = list.findIndex((item) => item.id === qid);

    if (ui.view === 'focus') {
      ui.focusIndex = Math.max(0, idx);
      renderCards();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      if (idx >= ui.renderLimit) ui.renderLimit = idx + 12;
      renderCards();
      requestAnimationFrame(() => {
        const el = $(`[data-card-id="${CSS.escape(qid)}"]`, els.cardsContainer);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.add('flash-highlight');
          setTimeout(() => el.classList.remove('flash-highlight'), 1700);
        }
      });
    }
    showToast(`已定位至 ${qid}`);
  }

  // =========================================================================
  // Modals (6.5.2 Focus / Cheat Sheet / Dedup Audit / Backup)
  // =========================================================================
  function openModal(type) {
    closeDrawer();
    if (type === 'focus652') {
      const f = DB.focus652;
      els.modalKicker.textContent = '教材核心专题 · 必会逻辑式';
      els.modalTitle.textContent = f.title;
      els.modalBody.innerHTML = `
        <p style="margin-top:0">${escHtml(f.intro)}</p>
        <div class="q-callout errata" style="margin-bottom:14px">
          <span>⚠️</span>
          <div>
            <strong>题源节拍对照：</strong>${escHtml(f.sourceCompare)}
            <div style="margin-top:6px">
              <button class="dedup-jump" data-jump="${escHtml(f.linkedId)}">直达群文件填空 29 →</button>
            </div>
          </div>
        </div>
        <div class="modal-card">
          <h4>信号符号约定</h4>
          <div>${escHtml(f.signals)}</div>
        </div>
        ${f.examples.map((ex) => `
          <div class="modal-card">
            <h4>${escHtml(ex.name)}</h4>
            <div>${escHtml(ex.condition)}</div>
            <details class="formula-details">
              <summary>点击展开教材标准逻辑表达式</summary>
              <div class="formula-code">${escHtml(ex.formula)}</div>
            </details>
            ${ex.altFormula ? `
              <details class="formula-details" style="border-left-color:var(--warn)">
                <summary style="color:var(--warn)">${escHtml(ex.altLabel)}</summary>
                <div class="formula-code">${escHtml(ex.altFormula)}</div>
              </details>
            ` : ''}
          </div>
        `).join('')}
        <div class="modal-card">
          <h4>设计与同页对比要点</h4>
          <p style="margin:0 0 6px">${escHtml(f.steps)}</p>
          <p style="margin:0;color:var(--ink-secondary)">${escHtml(f.contrast)}</p>
        </div>
      `;
    } else if (type === 'cheatsheet') {
      els.modalKicker.textContent = '考前 30 分钟速览';
      els.modalTitle.textContent = '计组期末高频公式与速记卡';
      els.modalBody.innerHTML = DB.cheatSheet.map((grp) => `
        <div class="cheat-group">
          <h4>${escHtml(grp.chapter)}</h4>
          ${grp.items.map(([term, val]) => `
            <div class="cheat-row">
              <div class="cheat-term">${escHtml(term)}</div>
              <div class="cheat-val">${formatInlineMarkdown(val)}</div>
            </div>
          `).join('')}
        </div>
      `).join('');
    } else if (type === 'dedup') {
      els.modalKicker.textContent = `数据透明审计 · ${DB.meta.rawTotal} → ${DB.meta.totalCount}`;
      els.modalTitle.textContent = '去重合并与缺页说明';
      els.modalBody.innerHTML = `
        <p style="margin-top:0">本站在原有“学习通合并版（324 条）”基础上，进一步排查并合并了 <strong>${DB.dedupLog.length} 组完全同题 / 真子集重复题</strong>，得到 <strong>${DB.meta.totalCount} 道独立考题</strong>；所有被合并的原题文本均完整保留在主卡片的「原题对照」中，且支持直接搜索旧题号定位。参数不同或考点反问的变式题均保留并通过「同类变式」双向关联。</p>
        <h4 style="margin:14px 0 8px">本次精准去重合并（${DB.dedupLog.length} 组）</h4>
        <div class="dedup-list">
          ${DB.dedupLog.map((d) => `
            <div class="dedup-row">
              <div class="dedup-row-top">
                <div class="dedup-ids">
                  <span class="dedup-removed">${escHtml(d.removedId)} (${escHtml(d.removedKind)})</span>
                  <span>→</span>
                  <span>${escHtml(d.mergedInto)} (${escHtml(d.canonKind)})</span>
                </div>
                <button class="dedup-jump" data-jump="${escHtml(d.mergedInto)}">查看主卡 →</button>
              </div>
              <div style="font-size:12.5px;color:var(--ink-secondary)">${escHtml(d.reason)}</div>
            </div>
          `).join('')}
        </div>
        <h4 style="margin:14px 0 8px">原文件已合并记录（摘要）</h4>
        <div class="dedup-list">
          ${DB.preExistingMerges.map((m) => `
            <div class="dedup-row">
              <div class="dedup-row-top">
                <span style="font-size:13px;font-weight:600">${escHtml(m.ids)}</span>
                <button class="dedup-jump" data-jump="${escHtml(m.mergedInto)}">定位 ${escHtml(m.mergedInto)} →</button>
              </div>
              <div style="font-size:12.5px;color:var(--ink-secondary)">${escHtml(m.note)}</div>
            </div>
          `).join('')}
        </div>
        <h4 style="margin:14px 0 8px">教材照片缺页与截断说明</h4>
        <div class="modal-card">
          ${DB.missingPagesNote.map((line) => `<p style="margin:0 0 6px;font-size:13px">${escHtml(line)}</p>`).join('')}
        </div>
      `;
    } else if (type === 'backup') {
      const mCount = Object.keys(progress.mastered).filter((k) => progress.mastered[k]).length;
      const wCount = Object.keys(progress.wrong).filter((k) => progress.wrong[k]).length;
      const fCount = Object.keys(progress.fav).filter((k) => progress.fav[k]).length;
      const aCount = Object.keys(progress.answers).length;
      els.modalKicker.textContent = '本地存储 · 零后端隐私安全';
      els.modalTitle.textContent = '学习进度导出与同步';
      els.modalBody.innerHTML = `
        <p style="margin-top:0">你的所有刷题记录保存在当前设备的浏览器本地。如需在电脑与手机之间同步进度，可以导出 JSON 备份文件，在另一台设备导入即可。</p>
        <div class="modal-card">
          <h4>当前设备学习数据</h4>
          <div>已掌握：<strong>${mCount}</strong> 题 · 已作答客观题：<strong>${aCount}</strong> 题 · 错题本：<strong>${wCount}</strong> 题 · 星标收藏：<strong>${fCount}</strong> 题</div>
        </div>
        <div class="backup-actions">
          <button class="pill-btn primary" id="exportProgressBtn">⬇ 导出进度备份 (.json)</button>
          <label class="pill-btn" style="cursor:pointer">
            ⬆ 导入进度文件
            <input type="file" id="importProgressInput" accept="application/json,.json" hidden>
          </label>
          <button class="pill-btn" id="clearProgressBtn" style="color:var(--err);border-color:var(--err)">清空全部记录</button>
        </div>
      `;
    }

    els.modalOverlay.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    els.modalOverlay.hidden = true;
    document.body.style.overflow = '';
  }

  // Lightbox
  function openLightbox(src, caption) {
    els.lightboxImg.src = src;
    els.lightboxCaption.textContent = caption || '';
    els.lightbox.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    els.lightbox.hidden = true;
    els.lightboxImg.src = '';
    document.body.style.overflow = '';
  }

  // Mobile Drawer
  function openDrawer() {
    els.sidebar.classList.add('open');
    els.drawerBackdrop.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeDrawer() {
    els.sidebar.classList.remove('open');
    els.drawerBackdrop.hidden = true;
    if (els.modalOverlay.hidden && els.lightbox.hidden) {
      document.body.style.overflow = '';
    }
  }

  // =========================================================================
  // Sync Helpers
  // =========================================================================
  function syncKindPills() {
    $$('[data-kind]', els.kindPills).forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.kind === ui.kind);
    });
  }

  function syncModeButtons() {
    $$('[data-mode]', els.studyModeGroup).forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === ui.mode);
    });
  }

  function setViewMode(nextView) {
    ui.view = nextView;
    const isFocus = ui.view === 'focus';
    $('#app').classList.toggle('is-focus-mode', isFocus);
    els.viewModeBtn.classList.toggle('active', isFocus);
    els.viewModeLabel.textContent = isFocus ? '返回列表' : '沉浸单题';
    els.dockFocusBtn.classList.toggle('active', isFocus);
    els.dockFocusLabel.textContent = isFocus ? '返回列表' : '沉浸刷题';
    ui.focusIndex = 0;
    renderCards();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function resetAllFilters() {
    ui.collection = 'all';
    ui.chapterId = null;
    ui.subtopic = null;
    ui.kind = 'all';
    ui.sourceIdx = 0;
    ui.query = '';
    ui.shuffled = false;
    ui.renderLimit = PAGE_SIZE;
    els.searchInput.value = '';
    els.clearSearchBtn.hidden = true;
    els.sourceFilterBtn.textContent = SOURCES_CYCLE[0].label;
    els.sourceFilterBtn.classList.remove('active');
    els.shuffleBtn.classList.remove('active');
    syncKindPills();
    syncNavActiveStates();
    renderCards();
  }

  // =========================================================================
  // Event Binding
  // =========================================================================
  function bindEvents() {
    // Drawer
    els.openDrawerBtn.addEventListener('click', openDrawer);
    els.closeDrawerBtn.addEventListener('click', closeDrawer);
    els.drawerBackdrop.addEventListener('click', closeDrawer);

    // Collections in Sidebar
    els.collectionNav.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-collection]');
      if (!btn) return;
      ui.chapterId = null;
      ui.subtopic = null;
      ui.collection = btn.dataset.collection;
      ui.renderLimit = PAGE_SIZE;
      ui.focusIndex = 0;
      syncNavActiveStates();
      renderCards();
      closeDrawer();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // Chapters & Sidebar Subtopics
    els.chapterNav.addEventListener('click', (e) => {
      const subBtn = e.target.closest('[data-sub]');
      if (subBtn) {
        ui.chapterId = subBtn.dataset.ch;
        ui.subtopic = subBtn.dataset.sub || null;
        ui.renderLimit = PAGE_SIZE;
        ui.focusIndex = 0;
        syncNavActiveStates();
        renderCards();
        closeDrawer();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const chBtn = e.target.closest('[data-chapter]');
      if (chBtn) {
        ui.chapterId = chBtn.dataset.chapter;
        ui.subtopic = null;
        ui.renderLimit = PAGE_SIZE;
        ui.focusIndex = 0;
        syncNavActiveStates();
        renderCards();
        closeDrawer();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    // Hero Subtopic Chips
    els.subtopicBar.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-hero-sub]');
      if (!btn) return;
      ui.subtopic = btn.dataset.heroSub || null;
      ui.renderLimit = PAGE_SIZE;
      ui.focusIndex = 0;
      syncNavActiveStates();
      renderCards();
    });

    // Kind Pills
    els.kindPills.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-kind]');
      if (!btn) return;
      ui.kind = btn.dataset.kind;
      ui.renderLimit = PAGE_SIZE;
      ui.focusIndex = 0;
      syncKindPills();
      renderCards();
    });

    // Source Filter Cycle
    els.sourceFilterBtn.addEventListener('click', () => {
      ui.sourceIdx = (ui.sourceIdx + 1) % SOURCES_CYCLE.length;
      const cur = SOURCES_CYCLE[ui.sourceIdx];
      els.sourceFilterBtn.textContent = cur.label;
      els.sourceFilterBtn.classList.toggle('active', ui.sourceIdx > 0);
      ui.renderLimit = PAGE_SIZE;
      ui.focusIndex = 0;
      renderCards();
    });

    // Shuffle Toggle
    els.shuffleBtn.addEventListener('click', () => {
      ui.shuffled = !ui.shuffled;
      if (ui.shuffled) refreshShuffleSeed();
      els.shuffleBtn.classList.toggle('active', ui.shuffled);
      ui.focusIndex = 0;
      renderCards();
      showToast(ui.shuffled ? '已随机打乱题目顺序' : '已恢复章节与考频顺序');
    });

    // Search Input (debounced lightly)
    let searchTimer = null;
    els.searchInput.addEventListener('input', () => {
      const val = els.searchInput.value;
      els.clearSearchBtn.hidden = !val;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        ui.query = val;
        ui.renderLimit = PAGE_SIZE;
        ui.focusIndex = 0;
        renderCards();
      }, 120);
    });

    els.clearSearchBtn.addEventListener('click', () => {
      els.searchInput.value = '';
      els.clearSearchBtn.hidden = true;
      ui.query = '';
      ui.focusIndex = 0;
      renderCards();
      els.searchInput.focus();
    });

    // Study Mode Switcher
    els.studyModeGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mode]');
      if (!btn) return;
      ui.mode = btn.dataset.mode;
      syncModeButtons();
      renderCards();
      const labels = { quiz: '刷题模式：隐藏解析，点击直接作答', study: '背题模式：展开全部答案与精析', original: '纯原题模式：无干扰原卷视图' };
      showToast(labels[ui.mode]);
    });

    // View Mode & Theme
    els.viewModeBtn.addEventListener('click', () => setViewMode(ui.view === 'focus' ? 'list' : 'focus'));
    els.dockFocusBtn.addEventListener('click', () => setViewMode(ui.view === 'focus' ? 'list' : 'focus'));
    els.exitFocusBtn.addEventListener('click', () => setViewMode('list'));
    els.themeToggleBtn.addEventListener('click', toggleTheme);
    els.dockTopBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

    // Focus Prev / Next
    els.focusPrevBtn.addEventListener('click', () => {
      if (ui.focusIndex > 0) {
        ui.focusIndex--;
        renderCards();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
    els.focusNextBtn.addEventListener('click', () => {
      if (ui.focusIndex < ui.filtered.length - 1) {
        ui.focusIndex++;
        renderCards();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    // Reset & Load More
    els.resetFiltersBtn.addEventListener('click', resetAllFilters);
    els.emptyResetBtn.addEventListener('click', resetAllFilters);
    els.loadMoreBtn.addEventListener('click', () => {
      ui.renderLimit += PAGE_SIZE;
      renderCards();
    });

    // Card Interactions (Event Delegation)
    els.cardsContainer.addEventListener('click', (e) => {
      // Zoom figure
      const fig = e.target.closest('[data-zoom-src]');
      if (fig) {
        openLightbox(fig.dataset.zoomSrc, fig.dataset.zoomCap);
        return;
      }

      // Open modal from card (e.g. 填空29 -> 6.5.2)
      const modalTrigger = e.target.closest('[data-modal]');
      if (modalTrigger) {
        openModal(modalTrigger.dataset.modal);
        return;
      }

      // Variant jump
      const jumpBtn = e.target.closest('[data-jump]');
      if (jumpBtn) {
        jumpToQuestion(jumpBtn.dataset.jump);
        return;
      }

      // Option choice (MCQ / TF)
      const optBtn = e.target.closest('[data-choose]');
      if (optBtn && !optBtn.disabled) {
        const qid = optBtn.dataset.qid;
        const choice = optBtn.dataset.choose;
        const q = Q_MAP.get(qid);
        if (!q) return;
        progress.answers[qid] = choice;
        if (choice === q.answer) {
          delete progress.wrong[qid];
          progress.mastered[qid] = true;
          showToast('回答正确 ✓ 已自动标记掌握');
        } else {
          progress.wrong[qid] = true;
          delete progress.mastered[qid];
          showToast(`回答错误 · 正确答案是 ${q.answer === 'T' ? '正确(T)' : q.answer === 'F' ? '错误(F)' : q.answer}（已加入错题本）`);
        }
        ui.revealedAnswers.add(qid);
        saveProgress();
        updateMetrics();
        rerenderSingleCard(qid);
        renderHero();
        return;
      }

      // Toggle Answer Reveal
      const revBtn = e.target.closest('[data-toggle-ans]');
      if (revBtn) {
        const qid = revBtn.dataset.toggleAns;
        if (ui.revealedAnswers.has(qid)) {
          ui.revealedAnswers.delete(qid);
          // If answered, resetting isn't needed unless clicked; allow hiding only if unanswered or explicitly collapsed
          if (progress.answers[qid]) {
            delete progress.answers[qid];
            saveProgress();
            updateMetrics();
          }
        } else {
          ui.revealedAnswers.add(qid);
        }
        rerenderSingleCard(qid);
        return;
      }

      // Toggle Originals Drawer
      const origBtn = e.target.closest('[data-toggle-orig]');
      if (origBtn) {
        const qid = origBtn.dataset.toggleOrig;
        if (ui.openOriginals.has(qid)) ui.openOriginals.delete(qid);
        else ui.openOriginals.add(qid);
        rerenderSingleCard(qid);
        return;
      }

      // Reset One Question Answer
      const resetOne = e.target.closest('[data-reset-one]');
      if (resetOne) {
        const qid = resetOne.dataset.resetOne;
        delete progress.answers[qid];
        ui.revealedAnswers.delete(qid);
        saveProgress();
        updateMetrics();
        rerenderSingleCard(qid);
        showToast('已重置本题作答');
        return;
      }

      // Toggle Favorite
      const favBtn = e.target.closest('[data-toggle-fav]');
      if (favBtn) {
        const qid = favBtn.dataset.toggleFav;
        if (progress.fav[qid]) {
          delete progress.fav[qid];
          showToast('已取消收藏');
        } else {
          progress.fav[qid] = true;
          showToast('已加入星标收藏 ★');
        }
        saveProgress();
        updateMetrics();
        if (!ui.chapterId && ui.collection === 'fav') renderCards();
        else rerenderSingleCard(qid);
        return;
      }

      // Toggle Mastered
      const mastBtn = e.target.closest('[data-toggle-master]');
      if (mastBtn) {
        const qid = mastBtn.dataset.toggleMaster;
        if (progress.mastered[qid]) {
          delete progress.mastered[qid];
          showToast('已取消掌握标记');
        } else {
          progress.mastered[qid] = true;
          delete progress.wrong[qid];
          showToast('已标记为掌握 ✓');
        }
        saveProgress();
        updateMetrics();
        if (!ui.chapterId && (ui.collection === 'unmastered' || ui.collection === 'wrong')) renderCards();
        else {
          rerenderSingleCard(qid);
          renderHero();
        }
        return;
      }

      // Subjective Self-Grade
      const sgBtn = e.target.closest('[data-self-grade]');
      if (sgBtn) {
        const qid = sgBtn.dataset.qid;
        const act = sgBtn.dataset.selfGrade;
        if (act === 'master') {
          progress.mastered[qid] = true;
          delete progress.wrong[qid];
          showToast('已标记掌握 ✓');
        } else {
          progress.wrong[qid] = true;
          delete progress.mastered[qid];
          showToast('已收入错题本，考前重点回顾');
        }
        saveProgress();
        updateMetrics();
        rerenderSingleCard(qid);
        renderHero();
      }
    });

    // Global Modal Triggers (Sidebar & Mobile Dock)
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.tool-btn[data-modal], .dock-btn[data-modal]');
      if (btn) openModal(btn.dataset.modal);
    });

    // Modal Internal Actions (Jump / Backup)
    els.modalCloseBtn.addEventListener('click', closeModal);
    els.modalOverlay.addEventListener('click', (e) => {
      if (e.target === els.modalOverlay) {
        closeModal();
        return;
      }
      const jump = e.target.closest('[data-jump]');
      if (jump) {
        jumpToQuestion(jump.dataset.jump);
        return;
      }
      if (e.target.id === 'exportProgressBtn') {
        const blob = new Blob([JSON.stringify(progress, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `coa-review-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('备份文件已导出');
      } else if (e.target.id === 'clearProgressBtn') {
        if (window.confirm('确定清空当前浏览器的全部刷题记录、错题本和收藏吗？此操作无法撤销。')) {
          const themeKeep = progress.theme;
          progress = defaultProgress();
          progress.theme = themeKeep;
          ui.revealedAnswers.clear();
          saveProgress();
          updateMetrics();
          renderCards();
          closeModal();
          showToast('已清空全部本地学习记录');
        }
      }
    });

    els.modalOverlay.addEventListener('change', (e) => {
      if (e.target.id !== 'importProgressInput') return;
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result));
          if (typeof data !== 'object' || !data) throw new Error('Invalid');
          progress = { ...defaultProgress(), ...data };
          saveProgress();
          applyTheme(progress.theme);
          updateMetrics();
          renderCards();
          closeModal();
          showToast('学习进度导入成功 ✓');
        } catch {
          showToast('导入失败：JSON 文件格式无效');
        }
      };
      reader.readAsText(file);
    });

    // Lightbox Close
    els.lightboxClose.addEventListener('click', closeLightbox);
    els.lightbox.addEventListener('click', (e) => {
      if (e.target === els.lightbox) closeLightbox();
    });

    // Keyboard Shortcuts (Focus Mode + Global Esc)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!els.lightbox.hidden) closeLightbox();
        else if (!els.modalOverlay.hidden) closeModal();
        else if (els.sidebar.classList.contains('open')) closeDrawer();
        return;
      }

      if (e.target.matches('input, textarea') || !els.modalOverlay.hidden || !els.lightbox.hidden) return;
      if (ui.view !== 'focus' || !ui.filtered.length) return;

      const cur = ui.filtered[ui.focusIndex];
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (ui.focusIndex < ui.filtered.length - 1) {
          ui.focusIndex++;
          renderCards();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (ui.focusIndex > 0) {
          ui.focusIndex--;
          renderCards();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        if (ui.mode === 'quiz') {
          if (ui.revealedAnswers.has(cur.id)) ui.revealedAnswers.delete(cur.id);
          else ui.revealedAnswers.add(cur.id);
          rerenderSingleCard(cur.id);
        }
      } else if (/^[a-dA-D]$/.test(e.key) && cur.kind === '单选' && ui.mode === 'quiz' && !progress.answers[cur.id]) {
        const k = e.key.toUpperCase();
        const btn = $(`[data-choose="${k}"]`, els.cardsContainer);
        if (btn) btn.click();
      } else if ((e.key === 'm' || e.key === 'M') && ui.mode !== 'original') {
        const btn = $(`[data-toggle-master]`, els.cardsContainer);
        if (btn) btn.click();
      } else if ((e.key === 's' || e.key === 'S') && ui.mode !== 'original') {
        const btn = $(`[data-toggle-fav]`, els.cardsContainer);
        if (btn) btn.click();
      }
    });

    // Touch Swipe in Focus Mode (Mobile)
    let touchStartX = 0;
    let touchStartY = 0;
    els.cardsContainer.addEventListener('touchstart', (e) => {
      if (ui.view !== 'focus' || e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }, { passive: true });

    els.cardsContainer.addEventListener('touchend', (e) => {
      if (ui.view !== 'focus' || !touchStartX) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      touchStartX = 0;
      if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        if (dx < 0 && ui.focusIndex < ui.filtered.length - 1) {
          ui.focusIndex++;
          renderCards();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (dx > 0 && ui.focusIndex > 0) {
          ui.focusIndex--;
          renderCards();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
    }, { passive: true });
  }

  // =========================================================================
  // Bootstrap
  // =========================================================================
  async function init() {
    applyTheme(progress.theme);
    bindEvents();

    try {
      const res = await fetch('data/questions.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      DB = await res.json();

      for (const ch of DB.chapters) CH_MAP.set(ch.id, ch);
      for (const q of DB.questions) {
        Q_MAP.set(q.id, q);
        // Prebuild fast normalized search string covering ALL original IDs, aliases, text & options
        const chunks = [
          q.id,
          q.kind,
          q.subtopic,
          q.stem,
          q.rawStem || '',
          q.note || '',
          q.errata || '',
          ...(q.searchAliases || []),
          ...(q.sourceLabels || []),
          ...(q.options ? Object.values(q.options) : []),
          ...(q.mergedDuplicates || []).map((d) => `${d.id} ${d.stem}`),
        ];
        q._searchIndex = normSearch(chunks.join(' '));
      }

      syncNavActiveStates();
      renderCards();
    } catch (err) {
      els.cardsContainer.innerHTML = `
        <div class="empty-state">
          <div class="empty-ico">!</div>
          <h3>题库数据加载失败</h3>
          <p>请通过本地静态服务器或 GitHub Pages 打开本页面（${escHtml(err.message)}）。</p>
        </div>
      `;
    }
  }

  init();
})();
